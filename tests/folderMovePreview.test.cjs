const test = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');

const bundled = esbuild.buildSync({
    entryPoints: ['src/core/folderMovePreview.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
});
const compiled = { exports: {} };
new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(
    require,
    compiled,
    compiled.exports,
);
const { folderMovePreview } = compiled.exports;

const file = (path, folder) => ({
    path,
    basename: path.split('/').pop().replace(/\.md$/, ''),
    parent: folder === null ? null : { path: folder },
});

test('previews distinct moving notes from their actual folders', () => {
    const first = file('One/a.md', 'One');
    const second = file('Two/b.md', 'Two');
    const alreadyThere = file('Target/c.md', 'Target');
    assert.deepEqual(
        folderMovePreview(
            [first, second, first, alreadyThere],
            file('Target/parent.md', 'Target'),
        ),
        {
            files: [
                { path: 'One/a.md', name: 'a', from: 'One' },
                { path: 'Two/b.md', name: 'b', from: 'Two' },
            ],
            to: 'Target',
        },
    );
});

test('labels root folders without changing movement comparisons', () => {
    assert.deepEqual(
        folderMovePreview([file('a.md', null)], file('Target/p.md', 'Target')),
        {
            files: [{ path: 'a.md', name: 'a', from: 'Vault root' }],
            to: 'Target',
        },
    );
    assert.deepEqual(
        folderMovePreview([file('One/a.md', 'One')], file('p.md', '/')),
        {
            files: [{ path: 'One/a.md', name: 'a', from: 'One' }],
            to: 'Vault root',
        },
    );
});
