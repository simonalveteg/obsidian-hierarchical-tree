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
        return { groupSchemaVersion: 1 };
    }

    registerEvent() {}
    addSettingTab() {}
    registerView() {}
    addCommand() {}
}

const defaults = {
    shortcuts: [],
    pinnedNotes: [],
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
    './core/groupFilters': { normalizeFilterGroup: () => null },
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
    return { workspace, vault: { on: () => ({}) } };
}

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
