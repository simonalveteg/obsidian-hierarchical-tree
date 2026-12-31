const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const esbuild = require('esbuild');

const dom = new JSDOM(`<!doctype html><style>${fs.readFileSync('styles.css', 'utf8')}</style><body></body>`);
global.window = dom.window;
global.document = dom.window.document;
const prototype = window.HTMLElement.prototype;
prototype.createEl = function (tag, options = {}) {
    const element = document.createElement(tag);
    if (options.cls) element.className = options.cls;
    if (options.text) element.textContent = options.text;
    for (const [key, value] of Object.entries(options.attr ?? {}))
        element.setAttribute(key, value);
    this.append(element);
    return element;
};
prototype.createDiv = function (options) { return this.createEl('div', options); };
prototype.createSpan = function (options) { return this.createEl('span', options); };
prototype.setText = function (text) { this.textContent = text; };

const bundle = esbuild.buildSync({
    entryPoints: ['src/ui/settings.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['obsidian', '../core/basesQueries', './view', './IconModal', './basesEditor', './nativeBasesFilters'],
});
const stub = {
    Component: class {
        addChild(child) { return child; }
        removeChild() {}
        register() {}
    },
    PluginSettingTab: class { constructor(app) { this.app = app; } hide() {} },
    FuzzySuggestModal: class {},
    TFolder: class {},
    Notice: class {},
    Setting: class {
        setName() { return this; }
        setDesc() { return this; }
        addToggle(callback) {
            callback({ setValue() { return this; }, onChange() { return this; } });
            return this;
        }
    },
    setIcon() {},
};
const visualEditors = [];
let allowVisualSaving = true;
let failNative = false;
let delayPopup = false;
const compiled = { exports: {} };
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(
    (id) => {
        if (id === 'obsidian') return stub;
        if (id === '../core/basesQueries') return { EMPTY_BASE: 'filters: "true"\n' };
        if (id === './view') return { NoteTreeView: class {}, VIEW_TYPE_NOTE_TREE: 'tree' };
        if (id === './IconModal') return { IconModal: class {} };
        if (id === './basesEditor') return {
            renderBasesEditor: async (app, source, el, owner, onChange) => {
                visualEditors.push({ source, onChange });
                if (delayPopup) return new Promise(() => {});
                return allowVisualSaving;
            },
        };
        if (id === './nativeBasesFilters') return {
            renderNativeBasesFilters: async () => {
                if (failNative) throw new Error('Unsupported internals');
            },
        };
        return require(id);
    },
    compiled,
    compiled.exports,
);

test('property settings show placeholders and persist custom and default values', async () => {
    const settings = {
        parentKey: 'up', iconProperty: 'icon',
        createdDateProperty: '', modifiedDateProperty: '',
    };
    const saved = [];
    const plugin = {
        settings,
        register() {},
        async saveData(data) { saved.push(data); },
        syncQueries() {},
    };
    const app = { workspace: { getLeavesOfType: () => [] } };
    const tab = new compiled.exports.NoteHierarchySettingTab(app, plugin, 'test');
    const definitions = tab.getSettingDefinitions();
    function render(name) {
        const input = {
            setPlaceholder(value) { this.placeholder = value; return this; },
            setValue(value) { this.value = value; return this; },
            onChange(callback) { this.change = callback; return this; },
        };
        const setting = {
            setName() { return this; },
            setDesc() { return this; },
            addText(callback) { callback(input); return this; },
        };
        definitions.find((definition) => definition.name === name).render(setting);
        return input;
    }
    for (const [name, placeholder] of [
        ['Parent property', 'up'], ['Icon property', 'icon'],
        ['Created date property', 'created'], ['Modified date property', 'modified'],
    ]) {
        const input = render(name);
        assert.equal(input.placeholder, placeholder);
        assert.equal(input.value, '');
    }
    render('Parent property').change(' parent ');
    render('Icon property').change(' symbol ');
    assert.equal(render('Parent property').value, 'parent');
    assert.equal(render('Icon property').value, 'symbol');
    render('Parent property').change('');
    render('Icon property').change(' ');
    await tab.saveQueue;
    assert.equal(settings.parentKey, 'up');
    assert.equal(settings.iconProperty, 'icon');
    assert.equal(saved.at(-1).iconProperty, 'icon');
    assert.equal(saved.at(-1).parentKey, 'up');
});

test('group and icon editors persist Bases YAML and show query results and errors', async () => {
    const listeners = new Set();
    const states = new Map([
        ['group:group', { paths: new Set(['a.md']), error: null, pending: false }],
        ['icon:rule', { paths: new Set(), error: 'Invalid formula', pending: false }],
    ]);
    const files = [{ path: 'a.md', parent: { path: '' } }];
    const app = {
        vault: { getMarkdownFiles: () => files },
        workspace: { getLeavesOfType: () => [] },
    };
    const settings = {
        customGroups: [{ id: 'group', label: 'Group', icon: null, enabled: true, base: 'filters: "true"' }],
        iconRules: [{ id: 'rule', icon: 'star', enabled: true, base: 'filters: "false"' }],
        includedFolders: [], includedTags: [], excludedFolders: [], excludedTags: [],
    };
    let saved;
    let syncs = 0;
    const plugin = {
        settings,
        register() {},
        addChild(child) { return child; },
        removeChild() {},
        async saveData(data) { saved = structuredClone(data); },
        syncQueries() { syncs++; for (const listener of listeners) listener(); },
        queries: {
            get: (id) => states.get(id),
            subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        },
    };
    const tab = new compiled.exports.NoteHierarchySettingTab(app, plugin, 'test');
    const container = document.createElement('div');
    document.body.append(container);
    tab.renderGroups(container);
    tab.renderIconRules(container);
    await new Promise((resolve) => window.setTimeout(resolve, 5));
    const iconDelete = container.querySelector('.is-icon-rule .note-hierarchy-group-delete');
    const groupDelete = container.querySelector('.note-hierarchy-group-header:not(.is-icon-rule) .note-hierarchy-group-delete');
    assert.equal(window.getComputedStyle(iconDelete).gridColumn, '4');
    assert.notEqual(window.getComputedStyle(groupDelete).gridColumn, '4');
    const editors = container.querySelectorAll('textarea');
    const statuses = container.querySelectorAll('.note-hierarchy-filter-count');
    assert.match(statuses[0].textContent, /1 direct match/);
    assert.match(statuses[1].textContent, /Invalid formula/);
    assert.equal(visualEditors.length, 2);
    assert.equal(container.querySelector('details').hidden, true);
    assert.doesNotMatch(container.textContent, /Global filters in Bases YAML/);
    visualEditors[0].onChange('filters: "visual"');
    assert.equal(editors[0].value, 'filters: "visual"');
    editors[0].value = 'filters: \'file.hasTag("work")\'';
    editors[0].dispatchEvent(new window.Event('input'));
    editors[1].value = 'filters: \'status == "done"\'';
    editors[1].dispatchEvent(new window.Event('input'));
    await new Promise((resolve) => window.setTimeout(resolve, 250));
    await tab.saveQueue;
    assert.equal(saved.customGroups[0].base, editors[0].value);
    assert.equal(saved.iconRules[0].base, editors[1].value);
    assert.equal(syncs, 1);
    tab.hide();
    assert.equal(listeners.size, 0);
    allowVisualSaving = false;
    failNative = true;
    tab.renderGroups(container);
    await new Promise((resolve) => window.setTimeout(resolve, 5));
    const newCard = container.querySelectorAll('.note-hierarchy-custom-group')[2];
    assert.match(newCard.textContent, /popup cannot save edits here/);
    assert.equal(newCard.querySelector('.note-hierarchy-bases-visual').hasAttribute('inert'), true);
    assert.equal(newCard.querySelector('details').hidden, false);
    assert.equal(newCard.querySelector('details').open, true);
    tab.hide();
    failNative = false;
    tab.renderGroups(container);
    await new Promise((resolve) => window.setTimeout(resolve, 5));
    const inlineCard = Array.from(container.querySelectorAll('.note-hierarchy-custom-group')).at(-1);
    assert.equal(inlineCard.querySelector('.note-hierarchy-bases-visual').classList.contains('is-inline'), true);
    assert.equal(inlineCard.querySelector('details').hidden, true);
    assert.equal(inlineCard.querySelector('details').open, false);
    tab.hide();
    allowVisualSaving = true;
    failNative = true;
    tab.renderGroups(container);
    await new Promise((resolve) => window.setTimeout(resolve, 5));
    const fallbackCard = Array.from(container.querySelectorAll('.note-hierarchy-custom-group')).at(-1);
    assert.match(fallbackCard.textContent, /Use the filter popup instead/);
    assert.equal(fallbackCard.querySelector('details').hidden, false);
    assert.equal(fallbackCard.querySelector('.note-hierarchy-bases-visual').hasAttribute('inert'), false);
    tab.hide();
    failNative = false;
    delayPopup = true;
    tab.renderGroups(container);
    await new Promise((resolve) => window.setTimeout(resolve, 5));
    const pendingPopupCard = Array.from(container.querySelectorAll('.note-hierarchy-custom-group')).at(-1);
    assert.equal(pendingPopupCard.querySelector('.note-hierarchy-bases-visual').classList.contains('is-inline'), true);
    assert.doesNotMatch(pendingPopupCard.textContent, /Loading filter editor/);
    tab.hide();
    container.remove();
});
