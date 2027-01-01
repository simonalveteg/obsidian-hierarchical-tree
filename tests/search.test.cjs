const test = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const fs = require('node:fs');

const transformed = esbuild.transformSync(
    fs.readFileSync('src/core/search.ts', 'utf8'),
    { loader: 'ts', format: 'cjs' },
);
const compiled = { exports: {} };
new Function('require', 'module', 'exports', transformed.code)(
    (name) =>
        name === 'obsidian'
            ? {
                  getAllTags: (cache) => cache.tags ?? [],
              }
            : require(name),
    compiled,
    compiled.exports,
);
const { matchesSearchQuery, parseSearchQuery } = compiled.exports;

function search(query, file, content, metadata) {
    return matchesSearchQuery(
        {
            metadataCache: {
                getFileCache: () => metadata,
            },
        },
        file,
        content,
        parseSearchQuery(query),
    );
}

const file = {
    path: 'Projects/Alpha plan.md',
    name: 'Alpha plan.md',
    basename: 'Alpha plan',
};
const metadata = {
    tags: ['#project/active', '#personal'],
    frontmatter: { status: 'In progress', owner: 'Simon' },
    headings: [
        {
            heading: 'Overview',
            level: 1,
            position: { start: { line: 0 } },
        },
        {
            heading: 'Details',
            level: 2,
            position: { start: { line: 3 } },
        },
        {
            heading: 'Next steps',
            level: 1,
            position: { start: { line: 6 } },
        },
    ],
};
const content = [
    '# Overview',
    'Planning the alpha release',
    'phase one',
    '## Details',
    'include the launch checklist',
    'review the alpha plan',
    '# Next steps',
    'assign an owner',
].join('\n');

test('search operators scope paths, filenames, and tags', () => {
    assert.equal(search('path:projects/alpha', file, content, metadata), true);
    assert.equal(search('file:"alpha plan"', file, content, metadata), true);
    assert.equal(search('tag:project', file, content, metadata), true);
    assert.equal(search('tag:missing', file, content, metadata), false);
});

test('line and section operators constrain content matches', () => {
    assert.equal(search('line:"phase one"', file, content, metadata), true);
    assert.equal(
        search('line:"phase checklist"', file, content, metadata),
        false,
    );
    assert.equal(
        search('line:phase checklist', file, content, metadata),
        false,
    );
    assert.equal(search('section:checklist', file, content, metadata), true);
    assert.equal(
        search('section:checklist owner', file, content, metadata),
        false,
    );
});

test('property operators match a property name and optional value', () => {
    assert.equal(search('[status]', file, content, metadata), true);
    assert.equal(search('[status:progress]', file, content, metadata), true);
    assert.equal(search('[status:done]', file, content, metadata), false);
});

test('scoped and unscoped terms are combined', () => {
    assert.equal(
        search('tag:project checklist', file, content, metadata),
        true,
    );
    assert.equal(search('tag:project missing', file, content, metadata), false);
    assert.equal(parseSearchQuery('alpha plan'), null);
});

test('a minus before an operator excludes its matches', () => {
    for (const [matching, absent] of [
        ['path:projects', 'path:archive'],
        ['file:"alpha plan"', 'file:"meeting notes"'],
        ['tag:project', 'tag:archived'],
        ['line:"phase one"', 'line:"missing text"'],
        ['section:checklist', 'section:missing'],
        ['[status]', '[missing]'],
        ['[status:progress]', '[status:done]'],
    ]) {
        assert.equal(search(`-${matching}`, file, content, metadata), false);
        assert.equal(search(`-${absent}`, file, content, metadata), true);
    }
    assert.equal(search('-[status]', file, content, null), true);
    assert.equal(search('-tag:project', file, content, null), true);
});

test('exclusions combine with positive terms and cover whole lines and sections', () => {
    assert.equal(
        search('tag:project -file:alpha', file, content, metadata),
        false,
    );
    assert.equal(
        search('tag:project -file:other', file, content, metadata),
        true,
    );
    assert.equal(search('alpha -checklist', file, content, metadata), false);
    assert.equal(
        search('alpha -"meeting notes"', file, content, metadata),
        true,
    );
    assert.equal(search('-line:phase one', file, content, metadata), false);
    assert.equal(
        search('-line:phase checklist', file, content, metadata),
        true,
    );
    assert.equal(
        search('-section:phase checklist', file, content, metadata),
        false,
    );
    assert.equal(
        search('-section:checklist owner', file, content, metadata),
        true,
    );
    assert.equal(parseSearchQuery('alpha-plan'), null);
});

