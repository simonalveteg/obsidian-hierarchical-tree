const test = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!doctype html><html><body></body></html>');
const document = dom.window.document;
global.window = dom.window;
global.document = document;
const prototype = dom.window.HTMLElement.prototype;
prototype.createEl = function (tag, options = {}) {
    const element = document.createElement(tag);
    if (options.cls) element.className = options.cls;
    for (const [key, value] of Object.entries(options.attr ?? {}))
        element.setAttribute(key, value);
    this.appendChild(element);
    return element;
};
prototype.createDiv = function (options) {
    return this.createEl('div', options);
};
prototype.createSpan = function (options) {
    return this.createEl('span', options);
};

const [{ text: toolbarCode }] = esbuild.buildSync({
    entryPoints: ['src/ui/toolbar.ts'],
    bundle: true,
    write: false,
    format: 'cjs',
    external: ['obsidian', '../actions/*', './menu'],
}).outputFiles;
const compiled = { exports: {} };
const obsidian = {
    Notice: class {},
    setIcon(element, icon) {
        element.setAttribute('data-icon', icon);
    },
    getAllTags: (cache) => cache.tags ?? [],
};
new Function('require', 'module', 'exports', toolbarCode)(
    (name) =>
        ({
            obsidian,
            '../actions/createNote': {
                createNote: async () => ({ path: 'new.md' }),
                openNewNote: async () => {},
            },
            '../actions/notices': { noteActionNotice: () => '' },
            './menu': { showSortMenu: () => {} },
        })[name] ?? require(name),
    compiled,
    compiled.exports,
);
const { createTreeToolbar } = compiled.exports;

const viewCode = esbuild.transformSync(
    require('node:fs').readFileSync('src/ui/view.ts', 'utf8'),
    { loader: 'ts', format: 'cjs' },
).code;
const viewModule = { exports: {} };
const saveNotices = [];
new Function('require', 'module', 'exports', viewCode)(
    (name) => ({
        obsidian: {
            ItemView: class {
                constructor(leaf) { this.app = leaf.app; }
            },
            Notice: class {
                constructor(message) { saveNotices.push(message); }
            },
            debounce: (callback) => callback,
        },
        './store': { TreeStore: class { autoReveal = true; } },
        '../core/groups': { createGroups: () => ({}) },
    })[name] ?? {},
    viewModule,
    viewModule.exports,
);
const { NoteTreeView } = viewModule.exports;

