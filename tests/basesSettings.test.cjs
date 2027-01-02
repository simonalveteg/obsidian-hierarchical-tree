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
prototype.empty = function () { this.replaceChildren(); };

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
    Modal: class {
        constructor(app) { this.app = app; this.contentEl = document.createElement('div'); }
        setTitle(title) { this.title = title; }
        open() { document.body.append(this.contentEl); this.onOpen(); }
        close() { this.onClose(); this.contentEl.remove(); }
    },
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
        if (id === './IconModal') return {
            IconModal: class { static choose(app, current, onSelect) { onSelect('star'); } },
        };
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

test('group and icon popups persist filters and release their editors on close', async () => {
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
    assert.equal(container.querySelectorAll('textarea').length, 0);
    assert.equal(container.querySelectorAll('.note-hierarchy-group-icon-button').length, 0);
    assert.equal(container.querySelector('.note-hierarchy-group-name').textContent, 'Group');
    assert.equal(container.querySelectorAll('.note-hierarchy-group-edit').length, 2);
    const enabled = container.querySelector('.note-hierarchy-group-checkbox');
    enabled.checked = false;
    enabled.dispatchEvent(new window.Event('change'));
    container.querySelectorAll('.note-hierarchy-group-edit')[0].click();
    await new Promise((resolve) => window.setTimeout(resolve, 5));
    let modal = document.body.lastElementChild;
    assert.match(modal.querySelector('.note-hierarchy-filter-count').textContent, /1 direct match/);
    assert.equal(modal.querySelector('details').hidden, true);
    const name = modal.querySelector('.note-hierarchy-group-name-input');
    assert.equal(name.parentElement, modal.querySelector('.note-hierarchy-group-icon-button').parentElement);
    modal.querySelector('.note-hierarchy-group-icon-button').click();
    name.value = 'Changed group';
    name.dispatchEvent(new window.Event('input'));
    visualEditors.at(-1).onChange('filters: "visual"');
    const groupEditor = modal.querySelector('textarea');
    assert.equal(groupEditor.value, 'filters: "visual"');
    groupEditor.value = 'filters: \'file.hasTag("work")\'';
    groupEditor.dispatchEvent(new window.Event('input'));
    modal.querySelector('.mod-cta').click();
    assert.equal(listeners.size, 0);
    container.querySelectorAll('.note-hierarchy-group-edit')[1].click();
    await new Promise((resolve) => window.setTimeout(resolve, 5));
    modal = document.body.lastElementChild;
    assert.match(modal.querySelector('.note-hierarchy-filter-count').textContent, /Invalid formula/);
    assert.equal(modal.querySelector('.note-hierarchy-group-name-input'), null);
    const iconEditor = modal.querySelector('textarea');
    iconEditor.value = 'filters: \'status == "done"\'';
    iconEditor.dispatchEvent(new window.Event('input'));
    await new Promise((resolve) => window.setTimeout(resolve, 250));
    await tab.saveQueue;
    assert.equal(saved.customGroups[0].base, groupEditor.value);
    assert.equal(saved.customGroups[0].label, 'Changed group');
    assert.equal(saved.customGroups[0].icon, 'star');
    assert.equal(saved.customGroups[0].enabled, false);
    assert.equal(saved.iconRules[0].base, iconEditor.value);
    assert.ok(syncs >= 1);
    modal.querySelector('.mod-cta').click();
    assert.equal(listeners.size, 0);
    allowVisualSaving = false;
    failNative = true;
    container.querySelector('.note-hierarchy-group-edit').click();
    await new Promise((resolve) => window.setTimeout(resolve, 5));
    modal = document.body.lastElementChild;
    assert.match(modal.textContent, /popup cannot save edits here/);
    assert.equal(modal.querySelector('.note-hierarchy-bases-visual').hasAttribute('inert'), true);
    assert.equal(modal.querySelector('details').hidden, false);
    assert.equal(modal.querySelector('details').open, true);
    modal.querySelector('.mod-cta').click();
    failNative = false;
    container.querySelector('.note-hierarchy-group-edit').click();
    await new Promise((resolve) => window.setTimeout(resolve, 5));
    modal = document.body.lastElementChild;
    assert.equal(modal.querySelector('.note-hierarchy-bases-visual').classList.contains('is-inline'), true);
    assert.equal(modal.querySelector('details').hidden, true);
    modal.querySelector('.mod-cta').click();
    allowVisualSaving = true;
    failNative = true;
    container.querySelector('.note-hierarchy-group-edit').click();
    await new Promise((resolve) => window.setTimeout(resolve, 5));
    modal = document.body.lastElementChild;
    assert.match(modal.textContent, /Use the filter popup instead/);
    assert.equal(modal.querySelector('details').hidden, false);
    assert.equal(modal.querySelector('.note-hierarchy-bases-visual').hasAttribute('inert'), false);
    modal.querySelector('.mod-cta').click();
    failNative = false;
    delayPopup = true;
    container.querySelector('.note-hierarchy-group-edit').click();
    await new Promise((resolve) => window.setTimeout(resolve, 5));
    modal = document.body.lastElementChild;
    assert.equal(modal.querySelector('.note-hierarchy-bases-visual').classList.contains('is-inline'), true);
    assert.doesNotMatch(modal.textContent, /Loading filter editor/);
    modal.querySelector('.mod-cta').click();
    delayPopup = false;
    container.querySelectorAll('.note-hierarchy-group-edit')[1].click();
    modal = document.body.lastElementChild;
    modal.querySelector('.mod-warning').click();
    await tab.saveQueue;
    assert.equal(settings.iconRules.length, 0);
    assert.equal(saved.iconRules.length, 0);
    assert.equal(listeners.size, 0);
    tab.hide();
    container.remove();
});

