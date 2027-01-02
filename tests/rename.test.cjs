const test = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const fs = require('node:fs');

function load(path, modules) {
    const code = esbuild.transformSync(fs.readFileSync(path, 'utf8'), {
        loader: 'ts',
        format: 'cjs',
    }).code;
    const compiled = { exports: {} };
    new Function('require', 'module', 'exports', code)(
        (name) => modules[name] ?? {},
        compiled,
        compiled.exports,
    );
    return compiled.exports;
}

const UiTarget = { Group: 0, Note: 1, Notes: 2 };
const { renameAction } = load('src/actions/rename.ts', {
    './actionTypes': { UiTarget, UiSection: { Edit: 1 } },
});

test('rename is available for individual notes and non-vault groups only', () => {
    const renamed = [];
    const env = { ui: { rename: (selection) => renamed.push(selection) } };
    const note = { kind: UiTarget.Note, note: {} };
    const shortcuts = { kind: UiTarget.Group, groupId: 'shortcuts' };
    const group = { kind: UiTarget.Group, groupId: 'custom' };
    for (const selection of [note, shortcuts, group]) {
        assert.equal(renameAction.applies(selection, env), true);
        renameAction.run(selection, env);
    }
    assert.deepEqual(renamed, [note, shortcuts, group]);
    assert.equal(renameAction.applies({ kind: UiTarget.Group, groupId: 'vault' }, env), false);
    assert.equal(renameAction.applies({ kind: UiTarget.Notes, notes: [note] }, env), false);
    assert.equal(renameAction.applies(note, { ui: {} }), false);
});

test('rename is registered among the available menu actions', () => {
    const never = { applies: () => false };
    const { getAvailableActions } = load('src/actions/selection.ts', {
        './actionTypes': {
            MenuAction: { Rename: 'rename' },
        },
        './rename': { renameAction },
        './createNote': { createNoteAction: never },
        './assignFolder': { assignFolderAction: never },
        './manageIcon': { manageIconAction: never },
        './reparent': { reparentNotesAction: never },
        './sort': { changeSortAction: never },
        './searchGroup': { searchGroupAction: never },
        './shortcuts': { toggleShortcutAction: never },
        './pins': { togglePinAction: never },
        './noteActions': {
            copyPathAction: never,
            deleteNoteAction: never,
            showInSystemExplorerAction: never,
        },
        './exportNotes': { downloadZipAction: never },
    });
    const actions = getAvailableActions(
        { kind: UiTarget.Note, note: {} },
        { ui: { rename() {} } },
    );
    assert.deepEqual(actions.map(({ id }) => id), ['rename']);
});

test('group menu places rename directly after edit without changing note menus', () => {
    let menuItems;
    const calls = [];
    class MenuItem {
        setTitle(title) { this.title = title; return this; }
        setIcon() { return this; }
        onClick(callback) { this.click = callback; return this; }
    }
    class Menu {
        constructor() { this.items = []; menuItems = this.items; }
        addItem(callback) {
            const item = new MenuItem();
            callback(item);
            this.items.push(item);
        }
        addSeparator() { this.items.push({ title: '---' }); }
        showAtMouseEvent() {}
    }
    const create = { id: 'create', definition: { title: 'Create', icon: 'plus', section: 0 } };
    const rename = { id: 'rename', definition: { title: 'Rename', icon: 'pencil', section: 1 } };
    const { showMenu } = load('src/ui/menu.ts', {
        obsidian: { Menu },
        '../actions/selection': {
            UiTarget,
            MenuAction: { Rename: 'rename' },
            getAvailableActions: () => [create, rename],
            performMenuAction: (id, selection) => calls.push([id, selection]),
        },
    });
    const env = { ui: { openGroupSettings: (id) => calls.push(['edit', id]) } };
    showMenu({ kind: 'group', group: { id: 'custom' } }, null, {}, 'custom', env, []);
    assert.deepEqual(menuItems.map((item) => item.title), ['Edit group', 'Rename', '---', 'Create']);
    menuItems[0].click();
    menuItems[1].click();
    assert.deepEqual(calls, [
        ['edit', 'custom'],
        ['rename', { kind: UiTarget.Group, groupId: 'custom' }],
    ]);

    showMenu({ kind: 'file', file: {}, key: 'note' }, null, {}, 'custom', env, []);
    assert.deepEqual(menuItems.map((item) => item.title), ['Create', '---', 'Rename']);
    showMenu({ kind: 'group', group: { id: 'shortcuts' } }, null, {}, 'shortcuts', env, []);
    assert.deepEqual(menuItems.map((item) => item.title), ['Create', '---', 'Rename']);
});

