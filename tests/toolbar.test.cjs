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

const transformed = esbuild.transformSync(
    require('node:fs').readFileSync('src/ui/toolbar.ts', 'utf8'),
    { loader: 'ts', format: 'cjs' },
);
const compiled = { exports: {} };
const obsidian = {
    Notice: class {},
    setIcon(element, icon) {
        element.setAttribute('data-icon', icon);
    },
};
new Function('require', 'module', 'exports', transformed.code)(
    (name) =>
        ({
            obsidian,
            '../actions/createNote': {
                addChildNote: async () => ({ path: 'new.md' }),
            },
            '../actions/notices': { noteActionNotice: () => '' },
            './menu': { showSortMenu: () => {} },
        })[name] ?? require(name),
    compiled,
    compiled.exports,
);
const { createTreeToolbar } = compiled.exports;

test('toolbar search icons and reveal controls work', () => {
    let activeFile = null;
    const listeners = new Map();
    const revealed = [];
    let cycleResets = 0;
    const searchChanges = [];
    const store = {
        autoReveal: false,
        expanded: new Set(),
        roots: [],
        subscribe: () => () => {},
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
    searchInput.value = 'hello';
    searchInput.dispatchEvent(new dom.window.Event('input'));
    assert.equal(clearButton.hidden, false);
    assert.deepEqual(searchChanges.at(-1), { query: 'hello', open: true });
    clearButton.click();
    assert.ok(clearButton.hidden);
    assert.deepEqual(searchChanges.at(-1), { query: '', open: false });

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
    for (const callback of listeners.values()) callback(activeFile);
    assert.equal(cycleResets, 1);

    activeFile = null;
    for (const callback of listeners.values()) callback(activeFile);
    assert.ok(revealButton.disabled);
    assert.equal(cycleResets, 2);

    toolbar.destroy();
    assert.equal(listeners.size, 0);
});