test('a title search produces a hierarchical result and focuses the match', async () => {
    const treeModule = { exports: {} };
    const treeCode = esbuild.transformSync(
        fs.readFileSync('src/core/searchTree.ts', 'utf8'),
        { loader: 'ts', format: 'cjs' },
    ).code;
    new Function('require', 'module', 'exports', treeCode)(
        require,
        treeModule,
        treeModule.exports,
    );
    const viewModule = { exports: {} };
    const viewCode = esbuild.transformSync(
        fs.readFileSync('src/ui/view.ts', 'utf8'),
        { loader: 'ts', format: 'cjs' },
    ).code;
    const collectFiles = (node) => [
        ...(node.kind === 'file' ? [node.file] : []),
        ...node.children.flatMap(collectFiles),
    ];
    new Function('require', 'module', 'exports', viewCode)(
        (name) =>
            ({
                obsidian: {
                    ItemView: class {
                        constructor(leaf) { this.app = leaf.app; }
                    },
                    debounce: (callback) => callback,
                },
                './store': { TreeStore: class {} },
                '../core/groups': { createGroups: () => ({}) },
                '../core/tree': { collectFiles },
                '../core/search': compiled.exports,
                '../core/searchTree': treeModule.exports,
            })[name] ?? {},
        viewModule,
        viewModule.exports,
    );
    const node = (name, children = []) => ({
        kind: 'file',
        key: name,
        file: { path: `${name}.md`, basename: name },
        children,
        icon: null,
    });
    const child = node('Recipes');
    const match = node('Everyday Cooking Techniques', [child]);
    const parent = node('Cooking', [match, node('Unrelated')]);
    const grandparent = node('Food', [parent]);
    const group = {
        kind: 'group',
        key: 'group:test',
        group: { id: 'test' },
        children: [grandparent],
    };
    const view = new viewModule.exports.NoteTreeView(
        {
            app: {
                vault: { cachedRead: async () => '' },
                metadataCache: { getFileCache: () => null },
            },
        },
        { autoReveal: true },
        () => {},
        () => {},
        {},
    );
    view.store.roots = [group];
    view.searchQuery = 'Everyday cooking';
    view.searchStatus = { textContent: '' };
    await view.runSearch(0);
    assert.deepEqual(
        view.store.searchResults.get('test').map(({ node, matched }) => [
            node.file.basename,
            matched,
        ]),
        [
            ['Food', false],
            ['Cooking', false],
            ['Everyday Cooking Techniques', true],
            ['Recipes', false],
        ],
    );
    assert.equal(view.store.focusedKey, match.key);
    assert.equal(view.searchStatus.textContent, '1 matching note');

    const originalWindow = global.window;
    global.window = { setTimeout: () => 1, clearTimeout: () => {} };
    try {
        const initialResults = view.store.searchResults;
        view.store.searchCollapsed = new Set([parent.key]);
        view.store.focusedKey = parent.key;
        view.handleSearchChange('  Everyday cooking  ', true);
        assert.equal(view.searchRequestId, 0);
        assert.equal(view.store.searchResults, initialResults);
        assert.equal(view.store.searchCollapsed.has(parent.key), true);

        view.handleSearchChange('EVERYDAY COOKING', true);
        assert.equal(view.store.searchResults, initialResults);
        assert.equal(view.store.focusedKey, parent.key);
        await view.runSearch(view.searchRequestId);
        assert.equal(view.store.searchResults, initialResults);
        assert.equal(view.store.focusedKey, parent.key);
        assert.equal(view.store.searchCollapsed.has(parent.key), true);

        const updatedMatch = { ...match, icon: 'book' };
        view.store.roots = [{
            ...group,
            children: [{
                ...grandparent,
                children: [{ ...parent, children: [updatedMatch, parent.children[1]] }],
            }],
        }];
        await view.runSearch(view.searchRequestId);
        assert.notEqual(view.store.searchResults, initialResults);
        assert.equal(
            view.store.searchResults.get('test').find(({ matched }) => matched).node,
            updatedMatch,
        );

        const previousResults = view.store.searchResults;
        let releaseRead;
        const read = new Promise((resolve) => { releaseRead = resolve; });
        view.app.vault.cachedRead = () => read;
        view.searchCache.clear();
        view.handleSearchChange('Recipes', true);
        const pending = view.runSearch(view.searchRequestId);
        assert.equal(view.store.searchResults, previousResults);
        assert.equal(view.store.focusedKey, parent.key);
        releaseRead('');
        await pending;
        assert.notEqual(view.store.searchResults, previousResults);
        assert.equal(
            view.store.searchResults.get('test').find(({ matched }) => matched).node,
            child,
        );
        assert.equal(view.store.focusedKey, parent.key);

        let releaseOldRead;
        const oldRead = new Promise((resolve) => { releaseOldRead = resolve; });
        view.app.vault.cachedRead = () => oldRead;
        view.searchCache.clear();
        view.handleSearchChange('Cooking', true);
        const outdated = view.runSearch(view.searchRequestId);
        view.handleSearchChange('Unrelated', true);
        const latest = view.runSearch(view.searchRequestId);
        releaseOldRead('');
        await Promise.all([outdated, latest]);
        assert.deepEqual(
            view.store.searchResults.get('test')
                .filter(({ matched }) => matched)
                .map(({ node }) => node.file.basename),
            ['Unrelated'],
        );

        view.handleSearchChange('', false);
        assert.equal(view.store.searchResults, null);
        assert.equal(view.store.searchCollapsed.size, 0);
        assert.equal(view.searchStatus.textContent, '');
    } finally {
        if (originalWindow === undefined) delete global.window;
        else global.window = originalWindow;
    }
});
