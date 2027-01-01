const test = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');

class TFile {
    constructor(path) {
        this.setPath(path);
    }
    setPath(path) {
        this.path = path;
        this.name = path.split('/').pop();
        this.extension = 'md';
    }
}
const bundled = esbuild.buildSync({
    stdin: {
        contents:
            "export { ActionHistory } from './src/core/history'; export * from './src/actions/changes'; export { tryDrop } from './src/actions/reparent';",
        resolveDir: process.cwd(),
        loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['obsidian'],
});
const compiled = { exports: {} };
const obsidian = {
    TFile,
    Modal: class {},
    Notice: class {},
    getLinkpath: (link) => link,
};
new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(
    (name) => (name === 'obsidian' ? obsidian : require(name)),
    compiled,
    compiled.exports,
);
const { ActionHistory, tryDrop, moveChange, deleteChange } = compiled.exports;

function createApp(paths) {
    const files = new Map(paths.map((path) => [path, new TFile(path)]));
    const frontmatter = new Map();
    const folders = new Set();
    const app = {
        metadataCache: {
            fileToLinktext: (file) => file.path,
            getFirstLinkpathDest: (link) => files.get(link) ?? null,
        },
        fileManager: {
            processFrontMatter: async (file, callback) => {
                const copy = { ...frontmatter.get(file) };
                callback(copy);
                frontmatter.set(file, copy);
            },
            renameFile: async (file, path) => {
                files.delete(file.path);
                file.setPath(path);
                files.set(path, file);
            },
        },
        vault: {
            getAbstractFileByPath: (path) =>
                files.get(path) ?? (folders.has(path) ? {} : null),
            createFolder: async (path) => folders.add(path),
            createBinary: async (path, data) =>
                files.set(path, Object.assign(new TFile(path), { data })),
        },
    };
    return { app, files, frontmatter, folders };
}

test('reverting a reparent restores the old parent and folder', async () => {
    const { app, files, frontmatter } = createApp([
        'Old/parent.md',
        'New/parent.md',
        'Old/note.md',
    ]);
    const note = files.get('Old/note.md');
    const oldParent = files.get('Old/parent.md');
    frontmatter.set(note, { up: ['[[Old/parent.md]]'] });
    const changes = [];
    await tryDrop(
        app,
        [{ file: note, parent: oldParent }],
        files.get('New/parent.md'),
        false,
        'up',
        true,
        undefined,
        changes,
    );
    const history = new ActionHistory();
    history.add('Changed parent', changes);

    assert.deepEqual(await history.revert(history.entries[0].changes), []);
    assert.equal(note.path, 'Old/note.md');
    assert.deepEqual(frontmatter.get(note).up, ['[[Old/parent.md]]']);
});

test('an older change is refused until the newer one is reverted', async () => {
    const { app, files, frontmatter } = createApp([
        'a.md',
        'b.md',
        'note.md',
    ]);
    const note = files.get('note.md');
    const history = new ActionHistory();
    for (const [target, parent] of [
        ['a.md', null],
        ['b.md', files.get('a.md')],
    ]) {
        const changes = [];
        await tryDrop(
            app,
            [{ file: note, parent }],
            files.get(target),
            false,
            'up',
            false,
            undefined,
            changes,
        );
        history.add(target, changes);
    }
    const [newer, older] = history.entries;

    const error = console.error;
    console.error = () => {};
    assert.equal((await history.revert(older.changes)).length, 1);
    console.error = error;
    assert.deepEqual(frontmatter.get(note).up, ['[[b.md]]']);

    assert.deepEqual(
        await history.revert([...newer.changes, ...older.changes]),
        [],
    );
    assert.equal('up' in frontmatter.get(note), false);
});

test('reverting follows later renames of the note and its old folder', async () => {
    const { app, files, folders } = createApp(['New/note.md']);
    const history = new ActionHistory();
    history.add('Moved', [moveChange(app, 'New/note.md', 'Old')]);
    await app.fileManager.renameFile(files.get('New/note.md'), 'New/renamed.md');
    history.rename('New/note.md', 'New/renamed.md');
    history.rename('Old', 'Archive');

    assert.deepEqual(await history.revert(history.entries[0].changes), []);
    assert.ok(files.has('Archive/renamed.md'));
    assert.ok(folders.has('Archive'));
});

test('a deleted note is restored once and never overwrites another', async () => {
    const { app, files } = createApp([]);
    const data = new ArrayBuffer(4);
    const history = new ActionHistory();
    history.add('Deleted', [
        deleteChange(app, 'Folder/note.md', data, { ctime: 1, mtime: 2 }),
    ]);
    files.set('Folder/note.md', new TFile('Folder/note.md'));
    const error = console.error;
    console.error = () => {};
    assert.equal((await history.revert(history.entries[0].changes)).length, 1);
    console.error = error;

    files.delete('Folder/note.md');
    await history.revert(history.entries[0].changes);
    assert.equal(files.get('Folder/note.md').data, data);
    assert.equal(history.entries[0].changes[0].reverted, true);
});
