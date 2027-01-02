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

const { copyNotePath, showInSystemExplorer, showInSystemExplorerAction } =
    compiled.exports;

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
        true,
        app,
        (message) => notices.push(message),
    );

    assert.deepEqual(written, ['C:\\\\Vault\\\\A.md']);
    assert.deepEqual(notices, ['Path copied for A.md']);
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