test('toolbar search icons and reveal controls work', () => {
    let activeFile = null;
    const listeners = new Map();
    const revealed = [];
    let cycleResets = 0;
    let updateStore = () => {};
    const searchChanges = [];
    const autoRevealChanges = [];
    const store = {
        autoReveal: false,
        expanded: new Set(),
        roots: [],
        subscribe: (listener) => {
            updateStore = listener;
            return () => {};
        },
        revealNext: (path) => revealed.push(path),
        resetRevealCycle: () => cycleResets++,
    };
    const workspace = {
        getActiveFile: () => activeFile,
        on: (event, callback) => {
            const ref = { event, callback };
            listeners.set(ref, callback);
            return ref;
        },
        offref: (ref) => listeners.delete(ref),
    };
    const container = document.createElement('div');
    const toolbar = createTreeToolbar(
        { workspace },
        container,
        store,
        {},
        (query, open) => searchChanges.push({ query, open }),
        (enabled) => autoRevealChanges.push(enabled),
        () => [],
    );
    const revealButton = container.querySelector(
        '[aria-label="Reveal current note"]',
    );
    const searchInput = container.querySelector('.note-tree-search-input');
    const searchIcon = container.querySelector('.note-tree-search-icon');
    const clearButton = container.querySelector('[aria-label="Clear search"]');

    assert.equal(searchIcon.getAttribute('data-icon'), 'search');
    assert.equal(clearButton.getAttribute('data-icon'), 'x');
    assert.ok(clearButton.hidden);
    const originalAnimationFrame = window.requestAnimationFrame;
    window.requestAnimationFrame = (callback) => callback();
    toolbar.openSearch('group:"My projects" ');
    assert.equal(searchInput.value, 'group:"My projects" ');
    assert.equal(toolbar.searchRow.hidden, false);
    assert.equal(clearButton.hidden, false);
    assert.deepEqual(searchChanges.at(-1), { query: 'group:"My projects" ', open: true });
    window.requestAnimationFrame = originalAnimationFrame;
    container.querySelector('[aria-label="Close search"]').click();
    searchInput.value = 'hello';
    searchInput.dispatchEvent(new dom.window.Event('input'));
    assert.equal(clearButton.hidden, false);
    assert.deepEqual(searchChanges.at(-1), { query: 'hello', open: true });
    const suggestions = container.querySelector(
        '.note-tree-search-suggestions',
    );
    const suggestionButtons = [
        ...container.querySelectorAll('.note-tree-search-suggestion'),
    ];
    assert.equal(suggestions.hidden, false);
    assert.equal(
        suggestions.querySelector('.note-tree-search-suggestions-header')
            .textContent,
        'Search options',
    );
    assert.equal(
        suggestions.querySelector('.note-tree-search-suggestions-info'),
        null,
    );
    assert.equal(suggestionButtons.length, 7);
    const pathSuggestion = suggestionButtons.find(
        (button) =>
            button.querySelector('.note-tree-search-suggestion-operator')
                .textContent === 'path:',
    );
    pathSuggestion.click();
    assert.equal(searchInput.value, 'hello path:');
    assert.equal(suggestions.hidden, true);

    clearButton.click();
    assert.ok(clearButton.hidden);
    assert.deepEqual(searchChanges.at(-1), { query: '', open: false });

    searchInput.value = 'ta';
    searchInput.dispatchEvent(new dom.window.Event('input'));
    const tagSuggestion = suggestionButtons.find(
        (button) =>
            button.querySelector('.note-tree-search-suggestion-operator')
                .textContent === 'tag:',
    );
    tagSuggestion.click();
    assert.equal(searchInput.value, 'tag:');

    searchInput.value = '-ta';
    searchInput.dispatchEvent(new dom.window.Event('input'));
    tagSuggestion.click();
    assert.equal(searchInput.value, '-tag:');
    assert.deepEqual(searchChanges.at(-1), { query: '-tag:', open: true });

    searchInput.value = '-';
    searchInput.dispatchEvent(new dom.window.Event('input'));
    pathSuggestion.click();
    assert.equal(searchInput.value, '-path:');

    searchInput.value = '-';
    searchInput.dispatchEvent(new dom.window.Event('input'));
    const propertySuggestion = suggestionButtons.find(
        (button) =>
            button.querySelector('.note-tree-search-suggestion-operator')
                .textContent === '[property]',
    );
    propertySuggestion.click();
    assert.equal(searchInput.value, '-[property]');
    assert.equal(
        searchInput.value.slice(searchInput.selectionStart, searchInput.selectionEnd),
        'property',
    );

    store.expanded.add('normal');
    store.searchResults = new Map([['test', []]]);
    store.searchExpandableKeys = () => ['group:test', 'group:test/parent'];
    store.searchCollapsed = new Set();
    store.searchCollapsed.replace = function (values) {
        this.clear();
        for (const value of values) this.add(value);
        updateStore();
    };
    updateStore();
    container.querySelector('[aria-label="Collapse all"]').click();
    assert.deepEqual([...store.searchCollapsed], ['group:test', 'group:test/parent']);
    assert.deepEqual([...store.expanded], ['normal']);
    container.querySelector('[aria-label="Expand all"]').click();
    assert.equal(store.searchCollapsed.size, 0);
    assert.deepEqual([...store.expanded], ['normal']);
    store.searchResults = null;
    updateStore();

    assert.ok(revealButton.disabled);
    assert.equal(revealButton.getAttribute('data-icon'), 'crosshair');

    activeFile = { path: 'Notes/current.md' };
    for (const callback of listeners.values()) callback(activeFile);
    assert.equal(revealButton.disabled, false);
    revealButton.click();
    revealButton.click();
    assert.deepEqual(revealed, ['Notes/current.md', 'Notes/current.md']);
    assert.equal(store.autoReveal, false);
    assert.equal(cycleResets, 1);
    const autoRevealButton = container.querySelector(
        '[aria-label="Auto-reveal current note"]',
    );
    autoRevealButton.click();
    autoRevealButton.click();
    assert.deepEqual(autoRevealChanges, [true, false]);
    assert.equal(store.autoReveal, false);
    for (const callback of listeners.values()) callback(activeFile);
    assert.equal(cycleResets, 1);

    activeFile = null;
    for (const callback of listeners.values()) callback(activeFile);
    assert.ok(revealButton.disabled);
    assert.equal(cycleResets, 2);

    toolbar.destroy();
    assert.equal(listeners.size, 0);
});

