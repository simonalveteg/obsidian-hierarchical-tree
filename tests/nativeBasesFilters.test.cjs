const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const esbuild = require('esbuild');

const dom = new JSDOM('<!doctype html><body></body>');
global.window = dom.window;
global.document = dom.window.document;
dom.window.HTMLElement.prototype.createDiv = function (options = {}) {
    const element = document.createElement('div');
    if (options.cls) element.className = options.cls;
    for (const [key, value] of Object.entries(options.attr ?? {}))
        element.setAttribute(key, value);
    this.append(element);
    return element;
};

class Component {
    constructor() { this.cleanups = []; }
    register(cleanup) { this.cleanups.push(cleanup); }
    unload() { for (const cleanup of this.cleanups) cleanup(); }
}
class BasesView extends Component {
    constructor(controller) {
        super();
        this.config = { get: (key) => controller.config[key] };
        this.data = { data: [] };
    }
}
class Section {
    constructor() {
        this.sectionEl = document.createElement('div');
        this.header = document.createElement('div');
        this.header.textContent = 'Filters';
        this.sectionEl.append(this.header);
        this.value = null;
        this.root = { serialize: () => this.value };
    }
    set(value, rows) {
        this.value = value;
        this.sectionEl.replaceChildren(this.header);
        for (let index = 0; index < rows; index++) {
            const row = document.createElement('div');
            row.className = 'filter-row';
            this.sectionEl.append(row);
        }
    }
}
function countRows(value) {
    if (typeof value === 'string') return 1;
    if (!value) return 0;
    return Object.values(value).flat().reduce((count, child) => count + countRows(child), 0);
}
class Editor {
    static instances = [];
    constructor(context, host, sections) {
        this.sections = sections;
        Editor.instances.push(this);
    }
    updateQuery(callback, filters) {
        this.callback = callback;
        filters.forEach((filter, index) => {
            const value = filter ? { and: [filter.value] } : null;
            this.sections[index].set(value, countRows(value));
        });
    }
    display() {
        if (renderEmpty)
            for (const section of this.sections) section.sectionEl.replaceChildren();
        if (relocateSections) {
            const detached = document.createElement('div');
            for (const section of this.sections) detached.append(section.sectionEl);
        }
    }
    clearSpringLoad() { this.closed = true; }
}
class Query {
    static parse({ filters }) {
        return { filters: { value: filters, hasError: () => filters === 'invalid' } };
    }
}
let createView;
let controller;
let renderEmpty = false;
let relocateSections = false;
const obsidian = {
    Component,
    BasesView,
    Notice: class {},
    Platform: { isMobile: false },
    parseYaml: JSON.parse,
    stringifyYaml: JSON.stringify,
    MarkdownRenderer: {
        async render(app, text) {
            const config = JSON.parse(text.split('\n')[1]);
            controller.config = config.views[0];
            createView(controller).onDataUpdated();
        },
    },
};
const bundle = esbuild.buildSync({
    stdin: {
        contents: `
            export { renderNativeBasesFilters } from './src/ui/nativeBasesFilters';
            export { registerNotesBasesView } from './src/core/basesQueries';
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
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(
    (id) => id === 'obsidian' ? obsidian : require(id),
    compiled,
    compiled.exports,
);
const { renderNativeBasesFilters, registerNotesBasesView } = compiled.exports;
registerNotesBasesView({
    registerBasesView(id, registration) {
        createView = registration.factory;
        return true;
    },
});

function makeController() {
    return {
        app: {},
        query: new Query(),
        filterMenu: { viewSection: new Section(), filterEditor: new Editor({}, () => {}, []) },
        getViewConfig() {},
        getProperties() {},
        evaluateProperty() {},
        getWidgetForProperty() {},
        getEditorLanguageSupport() {},
    };
}

test('embedded controls combine filters without losing configuration or incomplete edits', async () => {
    controller = makeController();
    const owner = new Component();
    const host = document.createElement('div');
    document.body.append(host);
    let source = JSON.stringify({
        filters: 'global',
        formulas: { amount: '1' },
        views: [{ type: 'table', name: 'Filter', filters: 'local' }],
    });
    const errors = [];
    let saves = 0;
    await renderNativeBasesFilters({}, () => source, host, owner, (next) => {
        source = next;
        saves++;
    }, (error) => errors.push(error));
    const editor = Editor.instances.at(-1);
    assert.equal(host.querySelectorAll('.bases-filter-page').length, 1);
    assert.equal(editor.sections.length, 1);
    assert.equal(editor.sections[0].sectionEl.classList.contains('note-hierarchy-view-filter-section'), true);
    assert.deepEqual(editor.sections[0].value, { and: [{ and: ['global', 'local'] }] });
    assert.equal(saves, 0);
    editor.sections[0].set({ and: ['global', 'local', 'new'] }, 3);
    editor.callback();
    const saved = JSON.parse(source);
    assert.equal(saved.filters, undefined);
    assert.deepEqual(saved.views[0].filters, { and: ['global', 'local', 'new'] });
    assert.deepEqual(saved.formulas, { amount: '1' });
    assert.equal(saves, 1);
    editor.sections[0].set({ or: ['one', 'two'] }, 3);
    editor.callback();
    assert.match(errors.at(-1), /unfinished/);
    assert.equal(saves, 1);
    editor.sections[0].set('invalid', 1);
    editor.callback();
    assert.match(errors.at(-1), /invalid/);
    assert.equal(saves, 1);
    editor.sections[0].set(null, 0);
    editor.callback();
    assert.equal(JSON.parse(source).views[0].filters, undefined);
    owner.unload();
    assert.equal(host.querySelector('.note-hierarchy-native-query'), null);
    assert.equal(host.querySelector('.note-hierarchy-inline-filter-menu'), null);
    editor.sections[0].set('other', 1);
    editor.callback();
    assert.equal(saves, 2);
    assert.equal(editor.closed, true);
    host.remove();
});

test('incompatible internal APIs fail without saving', async () => {
    controller = { config: {} };
    const owner = new Component();
    let saved = false;
    await assert.rejects(
        renderNativeBasesFilters({}, () => '{}', document.createElement('div'), owner,
            () => { saved = true; }, () => {}),
        /compatible filter editor/,
    );
    assert.equal(saved, false);
    owner.unload();
});

test('closing while initialization resolves prevents a stale editor from being created', async () => {
    controller = makeController();
    const owner = new Component();
    const host = document.createElement('div');
    const count = Editor.instances.length;
    const rendering = renderNativeBasesFilters({}, () => '{}', host, owner, () => {}, () => {});
    owner.unload();
    await assert.rejects(rendering, /closed/);
    assert.equal(Editor.instances.length, count);
    assert.equal(host.querySelector('.bases-filter-page'), null);
    assert.equal(host.querySelector('.note-hierarchy-native-query'), null);
});

test('an editor that renders no controls reports failure', async () => {
    controller = makeController();
    const owner = new Component();
    renderEmpty = true;
    try {
        await assert.rejects(
            renderNativeBasesFilters({}, () => '{}', document.createElement('div'), owner, () => {}, () => {}),
            /did not render its controls/,
        );
    } finally {
        renderEmpty = false;
        owner.unload();
    }
});

test('native controls stay mounted if display moves sections to a detached container', async () => {
    controller = makeController();
    const owner = new Component();
    const host = document.createElement('div');
    relocateSections = true;
    try {
        await renderNativeBasesFilters({}, () => '{}', host, owner, () => {}, () => {});
        const panel = host.querySelector('.bases-filter-page');
        assert.equal(panel.children.length, 1);
        assert.equal(panel.children[0], Editor.instances.at(-1).sections[0].sectionEl);
    } finally {
        relocateSections = false;
        owner.unload();
    }
});

test('legacy match-nothing filter is visible and can be removed', async () => {
    controller = makeController();
    const owner = new Component();
    let source = JSON.stringify({ filters: 'false', views: [{ filters: 'local' }] });
    await renderNativeBasesFilters({}, () => source, document.createElement('div'), owner,
        (next) => { source = next; }, () => {});
    const section = Editor.instances.at(-1).sections[0];
    assert.deepEqual(section.value, { and: [{ and: ['false', 'local'] }] });
    section.set('local', 1);
    Editor.instances.at(-1).callback();
    assert.equal(JSON.parse(source).filters, undefined);
    assert.equal(JSON.parse(source).views[0].filters, 'local');
    owner.unload();
});

test('editor refuses to overwrite a concurrently changed filter', async () => {
    controller = makeController();
    const owner = new Component();
    let source = JSON.stringify({ filters: 'global' });
    const errors = [];
    await renderNativeBasesFilters({}, () => source, document.createElement('div'), owner,
        (next) => { source = next; }, (error) => errors.push(error));
    source = JSON.stringify({ filters: 'changed elsewhere' });
    const editor = Editor.instances.at(-1);
    editor.sections[0].set('new', 1);
    editor.callback();
    assert.equal(JSON.parse(source).filters, 'changed elsewhere');
    assert.match(errors.at(-1), /changed elsewhere/);
    owner.unload();
});
