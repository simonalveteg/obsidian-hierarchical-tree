const test = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const fs = require('node:fs');

const notices = [];
class Plugin {
    constructor(app) {
        this.app = app;
        this.manifest = { id: 'hierarchical-notes' };
    }

    async loadData() {
        return { groupSchemaVersion: 3 };
    }

    registerEvent() {}
    register(cleanup) { this.cleanup = cleanup; }
    addSettingTab() {}
    registerView() {}
    addCommand() {}
    addChild(child) { return child; }
    registerMarkdownPostProcessor() {}
}

const defaults = {
    parentKey: 'up',
    iconProperty: 'icon',
    shortcuts: [],
    pinnedNotes: [],
    autoReveal: true,
    includedFolders: [],
    includedTags: [],
    excludedFolders: [],
    excludedTags: [],
    builtinGroups: { vault: {}, shortcuts: {} },
    customGroups: [],
};
const modules = {
    obsidian: {
        Plugin,
        Notice: class {
            constructor(message) {
                notices.push(message);
            }
        },
    },
    './ui/view': { NoteTreeView: class {}, VIEW_TYPE_NOTE_TREE: 'note-tree' },
    './settings': { DEFAULT_SETTINGS: defaults },
    './ui/settings': { NoteHierarchySettingTab: class {} },
    './ui/basesEditor': { connectBasesEditor() {} },
    './ui/ActionHistoryModal': { ActionHistoryModal: class {} },
    './core/history': { actionHistory: { clear() {}, rename() {} } },
    './core/basesQueries': {
        BasesQueries: class {
            sync(definitions) { this.definitions = definitions; }
            refresh() { this.refreshes = (this.refreshes ?? 0) + 1; }
        },
        EMPTY_BASE: 'filters: "true"\n',
        removeLegacyFalseFilters: (source) => {
            if (source === 'invalid') throw new Error('Invalid filter');
            return source.replace('legacy-placeholder:', '');
        },
        registerNotesBasesView: () => true,
    },
};
const transformed = esbuild.transformSync(
    fs.readFileSync('src/main.ts', 'utf8'),
    { loader: 'ts', format: 'cjs' },
);
const compiled = { exports: {} };
new Function('require', 'module', 'exports', transformed.code)(
    (name) => modules[name] ?? require(name),
    compiled,
    compiled.exports,
);
const NoteHierarchy = compiled.exports.default;

function makeApp(workspace) {
    const metadataCache = {
        on: (event, callback) => {
            assert.equal(event, 'resolved');
            metadataCache.resolved = callback;
            return {};
        },
    };
    return { workspace, metadataCache, vault: { on: () => ({}) } };
}

test('normalizes missing, blank, and custom property settings', async () => {
    const app = makeApp({
        onLayoutReady() {},
        getLeavesOfType: () => [{}],
    });
    for (const [saved, parentKey, iconProperty] of [
        [{}, 'up', 'icon'],
        [{ parentKey: ' ', iconProperty: ' ' }, 'up', 'icon'],
        [{ parentKey: ' parent ', iconProperty: ' symbol ' }, 'parent', 'symbol'],
    ]) {
        const plugin = new NoteHierarchy(app);
        plugin.loadData = async () => ({ groupSchemaVersion: 3, ...saved });
        await plugin.onload();
        assert.equal(plugin.settings.parentKey, parentKey);
        assert.equal(plugin.settings.iconProperty, iconProperty);
    }
});

test('restores a saved auto-reveal preference and defaults invalid values to enabled', async () => {
    const app = makeApp({
        onLayoutReady() {},
        getLeavesOfType: () => [{}],
    });
    for (const [saved, expected] of [
        [{}, true],
        [{ autoReveal: false }, false],
        [{ autoReveal: true }, true],
        [{ autoReveal: 'false' }, true],
    ]) {
        const plugin = new NoteHierarchy(app);
        plugin.loadData = async () => ({ groupSchemaVersion: 3, ...saved });
        await plugin.onload();
        assert.equal(plugin.settings.autoReveal, expected);
    }
});

test('starts current queries when the layout is ready and refreshes once after metadata resolves', async () => {
    let ready;
    const app = makeApp({
        onLayoutReady: (callback) => { ready = callback; },
        getLeavesOfType: () => [{}],
    });
    const plugin = new NoteHierarchy(app);
    plugin.loadData = async () => ({
        groupSchemaVersion: 3,
        customGroups: [{ id: 'group', label: 'Group', base: '{}' }],
    });
    await plugin.onload();
    assert.equal(plugin.queries.definitions, undefined);
    plugin.syncQueries();
    assert.equal(plugin.queries.definitions, undefined);
    ready();
    assert.deepEqual(plugin.queries.definitions.map((item) => item.id), ['group:group']);
    app.metadataCache.resolved();
    app.metadataCache.resolved();
    assert.equal(plugin.queries.refreshes, 1);
});

test('metadata resolved before layout does not restart queries, and unloaded plugins do not start', async () => {
    let ready;
    const app = makeApp({
        onLayoutReady: (callback) => { ready = callback; },
        getLeavesOfType: () => [{}],
    });
    const plugin = new NoteHierarchy(app);
    await plugin.onload();
    app.metadataCache.resolved();
    ready();
    assert.deepEqual(plugin.queries.definitions, []);
    assert.equal(plugin.queries.refreshes, undefined);

    const unloaded = new NoteHierarchy(app);
    await unloaded.onload();
    unloaded.cleanup();
    ready();
    assert.equal(unloaded.queries.definitions, undefined);
});

