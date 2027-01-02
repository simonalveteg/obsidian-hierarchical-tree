const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const esbuild = require('esbuild');

const dom = new JSDOM('<!doctype html><body></body>');
global.document = dom.window.document;
global.MutationObserver = dom.window.MutationObserver;
dom.window.HTMLElement.prototype.createDiv = function (options = {}) {
    const element = document.createElement('div');
    if (options.cls) element.className = options.cls;
    for (const [key, value] of Object.entries(options.attr ?? {}))
        element.setAttribute(key, value);
    this.append(element);
    return element;
};

class Component {
    constructor() { this.children = []; this.cleanups = []; }
    load() { this.onload?.(); }
    unload() {
        for (const child of this.children) child.unload();
        for (const cleanup of this.cleanups) cleanup();
    }
    addChild(child) { this.children.push(child); child.load(); return child; }
    removeChild(child) {
        this.children = this.children.filter((item) => item !== child);
        child.unload();
    }
    register(cleanup) { this.cleanups.push(cleanup); }
}

class BasesView extends Component {
    constructor(controller) {
        super();
        this.config = { get: (key) => controller[key] };
        this.data = { data: [] };
    }
}

const rendered = [];
const notices = [];
let createView;
const obsidian = {
    Component,
    BasesView,
    Notice: class { constructor(message) { notices.push(message); } },
    parseYaml: JSON.parse,
    stringifyYaml: JSON.stringify,
    MarkdownRenderer: {
        async render(app, text, element) {
            const config = JSON.parse(text.split('\n')[1]);
            const view = createView(config.views[0]);
            element.createDiv({ cls: 'bases-view' });
            rendered.push({ config, view, element });
        },
    },
};
const bundle = esbuild.buildSync({
    stdin: {
        contents: `
            export { BasesQueries, registerNotesBasesView, removeLegacyFalseFilters } from './src/core/basesQueries';
            export { createGroups } from './src/core/groups';
            export { buildRoots, nodeLabel } from './src/core/tree';
            export { resolveRuleIcon } from './src/core/iconRules';
            export { DEFAULT_SETTINGS } from './src/settings';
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
const { BasesQueries, registerNotesBasesView, removeLegacyFalseFilters, createGroups, buildRoots, nodeLabel, resolveRuleIcon, DEFAULT_SETTINGS } = compiled.exports;
const tick = () => new Promise(setImmediate);

test('default Orphans group filters notes without a parent or children', () => {
    const orphans = DEFAULT_SETTINGS.customGroups.find(
        (group) => group.id === 'orphans',
    );
    assert.ok(orphans);
    assert.equal(orphans.label, 'Orphans');
    assert.equal(orphans.enabled, true);
    assert.match(
        orphans.base,
        /file\.backlinks\.filter\(list\(file\(value\)\.properties\.up\)\.contains\(file\.asLink\(\)\)\)\.isEmpty\(\)/,
    );
    assert.match(orphans.base, /up\.isEmpty\(\)/);
});

test('legacy false placeholders are removed without changing other conditions', () => {
    const source = JSON.stringify({
        filters: 'false',
        formulas: { amount: '1' },
        views: [{ filters: { and: ['false', { and: ['kept', 'false'] }, { or: ['false', 'other'] }] } }],
    });
    assert.deepEqual(JSON.parse(removeLegacyFalseFilters(source)), {
        formulas: { amount: '1' },
        views: [{ filters: { and: [{ and: ['kept'] }, { or: ['false', 'other'] }] } }],
    });
    assert.equal(removeLegacyFalseFilters('{"views":[{"filters":"false"}]}'), '{"views":[{}]}');
    const untouched = '{"filters":{"or":["false","other"]}}';
    assert.equal(removeLegacyFalseFilters(untouched), untouched);
    assert.throws(() => removeLegacyFalseFilters('invalid'));
});

test('live Bases results drive groups and icon rules, and replaced queries cannot update them', async () => {
    rendered.length = 0;
    registerNotesBasesView({
        registerBasesView(id, registration) {
            createView = registration.factory;
            return true;
        },
    });
    const queries = new BasesQueries({}, true);
    queries.load();
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.customGroups = [{ id: 'work', label: 'Work', icon: null, enabled: true, base: '{}' }];
    settings.iconRules = [{ id: 'rule', icon: 'star', enabled: true, base: '{}' }];
    queries.sync([{ id: 'group:work', base: '{}' }, { id: 'icon:rule', base: '{}' }]);
    await tick();
    assert.equal(rendered.length, 2);
    const a = { path: 'a.md', basename: 'a', extension: 'md', stat: { ctime: 0, mtime: 0 } };
    const b = { path: 'b.md', basename: 'b', extension: 'md', stat: { ctime: 0, mtime: 0 } };
    const attachment = { path: 'image.png', name: 'image.png', basename: 'image', extension: 'png', stat: { ctime: 0, mtime: 0 } };
    rendered[0].view.data.data = [a, attachment].map((file) => ({ file }));
    rendered[0].view.onDataUpdated();
    rendered[1].view.data.data = [a, attachment].map((file) => ({ file }));
    rendered[1].view.onDataUpdated();
    const app = { vault: { getName: () => 'Vault' } };
    const group = createGroups(app, settings, queries).custom[0];
    assert.equal(group.filter(a, app, new Set()), true);
    assert.equal(group.filter(attachment, app, new Set()), true);
    assert.equal(resolveRuleIcon(a, settings.iconRules, queries), 'star');
    assert.equal(resolveRuleIcon(attachment, settings.iconRules, queries), 'star');
    assert.equal(resolveRuleIcon(b, settings.iconRules, queries), null);
    settings.customGroups[0].includeDescendants = true;
    const parentIndex = new Map([[b.path, [a]]]);
    const tree = buildRoots(app, [a, b], parentIndex, new Map(), createGroups(app, settings, queries), [a, b], undefined, {
        visible: [attachment], all: [attachment],
    });
    const work = tree.find((root) => root.group.id === 'work');
    assert.equal(work.children.find((node) => node.file === a).children[0].file, b);
    assert.ok(work.children.some((node) => node.file === attachment));
    assert.equal(nodeLabel(work.children.find((node) => node.file === attachment)), 'image.png');
    assert.equal(nodeLabel(work.children.find((node) => node.file === a)), 'a');
    assert.ok(!tree.find((root) => root.group.id === 'vault').children.some((node) => node.file === attachment));

    const hiddenTree = buildRoots(app, [a, b], parentIndex, new Map(), createGroups(app, settings, queries), [a, b], undefined, {
        visible: [], all: [attachment],
    });
    assert.ok(!hiddenTree.find((root) => root.group.id === 'work').children.some((node) => node.file === attachment));
    settings.customGroups[0].ignoreGlobalFilters = true;
    settings.shortcuts = [attachment.path];
    const allTree = buildRoots(app, [a, b], parentIndex, new Map(), createGroups(app, settings, queries), [a, b], undefined, {
        visible: [], all: [attachment],
    });
    assert.ok(allTree.find((root) => root.group.id === 'work').children.some((node) => node.file === attachment));
    assert.ok(allTree.find((root) => root.group.id === 'shortcuts').children.some((node) => node.file === attachment));

    const old = rendered[0].view;
    queries.sync([{ id: 'group:work', base: '{"filters":"new"}' }]);
    assert.equal(group.filter(a, app, new Set()), false);
    old.data.data = [{ file: a }];
    old.onDataUpdated();
    assert.equal(group.filter(a, app, new Set()), false);
    await tick();
    rendered[2].view.data.data = [{ file: b }];
    rendered[2].view.onDataUpdated();
    assert.equal(group.filter(b, app, new Set()), true);
    assert.equal(queries.get('icon:rule'), undefined);
    queries.unload();
});

test('childless notes are omitted from the vault tree', () => {
    const note = { path: 'alone.md', basename: 'alone', stat: { ctime: 0, mtime: 0 } };
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.showShortcuts = false;
    settings.customGroups = [];
    const app = { vault: { getName: () => 'Vault' } };
    const roots = buildRoots(app, [note], new Map(), new Map(), createGroups(app, settings));
    assert.equal(roots.find((root) => root.group.id === 'vault'), undefined);
});

test('invalid queries and disabled Bases report errors instead of matching notes', async () => {
    notices.length = 0;
    const queries = new BasesQueries({}, true);
    queries.load();
    queries.sync([{ id: 'group:bad', base: 'invalid' }]);
    await tick();
    assert.ok(queries.get('group:bad').error);
    assert.equal(queries.get('group:bad').paths.size, 0);
    assert.match(notices[0], /Bases query group:bad/);
    queries.unload();

    const unavailable = new BasesQueries({}, false);
    unavailable.load();
    unavailable.sync([{ id: 'group:bad', base: '{}' }]);
    assert.match(unavailable.get('group:bad').error, /Enable the Bases core plugin/);
    assert.equal(unavailable.get('group:bad').paths.size, 0);
    unavailable.refresh();
    assert.match(unavailable.get('group:bad').error, /Enable the Bases core plugin/);
    unavailable.unload();
});

test('refresh reruns current queries and ignores updates from the old views', async () => {
    rendered.length = 0;
    registerNotesBasesView({
        registerBasesView(id, registration) {
            createView = registration.factory;
            return true;
        },
    });
    const queries = new BasesQueries({}, true);
    queries.load();
    queries.sync([{ id: 'group:work', base: '{}' }, { id: 'icon:rule', base: '{}' }]);
    await tick();
    const old = rendered[0].view;
    old.data.data = [{ file: { path: 'old.md', extension: 'md' } }];
    old.onDataUpdated();
    queries.refresh();
    assert.equal(queries.get('group:work').pending, true);
    old.onDataUpdated();
    assert.equal(queries.get('group:work').pending, true);
    await tick();
    assert.equal(rendered.length, 4);
    rendered[2].view.data.data = [{ file: { path: 'new.md', extension: 'md' } }];
    rendered[2].view.onDataUpdated();
    assert.deepEqual([...queries.get('group:work').paths], ['new.md']);
    assert.equal(queries.get('icon:rule').pending, true);
    queries.unload();
});

test('query applies the view filter as well as the global filter, without preview limits', async () => {
    rendered.length = 0;
    registerNotesBasesView({
        registerBasesView(id, registration) {
            createView = registration.factory;
            return true;
        },
    });
    const queries = new BasesQueries({}, true);
    queries.load();
    const source = JSON.stringify({
        filters: 'global',
        formulas: { calc: '1' },
        views: [{ type: 'table', name: 'Preview', filters: 'local', limit: 1 }],
    });
    queries.sync([{ id: 'group:work', base: source }]);
    await tick();
    assert.equal(rendered[0].config.filters, 'global');
    assert.equal(rendered[0].config.views[0].filters, 'local');
    assert.equal(rendered[0].config.views[0].limit, undefined);
    queries.sync([{ id: 'group:work', base: '{"views":[{},{}]}' }]);
    await tick();
    assert.match(queries.get('group:work').error, /exactly one/);
    queries.unload();
});