test('filters suggest values from searchable notes', () => {
    const files = [
        { path: 'Work/Big plans/Alpha.md', basename: 'Alpha' },
        { path: 'Beta.md', basename: 'Beta' },
    ];
    const caches = new Map([
        [
            files[0],
            {
                tags: ['#project/active'],
                headings: [{ heading: 'Next steps' }],
                frontmatter: { status: ['In progress'], up: '[[Beta|B]]' },
            },
        ],
        [files[1], { tags: ['#idea'], frontmatter: { Status: 'Done' } }],
    ]);
    const container = document.createElement('div');
    const queries = [];
    createTreeToolbar(
        {
            metadataCache: { getFileCache: (file) => caches.get(file) },
            workspace: {
                getActiveFile: () => null,
                on: () => ({}),
                offref: () => {},
            },
        },
        container,
        { expanded: new Set(), subscribe: () => () => {} },
        {},
        (query) => queries.push(query),
        () => {},
        () => files,
        () => [{ id: 'projects', label: 'Big projects' }],
    );
    const input = container.querySelector('input');
    const popup = container.querySelector('.note-tree-search-suggestions');
    const type = (value, cursor = value.length) => {
        input.value = value;
        input.setSelectionRange(cursor, cursor);
        input.dispatchEvent(new dom.window.Event('input'));
    };
    const labels = () =>
        popup.hidden
            ? []
            : [...popup.querySelectorAll('[role="option"]')].map(
                  (option) => option.firstChild.textContent,
              );
    const pick = (label) =>
        [...popup.querySelectorAll('[role="option"]')]
            .find((option) => option.firstChild.textContent === label)
            .click();
    const press = (key) =>
        input.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', {
                key,
                cancelable: true,
            }),
        );

    type('tag:');
    assert.deepEqual(labels(), ['#idea', '#project', '#project/active']);
    type('-tag:#act');
    press('ArrowDown');
    press('Enter');
    assert.equal(input.value, '-tag:#project/active ');
    assert.equal(queries.at(-1), input.value);
    assert.ok(popup.hidden);

    type('group:big');
    assert.deepEqual(labels(), ['Big projects']);
    pick('Big projects');
    assert.equal(input.value, 'group:"Big projects" ');

    type('path:big');
    assert.deepEqual(labels(), ['Work/Big plans/']);
    pick('Work/Big plans/');
    assert.equal(input.value, 'path:"Work/Big plans/" ');

    type('file:al rest', 'file:al'.length);
    pick('Alpha');
    assert.equal(input.value, 'file:Alpha rest');

    type('section:"next st');
    pick('Next steps');
    assert.equal(input.value, 'section:"Next steps" ');

    type('[');
    assert.deepEqual(labels(), ['status', 'up']);
    pick('status');
    assert.equal(input.value, '[status:]');
    assert.deepEqual(labels(), ['Done', 'In progress']);
    pick('In progress');
    assert.equal(input.value, '[status:In progress] ');
    type('[up:');
    assert.deepEqual(labels(), ['Beta']);

    type('');
    type('ta');
    pick('tag:');
    assert.equal(input.value, 'tag:');
    assert.equal(labels().length, 3);

    type('line:');
    assert.equal(labels().length, 7);
});

test('auto-reveal changes are saved in order and restored in a new view', async () => {
    const settings = { autoReveal: true };
    let saved = { ...settings };
    const writes = [];
    let releaseFirst;
    const firstWrite = new Promise((resolve) => { releaseFirst = resolve; });
    const save = async () => {
        const snapshot = { ...settings };
        writes.push(snapshot.autoReveal);
        if (writes.length === 1) await firstWrite;
        saved = snapshot;
    };
    const view = new NoteTreeView({ app: {} }, settings, save, () => {}, {});
    assert.equal(view.store.autoReveal, true);
    view.setAutoReveal(false);
    await new Promise(setImmediate);
    view.setAutoReveal(true);
    assert.deepEqual(writes, [false]);
    releaseFirst();
    await view.autoRevealSave;
    assert.deepEqual(writes, [false, true]);
    assert.equal(saved.autoReveal, true);

    view.setAutoReveal(false);
    await view.autoRevealSave;
    const reopened = new NoteTreeView({ app: {} }, saved, save, () => {}, {});
    assert.equal(reopened.store.autoReveal, false);
});

test('auto-reveal save failures are reported and do not block later saves', async () => {
    const settings = { autoReveal: true };
    let attempts = 0;
    const view = new NoteTreeView(
        { app: {} },
        settings,
        async () => {
            attempts++;
            if (attempts === 1) throw new Error('write failed');
        },
        () => {},
        {},
    );
    const originalError = console.error;
    const errors = [];
    console.error = (...args) => errors.push(args);
    saveNotices.length = 0;
    try {
        view.setAutoReveal(false);
        await view.autoRevealSave;
        assert.deepEqual(saveNotices, ['Could not save auto-reveal setting']);
        assert.match(errors[0][1].message, /write failed/);
        view.setAutoReveal(true);
        await view.autoRevealSave;
        assert.equal(attempts, 2);
    } finally {
        console.error = originalError;
    }
});