class NoteTreeViewBase {}
const { NoteTreeView } = load('src/ui/view.ts', {
    obsidian: { ItemView: NoteTreeViewBase, debounce: (fn) => fn, Notice: class {} },
});

function makeView() {
    const custom = { id: 'custom', label: 'Custom' };
    const shortcuts = {};
    const files = new Map();
    const moves = [];
    const view = Object.create(NoteTreeView.prototype);
    view.app = {
        vault: { getAbstractFileByPath: (path) => files.get(path) ?? null },
        fileManager: { renameFile: async (file, path) => moves.push([file, path]) },
        workspace: { getLeavesOfType: () => [] },
    };
    view.settings = { builtinGroups: { shortcuts }, customGroups: [custom] };
    view.groups = {
        shortcuts: { id: 'shortcuts', label: 'Shortcuts' },
        vault: { id: 'vault', label: 'Vault' },
        custom: [{ id: 'custom', label: 'Custom' }],
    };
    view.saveSettings = async () => { view.saved = structuredClone(view.settings); };
    view.refreshFromSettings = () => { view.refreshes = (view.refreshes ?? 0) + 1; };
    return { view, files, moves, shortcuts, custom };
}

test('renaming files preserves their folder and Markdown extension and rejects collisions', async () => {
    const { view, files, moves } = makeView();
    const file = { path: 'Folder/Old.md', name: 'Old.md', basename: 'Old', extension: 'md' };
    const node = { kind: 'file', file };
    await view.renameNode(node, 'New');
    assert.deepEqual(moves, [[file, 'Folder/New.md']]);
    files.set('Folder/Taken.md', {});
    await assert.rejects(view.renameNode(node, 'Taken'), /already exists/);
    await assert.rejects(view.renameNode(node, '../Moved'), /valid file name/);
    await assert.rejects(view.renameNode(node, ''), /Enter a name/);
    assert.equal(moves.length, 1);

    const image = { path: 'image.png', name: 'image.png', basename: 'image', extension: 'png' };
    await view.renameNode({ kind: 'file', file: image }, 'new.png');
    assert.deepEqual(moves[1], [image, 'new.png']);
});

test('renaming custom and shortcuts groups persists labels and rolls back failed saves', async () => {
    const { view, shortcuts, custom } = makeView();
    await view.renameNode({ kind: 'group', group: { id: 'custom' } }, 'Projects');
    assert.equal(custom.label, 'Projects');
    assert.equal(view.saved.customGroups[0].label, 'Projects');
    assert.equal(view.refreshes, 1);

    const node = { kind: 'group', group: { id: 'shortcuts' } };
    await view.renameNode(node, 'Favorites');
    assert.equal(shortcuts.label, 'Favorites');
    assert.equal(view.saved.builtinGroups.shortcuts.label, 'Favorites');
    assert.equal(view.refreshes, 2);

    view.saveSettings = async () => { throw new Error('Save failed'); };
    await assert.rejects(view.renameNode(node, 'Failed'), /Save failed/);
    assert.equal(shortcuts.label, 'Favorites');
    assert.equal(view.refreshes, 2);
});
