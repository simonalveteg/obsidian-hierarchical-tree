const test = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const fs = require('node:fs');

const Platform = { isDesktopApp: true };

class FileSystemAdapter {
    constructor(fullPaths = {}) {
        this.fullPaths = fullPaths;
    }

    getFullPath(path) {
        return this.fullPaths[path] ?? `C:\\\\Vault\\\\${path}`;
    }
}

const transformed = esbuild.transformSync(
    fs.readFileSync('src/actions/noteActions.ts', 'utf8'),
    { loader: 'ts', format: 'cjs' },
);
const compiled = { exports: {} };
new Function('require', 'module', 'exports', transformed.code)(
    (name) => {
        if (name === 'obsidian') return { FileSystemAdapter, Platform };
        if (name === './actionTypes') {
            return {
                UiSection: { Copy: 'copy', Danger: 'danger' },
                UiTarget: { Group: 'group', Note: 'note', Notes: 'notes' },
            };
        }
        if (name === './selectedNotes') return { getSelectedSubtreeFiles: () => [] };
        if (name === './notices') {
            return {
                describeNotes: (paths) => paths.join(', '),
                noteActionNotice: (prefix, paths) => `${prefix} ${paths.join(', ')}`,
            };
        }
        if (name === './changes') return { deleteChange: () => ({}) };
        if (name === '../ui/actionNotice') return { recordAction: () => {} };
        if (name === '../ui/NoteActionModal') return { NoteActionModal: class {} };
        if (name === '../ui/selectionOperation') {
            return { SelectionOperation: { Delete: 'delete' } };
        }
        throw new Error(`Unexpected import: ${name}`);
    },
    compiled,
    compiled.exports,
);

const { copyNotePath, copyPathAction, showInSystemExplorer, showInSystemExplorerAction } =
    compiled.exports;

test('copy path action routes each submenu option and defaults to the vault path', async () => {
    const file = { path: 'Folder/A.md' };
    const selection = { kind: 'note', note: { file } };
    const calls = [];
    const env = { ui: { copyPath: async (...args) => calls.push(args) } };

    assert.equal(copyPathAction.title, 'Copy path');
    const items = copyPathAction.submenu(selection, env);
    assert.deepEqual(items.map((item) => item.title), [
        'Vault folder',
        'System root',
        'as Obsidian URL',
    ]);
    for (const item of items) await item.run();
    await copyPathAction.run(selection, env);
    assert.deepEqual(calls, [
        [file, 'vault'],
        [file, 'system'],
        [file, 'obsidian-url'],
        [file, 'vault'],
    ]);
});

test('show-in-system-explorer action is hidden outside desktop apps', () => {
    const selection = { kind: 'note', note: { file: { path: 'A.md' } } };
    Platform.isDesktopApp = true;
    assert.equal(showInSystemExplorerAction.applies(selection, {}), true);
    Platform.isDesktopApp = false;
    assert.equal(showInSystemExplorerAction.applies(selection, {}), false);
    Platform.isDesktopApp = true;
});

test('copyNotePath uses the adapter full path for absolute paths', async () => {
    const written = [];
    Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {
            clipboard: {
                writeText: async (path) => written.push(path),
            },
        },
    });
    const notices = [];
    const app = {
        vault: {
            adapter: new FileSystemAdapter({ 'A.md': 'C:\\\\Vault\\\\A.md' }),
        },
    };

    await copyNotePath(
        { path: 'A.md' },
        'system',
        app,
        (message) => notices.push(message),
    );

    assert.deepEqual(written, ['C:\\\\Vault\\\\A.md']);
    assert.deepEqual(notices, ['Path copied for A.md']);
});

test('copyNotePath encodes vault name and full note path in Obsidian URLs', async () => {
    const written = [];
    Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: { clipboard: { writeText: async (path) => written.push(path) } },
    });
    const notices = [];
    const app = { vault: { getName: () => 'My vault & #1' } };
    const file = { path: 'Folder/Notes #1 & café.md' };

    await copyNotePath(file, 'obsidian-url', app, (message) => notices.push(message));
    await copyNotePath(file, 'vault', app, (message) => notices.push(message));

    assert.deepEqual(written, [
        'obsidian://open?vault=My%20vault%20%26%20%231&file=Folder%2FNotes%20%231%20%26%20caf%C3%A9.md',
        file.path,
    ]);
    assert.deepEqual(notices, [`Path copied for ${file.path}`, `Path copied for ${file.path}`]);
});

test('showInSystemExplorer reveals the full file path', () => {
    let shownPath;
    globalThis.window = {
        require: () => ({
            shell: { showItemInFolder: (path) => (shownPath = path) },
        }),
    };
    const notices = [];
    const app = {
        vault: {
            adapter: new FileSystemAdapter({ 'A.md': 'C:\\\\Vault\\\\A.md' }),
        },
    };

    showInSystemExplorer(
        { path: 'A.md' },
        app,
        (message) => notices.push(message),
    );

    assert.equal(shownPath, 'C:\\\\Vault\\\\A.md');
    assert.deepEqual(notices, []);
});

test('showInSystemExplorer reports missing Electron and shell failures', () => {
    const notices = [];
    const app = {
        vault: {
            adapter: new FileSystemAdapter(),
        },
    };

    globalThis.window = {};
    showInSystemExplorer(
        { path: 'A.md' },
        app,
        (message) => notices.push(message),
    );
    assert.deepEqual(notices, ['System explorer is unavailable']);

    notices.length = 0;
    globalThis.window = {
        require: () => ({
            shell: {
                showItemInFolder: () => {
                    throw new Error('shell failed');
                },
            },
        }),
    };
    const originalError = console.error;
    console.error = () => {};
    showInSystemExplorer(
        { path: 'A.md' },
        app,
        (message) => notices.push(message),
    );
    console.error = originalError;

    assert.deepEqual(notices, ['Could not show note in system explorer']);
});