test('group and icon handles reorder independently by keyboard and pointer', async () => {
    const settings = {
        customGroups: ['a', 'b', 'c'].map((id) => ({ id, label: id, icon: null, enabled: true, base: '' })),
        iconRules: ['x', 'y'].map((id) => ({ id, icon: null, enabled: true, base: '' })),
    };
    const saved = [];
    const plugin = {
        settings, register() {}, async saveData(data) { saved.push(data); }, syncQueries() {},
    };
    const app = { workspace: { getLeavesOfType: () => [] } };
    const tab = new compiled.exports.NoteHierarchySettingTab(app, plugin, 'test');
    const container = document.createElement('div');
    document.body.append(container);
    tab.renderGroups(container);
    tab.renderIconRules(container);
    const lists = container.querySelectorAll('.note-hierarchy-custom-groups-list');
    const groupHandle = lists[0].querySelector('.note-hierarchy-group-move');
    assert.equal(groupHandle.hasAttribute('aria-label'), false);
    assert.equal(groupHandle.hasAttribute('title'), false);
    assert.equal(groupHandle.textContent, 'Reorder group. Use up and down arrow keys.');
    groupHandle.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    assert.deepEqual(settings.customGroups.map((item) => item.id), ['b', 'a', 'c']);
    assert.deepEqual(Array.from(lists[0].children, (row) => row.dataset.itemId), ['b', 'a', 'c']);
    assert.equal(document.activeElement, groupHandle);
    await tab.saveQueue;
    const savesBeforeDrag = saved.length;
    const iconRows = lists[1].querySelectorAll('.note-hierarchy-custom-group-row');
    const iconHandle = iconRows[0].querySelector('.note-hierarchy-group-move');
    assert.equal(iconHandle.textContent, 'Reorder icon rule. Use up and down arrow keys.');
    iconHandle.setPointerCapture = () => {};
    iconRows[0].getBoundingClientRect = () => ({ top: 0, height: 40 });
    iconRows[1].getBoundingClientRect = () => ({ top: 50, height: 40 });
    const pointer = (type, clientY = 10) => {
        const event = new window.Event(type, { bubbles: true });
        Object.assign(event, { button: 0, pointerId: 1, clientX: 10, clientY });
        iconHandle.dispatchEvent(event);
    };
    pointer('pointerdown');
    pointer('pointermove', 30);
    assert.equal(iconRows[0].style.transform, 'translateY(20px)');
    assert.deepEqual(Array.from(lists[1].children, (row) => row.dataset.itemId), ['x', 'y']);
    pointer('pointermove', 80);
    assert.deepEqual(Array.from(lists[1].children, (row) => row.dataset.itemId), ['y', 'x']);
    assert.deepEqual(settings.iconRules.map((item) => item.id), ['x', 'y']);
    assert.equal(saved.length, savesBeforeDrag);
    pointer('pointercancel');
    assert.deepEqual(Array.from(lists[1].children, (row) => row.dataset.itemId), ['x', 'y']);
    assert.equal(iconRows[0].style.transform, '');
    pointer('pointerdown');
    pointer('pointermove', 80);
    pointer('pointerup', 80);
    assert.equal(iconRows[0].style.transform, '');
    assert.deepEqual(settings.iconRules.map((item) => item.id), ['y', 'x']);
    assert.deepEqual(Array.from(lists[1].children, (row) => row.dataset.itemId), ['y', 'x']);
    await tab.saveQueue;
    assert.deepEqual(saved.at(-1).iconRules.map((item) => item.id), ['y', 'x']);
    assert.deepEqual(saved.at(-1).customGroups.map((item) => item.id), ['b', 'a', 'c']);
    container.remove();
});
