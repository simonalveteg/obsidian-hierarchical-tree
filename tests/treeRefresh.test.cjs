const test = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const fs = require('node:fs');

const bundled = esbuild.buildSync({
    stdin: {
        contents: `
            export { isNoteHidden } from './src/core/exclusions';
            export { buildRoots } from './src/core/tree';
            export { findOrphanPaths } from './src/core/notes';
        `,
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
new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(
    (name) =>
        name === 'obsidian'
            ? { getAllTags: (cache) => cache.tags ?? [] }
            : require(name),
    compiled,
    compiled.exports,
);
const { isNoteHidden, buildRoots, findOrphanPaths } =
    compiled.exports;

test('folder and tag exclusions retain their behavior without unnecessary cache reads', () => {
    let reads = 0;
    const app = {
        metadataCache: {
            getFileCache: () => {
                reads++;
                return { tags: ['#Topic/Child'] };
            },
        },
    };
    const file = { parent: { path: 'Folder/Subfolder' } };
    assert.equal(isNoteHidden(app, file, [], [], [], []), false);
    assert.equal(isNoteHidden(app, file, ['Other'], ['topic'], [], []), true);
    assert.equal(isNoteHidden(app, file, [], [], ['Folder'], []), true);
    assert.equal(reads, 0);
    assert.equal(isNoteHidden(app, file, ['Folder'], ['topic'], [], []), false);
    assert.equal(isNoteHidden(app, file, [], [], [], ['TOPIC']), true);
    assert.equal(isNoteHidden(app, file, [], ['missing'], [], []), true);
});

test('tree construction reuses all-notes orphan paths without changing results', () => {
    class CountingIndex extends Map {
        reads = 0;
        get(key) {
            this.reads++;
            return super.get(key);
        }
    }
    const a = { path: 'a.md', basename: 'a' };
    const b = { path: 'b.md', basename: 'b' };
    const c = { path: 'c.md', basename: 'c' };
    const allFiles = [a, b, c];
    const visibleFiles = [a, c];
    const index = new CountingIndex([[a.path, []], [b.path, [a]], [c.path, []]]);
    const compare = (left, right) => left.path.localeCompare(right.path);
    const groups = {
        shortcuts: null,
        pinnedPaths: [],
        vault: { id: 'vault', label: 'Vault', icon: null, compare },
        custom: [{
            id: 'orphans',
            label: 'Orphans',
            icon: null,
            compare,
            ignoreGlobalFilters: true,
            includeDescendants: false,
            filter: (file, app, orphans) => orphans.has(file.path),
        }],
    };
    const orphans = findOrphanPaths(allFiles, index);
    index.reads = 0;
    const expected = buildRoots({}, visibleFiles, index, new Map(), groups, allFiles);
    const originalReads = index.reads;
    index.reads = 0;
    const actual = buildRoots({}, visibleFiles, index, new Map(), groups, allFiles, orphans);
    assert.deepEqual(actual, expected);
    assert.ok(index.reads < originalReads);
});

test('view refresh resolves matching non-Markdown files and preserves shortcuts', () => {
    class TFile {
        constructor(path) {
            this.path = path;
            this.name = path;
            this.extension = path.split('.').pop();
            this.basename = path.slice(0, -this.extension.length - 1);
            this.stat = { ctime: 0, mtime: 0 };
            this.parent = { path: '' };
        }
    }
    const markdown = new TFile('note.md');
    const image = new TFile('image.png');
    let paths = new Set([image.path]);
    const compare = (a, b) => a.path.localeCompare(b.path);
    const group = {
        id: 'group', label: 'Group', icon: null, compare,
        filter: (file) => paths.has(file.path),
    };
    const groups = {
        shortcuts: { id: 'shortcuts', label: 'Shortcuts', icon: null, compare },
        shortcutPaths: [image.path], pinnedPaths: [],
        vault: { id: 'vault', label: 'Vault', icon: null, compare },
        custom: [group],
    };
    const viewModule = { exports: {} };
    const viewCode = esbuild.transformSync(
        fs.readFileSync('src/ui/view.ts', 'utf8'),
        { loader: 'ts', format: 'cjs' },
    ).code;
    new Function('require', 'module', 'exports', viewCode)(
        (name) => ({
            obsidian: { ItemView: class {}, TFile },
            '../core/tree': {
                buildRoots,
                collectFiles: (node) => [
                    ...(node.kind === 'file' ? [node.file] : []),
                    ...node.children.flatMap(function collect(child) {
                        return [...(child.kind === 'file' ? [child.file] : []), ...child.children.flatMap(collect)];
                    }),
                ],
            },
            '../core/notes': { buildParentIndex: () => new Map(), findOrphanPaths },
            '../core/exclusions': { isNoteHidden },
            './icons': { frontmatterIcon: () => null },
            '../core/iconRules': { resolveRuleIcon: () => null },
        })[name] ?? {},
        viewModule,
        viewModule.exports,
    );
    const view = {
        app: { vault: {
            getMarkdownFiles: () => [markdown],
            getAbstractFileByPath: (path) => path === image.path ? image : null,
        } },
        settings: {
            shortcuts: [image.path], parentKey: 'up', iconProperty: 'icon', iconRules: [],
            includedFolders: [], includedTags: [], excludedFolders: [], excludedTags: [],
        },
        groups,
        queries: { get: () => ({ paths }) },
        metadataSignature: () => '',
        store: { roots: [], reveal() {} },
        searchCache: new Map(),
    };
    const refresh = () => viewModule.exports.NoteTreeView.prototype.refreshTrees.call(view);
    refresh();
    assert.deepEqual(view.store.roots.find((root) => root.group.id === 'group').children.map((node) => node.file.path), ['image.png']);
    assert.deepEqual(view.store.roots.find((root) => root.group.id === 'shortcuts').children.map((node) => node.file.path), ['image.png']);
    paths = new Set();
    refresh();
    assert.equal(view.store.roots.find((root) => root.group.id === 'group').children.length, 0);
    assert.deepEqual(view.store.roots.find((root) => root.group.id === 'shortcuts').children.map((node) => node.file.path), ['image.png']);
});
