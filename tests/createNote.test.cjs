const test = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const fs = require('node:fs');

const transformed = esbuild.transformSync(
    fs.readFileSync('src/actions/createNote.ts', 'utf8'),
    { loader: 'ts', format: 'cjs' },
);
const compiled = { exports: {} };
new Function('require', 'module', 'exports', transformed.code)(
    (name) =>
        ({
            '../core/links': { linkToFile: (_, file) => `[[${file.name}]]` },
            './actionTypes': { UiTarget: {}, UiSection: {} },
            './notices': {},
        })[name],
    compiled,
    compiled.exports,
);
const { createNote } = compiled.exports;

function fakeApp(frontmatter = {}) {
    const calls = [];
    return {
        calls,
        frontmatter,
        workspace: { getActiveFile: () => ({ path: 'active.md' }) },
        fileManager: {
            createNewNote: async (options) => {
                calls.push(options);
                return { path: 'new.md' };
            },
            processFrontMatter: async (_, update) => update(frontmatter),
        },
    };
}

test('creates a child in the parent folder and links the parent', async () => {
    const app = fakeApp({ up: '[[Template]]' });
    const folder = { path: 'Projects' };

    await createNote(app, { name: 'Parent', parent: folder });

    assert.deepEqual(app.calls, [{ parent: folder, sourcePath: 'active.md' }]);
    assert.deepEqual(app.frontmatter.up, ['[[Template]]', '[[Parent]]']);
});

test('leaves the location to Obsidian without a parent note', async () => {
    const app = fakeApp();

    await createNote(app);

    assert.deepEqual(app.calls, [
        { parent: undefined, sourcePath: 'active.md' },
    ]);
    assert.deepEqual(app.frontmatter, {});
});

test('falls back to createNewMarkdownFile on older app versions', async () => {
    const app = fakeApp();
    const folder = { path: '' };
    delete app.fileManager.createNewNote;
    app.fileManager.getNewFileParent = () => folder;
    app.fileManager.createNewMarkdownFile = async (parent, name) => {
        app.calls.push([parent, name]);
        return { path: 'new.md' };
    };

    await createNote(app);

    assert.deepEqual(app.calls, [[folder, '']]);
});