test('adds a tree leaf after layout is ready when none exists', async () => {
    const callbacks = [];
    const states = [];
    const workspace = {
        onLayoutReady: (callback) => callbacks.push(callback),
        getLeavesOfType: (type) => {
            assert.equal(type, 'note-tree');
            return [];
        },
        getLeftLeaf: (split) => {
            assert.equal(split, false);
            return { setViewState: async (state) => states.push(state) };
        },
    };

    await new NoteHierarchy(makeApp(workspace)).onload();
    assert.deepEqual(states, []);
    callbacks[0]();
    await new Promise(setImmediate);

    assert.deepEqual(states, [{ type: 'note-tree', active: true }]);
});

test('does not add a leaf when the tree view already exists', async () => {
    let callback;
    let createdLeaves = 0;
    const workspace = {
        onLayoutReady: (ready) => { callback = ready; },
        getLeavesOfType: (type) => {
            assert.equal(type, 'note-tree');
            return [{}];
        },
        getLeftLeaf: () => {
            createdLeaves++;
            return { setViewState: async () => {} };
        },
    };

    await new NoteHierarchy(makeApp(workspace)).onload();
    callback();
    await new Promise(setImmediate);
    assert.equal(createdLeaves, 0);
});

test('reports failures to create or initialize the startup leaf', async () => {
    const originalError = console.error;
    const errors = [];
    console.error = (...args) => errors.push(args);
    notices.length = 0;
    try {
        for (const getLeftLeaf of [
            () => null,
            () => ({
                setViewState: async () => {
                    throw new Error('view initialization failed');
                },
            }),
        ]) {
            let callback;
            const workspace = {
                onLayoutReady: (ready) => { callback = ready; },
                getLeavesOfType: () => [],
                getLeftLeaf,
            };
            await new NoteHierarchy(makeApp(workspace)).onload();
            callback();
            await new Promise(setImmediate);
        }

        assert.deepEqual(notices, [
            'Could not open hierarchical notes view',
            'Could not open hierarchical notes view',
        ]);
        assert.match(errors[0][1].message, /left sidebar leaf/);
        assert.match(errors[1][1].message, /view initialization failed/);
    } finally {
        console.error = originalError;
    }
});

test('pre-Bases filters are reset and saved as Bases definitions', async () => {
    let saved;
    let ready;
    const workspace = { onLayoutReady: (callback) => { ready = callback; }, getLeavesOfType: () => [{}] };
    const plugin = new NoteHierarchy(makeApp(workspace));
    plugin.loadData = async () => ({
        groupSchemaVersion: 1,
        customGroups: [{ id: 'old', label: 'Old', icon: null, enabled: true, filter: { type: 'group' } }],
        iconRules: [{ id: 'icon', icon: 'star', enabled: true, filter: { type: 'group' } }],
    });
    plugin.saveData = async (data) => { saved = structuredClone(data); };
    await plugin.onload();
    assert.equal(saved.groupSchemaVersion, 3);
    assert.match(saved.customGroups[0].base, /true/);
    assert.match(saved.iconRules[0].base, /true/);
    ready();
    assert.deepEqual(plugin.queries.definitions.map((definition) => definition.id), ['group:old', 'icon:icon']);
});

test('version two placeholders are removed once while other filters are retained', async () => {
    let saved;
    const plugin = new NoteHierarchy(makeApp({ onLayoutReady() {} }));
    plugin.loadData = async () => ({
        groupSchemaVersion: 2,
        customGroups: [{ id: 'group', label: 'Group', base: 'legacy-placeholder:view-filter' }],
        iconRules: [{ id: 'icon', icon: 'star', base: 'legacy-placeholder:icon-filter' }],
    });
    plugin.saveData = async (data) => { saved = structuredClone(data); };
    await plugin.onload();
    assert.equal(saved.groupSchemaVersion, 3);
    assert.equal(saved.customGroups[0].base, 'view-filter');
    assert.equal(saved.iconRules[0].base, 'icon-filter');
});

test('newly saved false filters are not migrated again', async () => {
    let saves = 0;
    const plugin = new NoteHierarchy(makeApp({ onLayoutReady() {} }));
    plugin.loadData = async () => ({
        groupSchemaVersion: 3,
        customGroups: [{ id: 'group', label: 'Group', base: 'legacy-placeholder:false' }],
    });
    plugin.saveData = async () => { saves++; };
    await plugin.onload();
    assert.equal(plugin.settings.customGroups[0].base, 'legacy-placeholder:false');
    assert.equal(saves, 0);
});

test('invalid filters are preserved and reported during migration', async () => {
    let saved;
    const plugin = new NoteHierarchy(makeApp({ onLayoutReady() {} }));
    plugin.loadData = async () => ({
        groupSchemaVersion: 2,
        customGroups: [{ id: 'group', label: 'Group', base: 'invalid' }],
    });
    plugin.saveData = async (data) => { saved = structuredClone(data); };
    const originalError = console.error;
    const errors = [];
    console.error = (...args) => errors.push(args);
    notices.length = 0;
    try {
        await plugin.onload();
        assert.equal(saved.customGroups[0].base, 'invalid');
        assert.match(notices[0], /left unchanged/);
        assert.match(errors[0][2].message, /Invalid filter/);
    } finally {
        console.error = originalError;
    }
});
