const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const esbuild = require('esbuild');

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://localhost',
});
global.window = dom.window;
global.document = dom.window.document;
global.navigator = dom.window.navigator;
global.HTMLElement = dom.window.HTMLElement;
global.HTMLInputElement = dom.window.HTMLInputElement;
global.Node = dom.window.Node;
global.MutationObserver = dom.window.MutationObserver;
Object.defineProperties(dom.window.HTMLElement.prototype, {
    clientHeight: { configurable: true, get: () => 400 },
    clientWidth: { configurable: true, get: () => 320 },
    scrollHeight: {
        configurable: true,
        get() {
            return Array.from(this.children).reduce(
                (height, child) =>
                    height + (Number.parseFloat(child.style.height) || 0),
                0,
            );
        },
    },
});
dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
    let top = 0;
    let height = 400;
    if (this.classList.contains('note-tree')) {
        const viewport = this.parentElement;
        for (const sibling of viewport.children) {
            if (sibling === this) break;
            top += Number.parseFloat(sibling.style.height) || 0;
            top += 8;
        }
        top -= viewport.scrollTop;
        height = Number.parseFloat(this.style.height) || 0;
    }
    return {
        x: 0,
        y: top,
        top,
        left: 0,
        right: 320,
        bottom: top + height,
        width: 320,
        height,
        toJSON() {},
    };
};
global.IS_REACT_ACT_ENVIRONMENT = true;
dom.window.requestAnimationFrame = (callback) =>
    dom.window.setTimeout(() => callback(Date.now()), 0);
dom.window.cancelAnimationFrame = (id) => dom.window.clearTimeout(id);
dom.window.HTMLElement.prototype.scrollTo = function (options, left) {
    const top = typeof options === 'object' ? options.top : left;
    if (typeof top === 'number') this.scrollTop = top;
    this.dispatchEvent(new dom.window.Event('scroll'));
};

const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const bundled = esbuild.buildSync({
    stdin: {
        contents:
            "export { default as Tree } from './src/ui/Tree'; export { TreeStore } from './src/ui/store'; export { observeStickyHeaders } from './src/ui/stickyHeaders';",
        resolveDir: process.cwd(),
        loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: [
        'react',
        'react/jsx-runtime',
        '@headless-tree/core',
        '@headless-tree/react',
    ],
    alias: {
        obsidian: require('node:path').join(
            process.cwd(),
            'tests/obsidian.cjs',
        ),
    },
});
const compiled = { exports: {} };
new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(
    require,
    compiled,
    compiled.exports,
);
const { Tree, TreeStore, observeStickyHeaders } = compiled.exports;

function file(name, children = []) {
    return {
        kind: 'file',
        key: `group:test/${name}`,
        file: { path: `${name}.md`, basename: name },
        children,
        icon: null,
    };
}

test('dragging a duplicated note anchors shift selection at its destination', async () => {
    const note = { path: 'Note.md', basename: 'Note' };
    const makeNote = (key) => ({
        kind: 'file',
        key,
        file: note,
        children: [],
        icon: null,
    });
    const old = makeNote('group:test/Old.md/Note.md');
    const duplicate = makeNote('group:test/First.md/Note.md');
    const moved = makeNote('group:test/Target.md/Note.md');
    const sibling = file('Sibling');
    sibling.key = 'group:test/Target.md/Sibling.md';
    const first = {
        ...file('First'),
        key: 'group:test/First.md',
        children: [duplicate],
    };
    const oldParent = {
        ...file('Old'),
        key: 'group:test/Old.md',
        children: [old],
    };
    const target = {
        ...file('Target'),
        key: 'group:test/Target.md',
        children: [sibling],
    };
    const group = {
        kind: 'group',
        key: 'group:test',
        group: { id: 'test', label: 'Test' },
        children: [first, oldParent, target],
        icon: null,
    };
    const store = new TreeStore();
    store.roots = [group];
    for (const key of [group.key, first.key, oldParent.key, target.key])
        store.expanded.add(key);
    const actions = {
        onOpen: (opened) => store.reveal(opened.path),
        onContextMenu: () => {},
        prepareDrag: (notes) => notes,
        canDrop: () => true,
        tryDrop: async () => true,
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () =>
        root.render(
            React.createElement(Tree, { store, groupId: 'test', actions }),
        ),
    );
    const row = (key) => container.querySelector(`[data-key="${key}"]`);
    const drag = (element, type) => {
        const event = new window.MouseEvent(type, {
            bubbles: true,
            cancelable: true,
        });
        Object.defineProperty(event, 'dataTransfer', {
            value: { setData() {}, effectAllowed: '' },
        });
        element.dispatchEvent(event);
    };
    await act(async () =>
        row(old.key).dispatchEvent(
            new window.MouseEvent('click', { bubbles: true }),
        ),
    );
    await act(async () =>
        drag(row(old.key).querySelector('.note-tree-row'), 'dragstart'),
    );
    await act(async () => drag(row(target.key), 'drop'));
    await act(async () => {
        store.roots = [
            {
                ...group,
                children: [
                    first,
                    { ...oldParent, children: [] },
                    { ...target, children: [moved, sibling] },
                ],
            },
        ];
        store.reveal(note.path);
    });
    assert.equal(store.selectedKey, moved.key);
    assert.equal(row(moved.key).getAttribute('aria-selected'), 'true');
    assert.equal(row(duplicate.key).getAttribute('aria-selected'), 'true');
    assert.ok(row(moved.key).querySelector('.is-reveal-target'));
    assert.equal(row(duplicate.key).querySelector('.is-reveal-target'), null);
    await act(async () =>
        row(sibling.key).dispatchEvent(
            new window.MouseEvent('click', { bubbles: true, shiftKey: true }),
        ),
    );
    assert.deepEqual(
        store.selectedNotes.map((entry) => entry.key),
        [moved.key, sibling.key],
    );
    await act(async () => root.unmount());
    container.remove();
});

test('highlights every occurrence of the active note across groups', async () => {
    const note = { path: 'Note.md', basename: 'Note' };
    const occurrence = (key) => ({
        kind: 'file',
        key,
        file: note,
        children: [],
        icon: null,
    });
    const first = occurrence('group:test/first/Note.md');
    const second = occurrence('group:test/second/Note.md');
    const otherGroupNote = occurrence('group:other/Note.md');
    const other = file('Other');
    const otherOccurrence = {
        ...other,
        key: 'group:other/Other.md',
    };
    const groups = [
        {
            kind: 'group',
            key: 'group:test',
            group: { id: 'test', label: 'Test' },
            children: [first, second, other],
            icon: null,
        },
        {
            kind: 'group',
            key: 'group:other',
            group: { id: 'other', label: 'Other' },
            children: [otherGroupNote, otherOccurrence],
            icon: null,
        },
    ];
    const store = new TreeStore();
    store.roots = groups;
    for (const group of groups) store.expanded.add(group.key);
    const opened = [];
    const actions = {
        onOpen: (file) => opened.push(file.path),
        onContextMenu: () => {},
        prepareDrag: (notes) => notes,
        canDrop: () => true,
        tryDrop: async () => true,
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () =>
        root.render(
            groups.map(({ group }) =>
                React.createElement(Tree, {
                    key: group.id,
                    store,
                    groupId: group.id,
                    actions,
                }),
            ),
        ),
    );
    const row = (key) => container.querySelector(`[data-key="${key}"]`);
    const assertHighlights = (selected) => {
        for (const node of [first, second, otherGroupNote]) {
            assert.equal(row(node.key).getAttribute('aria-selected'), String(selected));
            assert.equal(
                row(node.key).querySelector('.note-tree-row').classList.contains('is-selected'),
                selected,
            );
        }
    };
    await act(async () =>
        row(second.key).dispatchEvent(
            new window.MouseEvent('click', { bubbles: true }),
        ),
    );
    assertHighlights(true);
    assert.equal(store.selectedKey, second.key);
    assert.equal(row(other.key).getAttribute('aria-selected'), 'false');
    await act(async () =>
        row(other.key).dispatchEvent(
            new window.MouseEvent('click', { bubbles: true, shiftKey: true }),
        ),
    );
    assert.deepEqual(opened, [note.path]);
    assertHighlights(true);
    assert.equal(row(other.key).getAttribute('aria-selected'), 'true');
    assert.equal(row(otherOccurrence.key).getAttribute('aria-selected'), 'false');
    assert.equal(store.selectedPath, note.path);
    assert.equal(store.selectedKey, second.key);
    assert.equal(store.focusedKey, other.key);
    assert.deepEqual(
        store.selectedNotes.map(({ key }) => key),
        [second.key, other.key],
    );
    await act(async () =>
        row(otherOccurrence.key).dispatchEvent(
            new window.MouseEvent('click', { bubbles: true, shiftKey: true }),
        ),
    );
    assertHighlights(true);
    assert.equal(store.selectedPath, note.path);
    assert.equal(store.selectedKey, second.key);
    assert.equal(store.focusedKey, otherOccurrence.key);
    assert.deepEqual(
        store.selectedNotes.map(({ key }) => key),
        [otherOccurrence.key],
    );
    await act(async () => store.reveal(note.path));
    assertHighlights(true);
    assert.equal(store.selectedKey, second.key);
    await act(async () => store.reveal(other.file.path));
    assertHighlights(false);
    assert.equal(row(other.key).getAttribute('aria-selected'), 'true');
    await act(async () => root.unmount());
    container.remove();
});

test('reveal preserves a selected duplicate and clears pending moves on navigation', () => {
    const note = { path: 'Note.md', basename: 'Note' };
    const first = {
        kind: 'file',
        key: 'group:test/first/Note.md',
        file: note,
        children: [],
        icon: null,
    };
    const second = { ...first, key: 'group:test/second/Note.md' };
    const other = file('Other');
    const group = {
        kind: 'group',
        key: 'group:test',
        group: { id: 'test', label: 'Test' },
        children: [first, second, other],
        icon: null,
    };
    const store = new TreeStore();
    store.roots = [group];
    store.selectNote(second.key, { file: note, parent: null, groupId: 'test' });
    store.focusedKey = first.key;
    store.reveal(note.path);
    assert.equal(store.selectedKey, second.key);
    store.selectMovedNote('group:test/missing/Note.md', {
        file: note,
        parent: null,
        groupId: 'test',
    });
    store.reveal(note.path);
    assert.equal(store.selectedKey, 'group:test/missing/Note.md');
    store.reveal(other.file.path);
    assert.equal(store.selectedKey, other.key);
    store.reveal(note.path);
    assert.notEqual(store.selectedKey, 'group:test/missing/Note.md');
});

test('reveal expands every occurrence while keeping the chosen occurrence', () => {
    const note = { path: 'Note.md', basename: 'Note' };
    const parent = (groupId, name) => {
        const key = `group:${groupId}/${name}.md`;
        return {
            ...file(name),
            key,
            children: [{
                kind: 'file',
                key: `${key}/${note.path}`,
                file: note,
                children: [],
                icon: null,
            }],
        };
    };
    const first = parent('test', 'First');
    const chosen = parent('test', 'Chosen');
    const other = parent('other', 'Other');
    const group = (id, children) => ({
        kind: 'group',
        key: `group:${id}`,
        group: { id, label: id },
        children,
        icon: null,
    });
    const store = new TreeStore();
    store.roots = [group('test', [first, chosen]), group('other', [other])];
    store.expanded.add(other.key);
    store.selectNote(chosen.children[0].key, {
        file: note,
        parent: chosen.file,
        groupId: 'test',
    });
    store.reveal(note.path);
    assert.equal(store.selectedKey, chosen.children[0].key);
    assert.ok(store.expanded.has('group:test'));
    assert.ok(store.expanded.has(chosen.key));
    assert.ok(store.expanded.has(first.key));
    assert.ok(store.expanded.has('group:other'));
    assert.ok(store.expanded.has(other.key));
});

test('menu reparenting chooses the closest destination occurrence in the source group', () => {
    const note = { path: 'Note.md', basename: 'Note' };
    const parent = { path: 'Parent.md', basename: 'Parent' };
    const occurrence = (key, file, children = []) => ({
        kind: 'file',
        key,
        file,
        children,
        icon: null,
    });
    const firstParent = occurrence('group:test/first/Parent.md', parent);
    const secondParent = occurrence('group:test/second/Parent.md', parent);
    const old = occurrence('group:test/second/Old.md/Note.md', note);
    const first = occurrence(
        'group:test/first',
        { path: 'first', basename: 'first' },
        [firstParent],
    );
    const second = occurrence(
        'group:test/second',
        { path: 'second', basename: 'second' },
        [old, secondParent],
    );
    const store = new TreeStore();
    store.roots = [
        {
            kind: 'group',
            key: 'group:test',
            group: { id: 'test', label: 'Test' },
            children: [first, second],
            icon: null,
        },
    ];
    store.selectNote(old.key, { file: note, parent: null, groupId: 'test' });
    store.selectReparentedNote(note, parent, 'test', old.key);
    const expected = `${secondParent.key}/${note.path}`;
    assert.equal(store.selectedKey, expected);
    assert.ok(store.expanded.has(secondParent.key));
    const moved = occurrence(expected, note);
    store.roots = [
        {
            ...store.roots[0],
            children: [
                first,
                {
                    ...second,
                    children: [{ ...secondParent, children: [moved] }],
                },
            ],
        },
    ];
    store.reveal(note.path);
    assert.equal(store.selectedKey, expected);
    assert.equal(store.focusedKey, expected);
});

test('a failed reparent leaves the selected occurrence unchanged', async () => {
    const source = file('Source');
    const target = file('Target');
    const group = {
        kind: 'group',
        key: 'group:test',
        group: { id: 'test', label: 'Test' },
        children: [source, target],
        icon: null,
    };
    const store = new TreeStore();
    store.roots = [group];
    store.expanded.add(group.key);
    const actions = {
        onOpen: () => {},
        onContextMenu: () => {},
        prepareDrag: (notes) => notes,
        canDrop: () => true,
        tryDrop: async () => false,
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () =>
        root.render(
            React.createElement(Tree, { store, groupId: 'test', actions }),
        ),
    );
    const row = (key) => container.querySelector(`[data-key="${key}"]`);
    await act(async () =>
        row(source.key).dispatchEvent(
            new window.MouseEvent('click', { bubbles: true }),
        ),
    );
    const event = (type) => {
        const result = new window.MouseEvent(type, {
            bubbles: true,
            cancelable: true,
        });
        Object.defineProperty(result, 'dataTransfer', {
            value: { setData() {}, effectAllowed: '' },
        });
        return result;
    };
    await act(async () =>
        row(source.key)
            .querySelector('.note-tree-row')
            .dispatchEvent(event('dragstart')),
    );
    await act(async () => row(target.key).dispatchEvent(event('drop')));
    assert.equal(store.selectedKey, source.key);
    await act(async () => root.unmount());
    container.remove();
});

test('renders, expands, selects and searches the hierarchy', async () => {
    const first = file('First');
    first.pinned = true;
    const second = file('Second');
    const group = {
        kind: 'group',
        key: 'group:test',
        group: { id: 'test', label: 'Test' },
        children: [first, second],
        icon: null,
    };
    const store = new TreeStore();
    store.roots = [group];
    const opened = [];
    const actions = {
        onOpen: (note, newTab) => opened.push([note.path, newTab]),
        onContextMenu: () => {},
        prepareDrag: (notes) => notes,
        canDrop: () => true,
        tryDrop: async () => true,
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () =>
        root.render(
            React.createElement(Tree, { store, groupId: 'test', actions }),
        ),
    );
    const row = (key) => container.querySelector(`[data-key="${key}"]`);
    assert.ok(row(group.key));
    assert.equal(row(first.key), null);
    await act(async () =>
        row(group.key).dispatchEvent(
            new window.MouseEvent('click', { bubbles: true }),
        ),
    );
    assert.ok(row(first.key));
    assert.ok(row(second.key));
    assert.ok(row(first.key).querySelector('[aria-label="Pinned"]'));
    assert.equal(row(second.key).querySelector('[aria-label="Pinned"]'), null);
    await act(async () =>
        row(first.key).dispatchEvent(
            new window.MouseEvent('click', { bubbles: true, ctrlKey: true }),
        ),
    );
    assert.deepEqual(opened, [['First.md', true]]);
    await act(async () =>
        row(second.key).dispatchEvent(
            new window.MouseEvent('click', { bubbles: true, shiftKey: true }),
        ),
    );
    assert.deepEqual(
        store.selectedNotes.map(({ note }) => note.file.path),
        ['First.md', 'Second.md'],
    );
    await act(async () => {
        store.searchResults = new Map([
            ['test', [{ node: second, parent: first.file }]],
        ]);
    });
    assert.equal(row(first.key), null);
    assert.ok(row(second.key));
    await act(async () =>
        row(second.key).dispatchEvent(
            new window.MouseEvent('click', { bubbles: true }),
        ),
    );
    assert.equal(store.selectedNotes[0].note.parent, first.file);
    await act(async () => {
        store.searchResults = null;
    });
    assert.ok(row(first.key));
    await act(async () => root.unmount());
    container.remove();
});

test('handles keyboard activation, changing roots and modifier drops', async () => {
    const first = file('First');
    const second = file('Second');
    const group = {
        kind: 'group',
        key: 'group:test',
        group: { id: 'test', label: 'Test' },
        children: [first, second],
        icon: null,
    };
    const store = new TreeStore();
    store.roots = [group];
    const opened = [];
    const drops = [];
    const actions = {
        onOpen: (note) => opened.push(note.path),
        onContextMenu: () => {},
        prepareDrag: (notes) => notes,
        canDrop: () => true,
        tryDrop: async (notes, target, add) => {
            drops.push([notes[0].file.path, target.path, add]);
            return true;
        },
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () =>
        root.render(
            React.createElement(Tree, { store, groupId: 'test', actions }),
        ),
    );
    const row = (key) => container.querySelector(`[data-key="${key}"]`);
    await act(async () =>
        row(group.key).dispatchEvent(
            new window.KeyboardEvent('keydown', {
                key: 'Enter',
                bubbles: true,
            }),
        ),
    );
    assert.ok(row(first.key));
    await act(async () =>
        row(first.key).dispatchEvent(
            new window.KeyboardEvent('keydown', { key: ' ', bubbles: true }),
        ),
    );
    assert.deepEqual(opened, ['First.md']);
    const dataTransfer = { effectAllowed: '', dropEffect: '', setData() {} };
    const drag = (target, type, extra = {}) => {
        const event = new window.MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            ...extra,
        });
        Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
        target.dispatchEvent(event);
    };
    await act(async () =>
        drag(row(first.key).querySelector('.note-tree-row'), 'dragstart'),
    );
    await act(async () => drag(row(second.key), 'dragover', { ctrlKey: true }));
    assert.ok(row(second.key).querySelector('.note-tree-drop-target-add'));
    await act(async () => drag(row(second.key), 'drop', { ctrlKey: true }));
    assert.deepEqual(drops, [['First.md', 'Second.md', true]]);
    const replacement = file('Replacement');
    await act(async () => {
        store.roots = [{ ...group, children: [replacement] }];
    });
    assert.equal(row(first.key), null);
    assert.ok(row(replacement.key));
    await act(async () => root.unmount());
    container.remove();
});

test('coordinates distinct occurrences and drops across groups', async () => {
    const first = file('First');
    const second = { ...file('First'), key: 'group:other/First' };
    const target = { ...file('Target'), key: 'group:other/Target' };
    const group = {
        kind: 'group',
        key: 'group:test',
        group: { id: 'test', label: 'Test' },
        children: [first],
        icon: null,
    };
    const other = {
        kind: 'group',
        key: 'group:other',
        group: { id: 'other', label: 'Other' },
        children: [second, target],
        icon: null,
    };
    const store = new TreeStore();
    store.roots = [group, other];
    const drops = [];
    const actions = {
        onOpen: () => {},
        onContextMenu: () => {},
        prepareDrag: (notes) => notes,
        canDrop: () => true,
        tryDrop: async (notes, destination, add) => {
            drops.push([notes[0].groupId, destination.path, add]);
            return true;
        },
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () =>
        root.render(
            React.createElement(
                React.Fragment,
                null,
                React.createElement(Tree, { store, groupId: 'test', actions }),
                React.createElement(Tree, { store, groupId: 'other', actions }),
            ),
        ),
    );
    const row = (key) => container.querySelector(`[data-key="${key}"]`);
    await act(async () => {
        store.expanded.add(group.key);
        store.expanded.add(other.key);
    });
    assert.ok(row(first.key));
    assert.ok(row(second.key));
    await act(async () =>
        row(group.key).dispatchEvent(
            new window.MouseEvent('click', { bubbles: true }),
        ),
    );
    await act(async () =>
        row(group.key).dispatchEvent(
            new window.MouseEvent('click', { bubbles: true }),
        ),
    );
    assert.ok(store.expanded.has(other.key));
    await act(async () =>
        row(group.key).dispatchEvent(
            new window.KeyboardEvent('keydown', {
                key: 'ArrowDown',
                code: 'ArrowDown',
                bubbles: true,
            }),
        ),
    );
    assert.equal(store.focusedKey, first.key);
    document.dispatchEvent(
        new window.KeyboardEvent('keyup', {
            key: 'ArrowDown',
            code: 'ArrowDown',
            bubbles: true,
        }),
    );
    const dataTransfer = { effectAllowed: '', dropEffect: '', setData() {} };
    const drag = (element, type) => {
        const event = new window.MouseEvent(type, {
            bubbles: true,
            cancelable: true,
        });
        Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
        element.dispatchEvent(event);
    };
    await act(async () =>
        drag(row(first.key).querySelector('.note-tree-row'), 'dragstart'),
    );
    await act(async () => drag(row(target.key), 'drop'));
    assert.deepEqual(drops, [['test', 'Target.md', false]]);
    await act(async () => root.unmount());
    container.remove();
});

test('reveal centers only the chosen occurrence, including repeated reveals', async () => {
    const note = { path: 'Note.md', basename: 'Note' };
    const makeGroup = (id) => {
        const children = Array.from({ length: 50 }, (_, index) => {
            const child = file(`${id}-${index}`);
            child.key = `group:${id}/${child.file.path}`;
            return child;
        });
        children[25] = {
            ...children[25],
            key: `group:${id}/Note.md`,
            file: note,
        };
        return {
            kind: 'group',
            key: `group:${id}`,
            group: { id, label: id },
            children,
            icon: null,
        };
    };
    const groups = [makeGroup('first'), makeGroup('second')];
    const chosen = groups[1].children[25];
    const store = new TreeStore();
    store.roots = groups;
    for (const group of groups) store.expanded.add(group.key);
    const actions = {
        onOpen: () => {},
        onContextMenu: () => {},
        prepareDrag: (notes) => notes,
        canDrop: () => true,
        tryDrop: async () => true,
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () =>
        root.render(
            groups.map(({ group }) =>
                React.createElement(Tree, {
                    key: group.id,
                    store,
                    groupId: group.id,
                    actions,
                }),
            ),
        ),
    );
    await act(async () =>
        store.selectNote(chosen.key, {
            file: note,
            parent: null,
            groupId: 'second',
        }),
    );
    const expectedScroll = 51 * 28 + 8 + 26 * 28 + 14 - 200;
    assert.equal(container.scrollTop, expectedScroll);
    await act(async () => container.scrollTo({ top: 0 }));
    await act(async () => store.reveal(note.path));
    assert.equal(store.selectedKey, chosen.key);
    assert.equal(container.scrollTop, expectedScroll);
    await act(async () => {
        store.expanded.clear();
        container.scrollTo({ top: 0 });
    });
    const scrollCalls = [];
    container.scrollTo = function (options, left) {
        scrollCalls.push(typeof options === 'object' ? options.top : left);
        window.HTMLElement.prototype.scrollTo.call(this, options, left);
    };
    await act(async () => store.reveal(note.path));
    await act(
        async () => new Promise((resolve) => window.setTimeout(resolve, 50)),
    );
    assert.equal(store.selectedKey, chosen.key);
    assert.ok(store.expanded.has(groups[0].key));
    assert.equal(container.scrollTop, expectedScroll);
    assert.ok(scrollCalls.every((offset) => offset === expectedScroll), JSON.stringify(scrollCalls));
    const centeredScroll = container.scrollTop;
    await act(async () => store.reveal(note.path));
    assert.ok(store.expanded.has(groups[0].key));
    assert.equal(container.scrollTop, centeredScroll);
    await act(async () =>
        store.selectNote(groups[0].children[25].key, {
            file: note,
            parent: null,
            groupId: 'first',
        }),
    );
    assert.equal(container.scrollTop, 26 * 28 + 14 - 200);
    await act(
        async () => new Promise((resolve) => window.setTimeout(resolve, 50)),
    );
    assert.equal(container.scrollTop, 26 * 28 + 14 - 200);
    act(() => {
        store.selectNote(chosen.key, {
            file: note,
            parent: null,
            groupId: 'second',
        });
    });
    act(() => {
        store.selectNote(groups[0].children[25].key, {
            file: note,
            parent: null,
            groupId: 'first',
        });
    });
    await act(
        async () => new Promise((resolve) => window.setTimeout(resolve, 50)),
    );
    assert.equal(container.scrollTop, 26 * 28 + 14 - 200);
    await act(async () => root.unmount());
    container.remove();
});

test('virtualizes expanded rows and search results while revealing offscreen notes', async () => {
    const parent = file('Parent');
    const children = Array.from({ length: 200 }, (_, index) => {
        const child = file(`Child-${index}`);
        child.key = `${parent.key}/${child.file.path}`;
        return child;
    });
    parent.children = children;
    const group = {
        kind: 'group',
        key: 'group:test',
        group: { id: 'test', label: 'Test' },
        children: [parent],
        icon: null,
    };
    const store = new TreeStore();
    store.roots = [group];
    store.expanded.add(group.key);
    store.expanded.add(parent.key);
    const actions = {
        onOpen: () => {},
        onContextMenu: () => {},
        prepareDrag: (notes) => notes,
        canDrop: () => true,
        tryDrop: async () => true,
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () =>
        root.render(
            React.createElement(Tree, { store, groupId: 'test', actions }),
        ),
    );
    const row = (key) => container.querySelector(`[data-key="${key}"]`);
    assert.ok(row(group.key));
    assert.ok(row(parent.key));
    assert.equal(row(group.key).style.transform, '');
    assert.equal(row(parent.key).style.top, '28px');
    assert.equal(row(children.at(-1).key), null);
    assert.ok(container.querySelectorAll('.note-tree-item').length < 40);
    assert.equal(Number.parseFloat(row(parent.key).style.height), 201 * 28);

    const groupItem = row(group.key);
    const groupRow = groupItem.querySelector('.note-tree-row');
    const parentItem = row(parent.key);
    const parentRow = parentItem.querySelector('.note-tree-row');
    let groupDisplaced = false;
    let parentDisplaced = false;
    groupItem.getBoundingClientRect = () => ({ top: -10 });
    groupRow.getBoundingClientRect = () => ({
        top: groupDisplaced ? 0 : -10,
        bottom: groupDisplaced ? 28 : 18,
    });
    parentItem.getBoundingClientRect = () => ({ top: 0 });
    parentRow.getBoundingClientRect = () => ({
        top: parentDisplaced ? 28 : 0,
        bottom: parentDisplaced ? 56 : 28,
    });
    const stopObserving = observeStickyHeaders(container);
    const updateSticky = async () => {
        await act(async () => {
            container.dispatchEvent(new window.Event('scroll'));
            await new Promise((resolve) => window.setTimeout(resolve, 20));
        });
    };
    await updateSticky();
    assert.equal(groupRow.classList.contains('is-sticky'), false);
    groupDisplaced = true;
    await updateSticky();
    assert.equal(groupRow.classList.contains('is-sticky'), true);
    parentDisplaced = true;
    await updateSticky();
    assert.equal(groupRow.classList.contains('is-sticky'), false);
    assert.equal(parentRow.classList.contains('is-sticky'), true);
    parentDisplaced = false;
    await updateSticky();
    assert.equal(groupRow.classList.contains('is-sticky'), true);
    assert.equal(parentRow.classList.contains('is-sticky'), false);
    groupDisplaced = false;
    await updateSticky();
    assert.equal(groupRow.classList.contains('is-sticky'), false);
    stopObserving();
    delete groupItem.getBoundingClientRect;
    delete groupRow.getBoundingClientRect;
    delete parentItem.getBoundingClientRect;
    delete parentRow.getBoundingClientRect;

    await act(async () =>
        store.selectNote(children.at(-1).key, {
            file: children.at(-1).file,
            parent: parent.file,
            groupId: 'test',
        }),
    );
    await act(
        async () => new Promise((resolve) => window.setTimeout(resolve, 20)),
    );
    assert.ok(container.scrollTop > 0);
    assert.ok(row(children.at(-1).key));
    assert.ok(row(group.key));
    assert.ok(row(parent.key));
    assert.ok(container.querySelectorAll('.note-tree-item').length < 40);

    await act(async () => {
        store.searchResults = new Map([
            ['test', children.map((node) => ({ node, parent: parent.file }))],
        ]);
    });
    assert.equal(row(parent.key), null);
    assert.ok(row(children.at(-1).key));
    assert.ok(container.querySelectorAll('.note-tree-item').length < 40);
    await act(async () => root.unmount());
    container.remove();
});

const coreBundle = esbuild.buildSync({
    stdin: {
        contents: `
            export { createGroups } from './src/core/groups';
            export { buildRoots } from './src/core/tree';
            export { DEFAULT_SETTINGS } from './src/settings';
            export { matchesGroupFilter, normalizeFilterGroup } from './src/core/groupFilters';
            export { togglePinAction } from './src/actions/pins';
            export { UiTarget } from './src/actions/actionTypes';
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
const compiledCore = { exports: {} };
new Function('require', 'module', 'exports', coreBundle.outputFiles[0].text)(
    (id) => id === 'obsidian' ? { getAllTags: (cache) => cache.tags ?? [] } : require(id),
    compiledCore,
    compiledCore.exports,
);
const { createGroups, buildRoots, DEFAULT_SETTINGS, matchesGroupFilter, normalizeFilterGroup, togglePinAction, UiTarget } = compiledCore.exports;

const makeGroupFile = (name, folder = '') => ({
    path: `${folder ? `${folder}/` : ''}${name}.md`,
    basename: name,
    parent: { path: folder },
    stat: { ctime: 0, mtime: 0 },
});

test('pinned notes sort first under every parent and at group roots', () => {
    const parentA = makeGroupFile('Parent A');
    const parentB = makeGroupFile('Parent B');
    const alpha = makeGroupFile('Alpha');
    const beta = makeGroupFile('Beta');
    const zeta = makeGroupFile('Zeta');
    const files = [parentA, parentB, alpha, beta, zeta];
    const parents = new Map([
        [alpha.path, [parentA, parentB]],
        [beta.path, [parentA, parentB]],
        [zeta.path, [parentA, parentB]],
    ]);
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.defaultSort = 'name-asc';
    settings.shortcuts = [parentA.path, parentB.path];
    settings.customGroups = [{
        id: 'all', label: 'All', icon: null, enabled: true,
        sort: 'name-desc',
    }];
    const app = {
        vault: { getName: () => 'Vault' },
        metadataCache: { getFileCache: () => ({}) },
    };
    const groups = createGroups(app, settings);
    const build = () => buildRoots(app, files, parents, new Map(), groups);
    const names = (nodes) => nodes.map((node) => node.file.basename);

    settings.pinnedNotes = [parentB.path, beta.path, zeta.path];
    for (const root of build()) {
        assert.deepEqual(names(root.children), ['Parent B', 'Parent A']);
        for (const parent of root.children) {
            assert.deepEqual(
                names(parent.children),
                root.group.id === 'all' ? ['Zeta', 'Beta', 'Alpha'] : ['Beta', 'Zeta', 'Alpha'],
            );
            assert.deepEqual(parent.children.map((child) => child.pinned), [true, true, false]);
        }
        assert.equal(root.children[0].pinned, true);
    }

    settings.pinnedNotes = [];
    const vault = build().find((root) => root.group.id === 'vault');
    assert.deepEqual(names(vault.children), ['Parent A', 'Parent B']);
    assert.deepEqual(names(vault.children[0].children), ['Alpha', 'Beta', 'Zeta']);
});

test('pin action supports single and mixed selections independently of shortcuts', async () => {
    const a = makeGroupFile('A');
    const b = makeGroupFile('B');
    const pins = new Set([a.path]);
    const calls = [];
    const env = {
        ui: {
            pins: {
                has: (file) => pins.has(file.path),
                set: async (files, add) => {
                    calls.push([files.map((file) => file.path), add]);
                    for (const file of files) {
                        if (add) pins.add(file.path);
                        else pins.delete(file.path);
                    }
                },
            },
        },
    };
    const selection = { kind: UiTarget.Notes, notes: [{ file: a }, { file: b }] };
    assert.equal(togglePinAction.applies(selection, env), true);
    assert.equal(togglePinAction.title(selection, env), 'Pin note');
    await togglePinAction.run(selection, env);
    assert.equal(togglePinAction.title(selection, env), 'Unpin note');
    await togglePinAction.run(selection, env);
    assert.deepEqual(calls, [[[a.path, b.path], true], [[a.path, b.path], false]]);
    assert.equal(togglePinAction.applies({ kind: UiTarget.Group }, env), false);
    assert.equal(togglePinAction.title({ kind: UiTarget.Note, note: { file: a } }, env), 'Pin note');
});

test('orphan conditions filter only orphaned notes after separating the vault tree', () => {
    const keep = makeGroupFile('Keep', 'Work');
    const hidden = makeGroupFile('Hidden', 'Personal');
    const parent = makeGroupFile('Parent', 'Work');
    const child = makeGroupFile('Child', 'Work');
    const files = [keep, hidden, parent, child];
    const parents = new Map([[child.path, [parent]]]);
    const app = {
        vault: { getName: () => 'Vault' },
        metadataCache: { getFileCache: () => ({}) },
    };
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.customGroups = [settings.customGroups[0]];
    const roots = () => buildRoots(app, files, parents, new Map(), createGroups(app, settings));
    const names = (nodes) => nodes.map((node) => node.file.basename);

    let result = roots();
    assert.deepEqual(names(result.find((node) => node.group.id === 'orphans').children).sort(), ['Hidden', 'Keep']);
    assert.deepEqual(names(result.find((node) => node.group.id === 'vault').children), ['Parent']);

    settings.customGroups[0].filter = {
        type: 'group',
        operator: 'and',
        conditions: [{ type: 'orphan' }, { type: 'folder', path: 'Work' }],
    };
    result = roots();
    assert.deepEqual(names(result.find((node) => node.group.id === 'orphans').children), ['Keep']);
    assert.deepEqual(names(result.find((node) => node.group.id === 'vault').children), ['Parent']);
    assert.equal(result.find((node) => node.group.id === 'vault').children[0].children[0].file, child);

    settings.customGroups[0].filter.conditions[1].path = 'Missing';
    result = roots();
    assert.deepEqual(result.find((node) => node.group.id === 'orphans').children, []);
    assert.deepEqual(names(result.find((node) => node.group.id === 'vault').children), ['Parent']);
});

test('shortcuts appear before other trees and include their descendants as roots', () => {
    const ancestor = makeGroupFile('Ancestor');
    const shortcut = makeGroupFile('Shortcut');
    const child = makeGroupFile('Child');
    const grandchild = makeGroupFile('Grandchild');
    const unrelated = makeGroupFile('Unrelated');
    const files = [ancestor, shortcut, child, grandchild, unrelated];
    const parents = new Map([
        [shortcut.path, [ancestor]],
        [child.path, [shortcut]],
        [grandchild.path, [child]],
    ]);
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.shortcuts = [shortcut.path];
    settings.customGroups = [];
    const app = {
        vault: { getName: () => 'Vault' },
        metadataCache: { getFileCache: () => ({}) },
    };

    const roots = buildRoots(
        app,
        files,
        parents,
        new Map(),
        createGroups(app, settings),
        files,
    );

    assert.deepEqual(roots.map((root) => root.group.id), ['shortcuts', 'vault']);
    const shortcutTree = roots[0];
    assert.equal(shortcutTree.children[0].file, shortcut);
    assert.equal(shortcutTree.children[0].children[0].file, child);
    assert.equal(
        shortcutTree.children[0].children[0].children[0].file,
        grandchild,
    );
    assert.equal(
        shortcutTree.children.some((node) => node.file === ancestor),
        false,
    );
    assert.equal(
        shortcutTree.children.some((node) => node.file === unrelated),
        false,
    );
});

test('shortcut changes show up in groups created before the change', () => {
    const parent = makeGroupFile('Parent');
    const note = makeGroupFile('Note');
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.customGroups = [];
    const app = {
        vault: { getName: () => 'Vault' },
        metadataCache: { getFileCache: () => ({}) },
    };
    const groups = createGroups(app, settings);
    const build = () =>
        buildRoots(app, [parent, note], new Map(), new Map(), groups)[0];

    assert.equal(build().children.length, 0);
    settings.shortcuts = [note.path];
    assert.deepEqual(build().children.map((node) => node.file), [note]);
    settings.shortcuts = [];
    assert.equal(build().children.length, 0);
});

test('hiding shortcuts removes the tree but keeps the saved shortcuts', () => {
    const note = makeGroupFile('Note');
    const parent = makeGroupFile('Parent');
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.shortcuts = [note.path];
    settings.showShortcuts = false;
    settings.customGroups = [];
    const app = {
        vault: { getName: () => 'Vault' },
        metadataCache: { getFileCache: () => ({}) },
    };

    const groups = createGroups(app, settings);
    const roots = buildRoots(
        app,
        [note, parent],
        new Map([[note.path, [parent]]]),
        new Map(),
        groups,
    );

    assert.equal(groups.shortcuts, null);
    assert.deepEqual(roots.map((root) => root.group.id), ['vault']);
    assert.deepEqual(settings.shortcuts, [note.path]);
});

test('orphan filters support nested conditions and metadata like custom groups', () => {
    const tagged = makeGroupFile('Tagged');
    const archived = makeGroupFile('Archived');
    const untagged = makeGroupFile('Untagged');
    const metadata = new Map([
        [tagged.path, { tags: ['#work'] }],
        [archived.path, { tags: ['#work'], frontmatter: { archived: true } }],
    ]);
    const app = {
        vault: { getName: () => 'Vault' },
        metadataCache: { getFileCache: (file) => metadata.get(file.path) },
    };
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.customGroups = [settings.customGroups[0]];
    settings.customGroups[0].filter = {
        type: 'group',
        operator: 'and',
        conditions: [
            { type: 'orphan' },
            { type: 'group', operator: 'or', conditions: [{ type: 'tag', tag: '#work' }] },
            { type: 'property', key: 'archived', operator: 'missing' },
        ],
    };
    const groups = createGroups(app, settings);
    const roots = buildRoots(app, [tagged, archived, untagged], new Map(), new Map(), groups);
    assert.deepEqual(
        roots.find((root) => root.group.id === 'orphans').children.map((node) => node.file.basename),
        ['Tagged'],
    );
});

test('exclusions survive saved settings and apply to orphan and custom groups', () => {
    const keep = makeGroupFile('Keep', 'Work');
    const tagged = makeGroupFile('Tagged', 'Work');
    const outside = makeGroupFile('Outside', 'Personal');
    const metadata = new Map([[tagged.path, { tags: ['#private/child'] }]]);
    const app = {
        vault: { getName: () => 'Vault' },
        metadataCache: { getFileCache: (file) => metadata.get(file.path) },
    };
    const filter = {
        type: 'group',
        operator: 'and',
        conditions: [
            { type: 'folder', path: 'Work' },
            { type: 'tag', tag: '#private', exclude: true },
            { type: 'property', key: 'archived', operator: 'exists', exclude: true },
        ],
    };
    const loaded = normalizeFilterGroup(JSON.parse(JSON.stringify(filter)));
    assert.deepEqual(loaded, filter);
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.customGroups[0].filter = {
        type: 'group', operator: 'and', conditions: [{ type: 'orphan' }, loaded],
    };
    settings.customGroups = [settings.customGroups[0], { id: 'custom', label: 'Custom', icon: null, enabled: true, filter: loaded }];
    const roots = buildRoots(app, [keep, tagged, outside], new Map(), new Map(), createGroups(app, settings));
    for (const id of ['orphans', 'custom'])
        assert.deepEqual(roots.find((node) => node.group.id === id).children.map((node) => node.file), [keep]);
    assert.equal(roots.some((node) => node.group.id === 'vault'), false);
});

test('exclusions compose with any and nested conditions while old filters remain inclusive', () => {
    const work = makeGroupFile('Work', 'Work');
    const privateWork = makeGroupFile('Private', 'Work');
    const personal = makeGroupFile('Personal', 'Personal');
    const app = { metadataCache: { getFileCache: (file) => ({
        tags: file === privateWork ? ['#private'] : [],
    }) } };
    const group = {
        type: 'group', operator: 'or', conditions: [
            { type: 'folder', path: 'Work', exclude: true },
            { type: 'group', operator: 'and', exclude: true, conditions: [
                { type: 'tag', tag: '#private' },
            ] },
        ],
    };
    const loaded = normalizeFilterGroup(JSON.parse(JSON.stringify(group)));
    assert.deepEqual(loaded, group);
    assert.equal(matchesGroupFilter(work, app, loaded, new Set()), true);
    assert.equal(matchesGroupFilter(privateWork, app, loaded, new Set()), false);
    assert.equal(matchesGroupFilter(personal, app, loaded, new Set()), true);

    const legacy = normalizeFilterGroup({ type: 'group', operator: 'and', conditions: [
        { type: 'folder', path: 'Work' },
    ] });
    assert.equal(matchesGroupFilter(work, app, legacy, new Set()), true);
    assert.equal(matchesGroupFilter(personal, app, legacy, new Set()), false);
});

test('saved deeply nested filters retain their conditions when normalized', () => {
    let filter = { type: 'tag', tag: '#important' };
    for (let depth = 0; depth < 18; depth++)
        filter = { type: 'group', operator: 'and', conditions: [filter] };
    assert.deepEqual(normalizeFilterGroup(JSON.parse(JSON.stringify(filter))), filter);
});

test('editable orphan groups follow custom group filters and global filter options', () => {
    const parent = makeGroupFile('Parent');
    const child = makeGroupFile('Child');
    const isolated = makeGroupFile('Isolated');
    const parents = new Map([[child.path, [parent]]]);
    const app = {
        vault: { getName: () => 'Vault' },
        metadataCache: { getFileCache: () => ({}) },
    };
    const settings = structuredClone(DEFAULT_SETTINGS);
    const group = settings.customGroups[0];
    settings.customGroups = [group];
    const roots = () => buildRoots(app, [parent, isolated], parents, new Map(), createGroups(app, settings), [parent, child, isolated]);
    assert.deepEqual(roots().find((node) => node.group.id === 'orphans').children.map((node) => node.file.basename).sort(), ['Isolated', 'Parent']);
    group.ignoreGlobalFilters = true;
    assert.deepEqual(roots().find((node) => node.group.id === 'orphans').children.map((node) => node.file.basename), ['Isolated']);
    group.filter.conditions = [];
    assert.deepEqual(roots().find((node) => node.group.id === 'orphans').children.map((node) => node.file.basename).sort(), ['Isolated', 'Parent']);
    group.enabled = false;
    assert.equal(roots().some((node) => node.group.id === 'orphans'), false);
    assert.equal(roots().some((node) => node.group.id === 'vault'), false);
});

test('legacy orphan settings migrate once and retain their filters and sort', async () => {
    const bundle = esbuild.buildSync({
        entryPoints: ['src/main.ts'],
        bundle: true,
        write: false,
        platform: 'node',
        format: 'cjs',
        external: ['obsidian', './ui/view', './ui/settings'],
    });
    const filter = {
        type: 'group', operator: 'or', conditions: [
            { type: 'tag', tag: '#private', exclude: true },
            { type: 'folder', path: 'Work' },
        ],
    };
    let saved = {
        builtinGroups: { vault: {}, orphans: { sort: 'name-asc', filter } },
        customGroups: [{ id: 'orphans', label: 'Existing', icon: null, enabled: true }],
        pinnedNotes: ['Work/A.md', 'Work/A.md', '', 42, 'Workplace/B.md'],
    };
    let saves = 0;
    class Plugin {
        constructor() {
            this.app = {
                vault: { on: (event, callback) => {
                    if (event === 'rename') this.onRename = callback;
                    return {};
                } },
                workspace: { onLayoutReady() {} },
            };
            this.manifest = { id: 'test' };
        }
        async loadData() { return structuredClone(saved); }
        async saveData(data) { saved = structuredClone(data); saves++; }
        addSettingTab() {}
        registerEvent() {}
        registerView() {}
        addCommand() {}
    }
    const module = { exports: {} };
    new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(
        (id) => {
            if (id === 'obsidian') return { Plugin };
            if (id === './ui/view') return { NoteTreeView: class {}, VIEW_TYPE_NOTE_TREE: 'test' };
            if (id === './ui/settings') return { NoteHierarchySettingTab: class {} };
            return require(id);
        },
        module,
        module.exports,
    );
    const first = new module.exports.default();
    await first.onload();
    assert.equal(saves, 1);
    assert.equal(saved.groupSchemaVersion, 1);
    assert.equal(saved.customGroups[0].id, 'orphans-1');
    assert.equal(saved.customGroups[0].sort, 'name-asc');
    assert.deepEqual(saved.customGroups[0].filter.conditions, [{ type: 'orphan' }, filter]);
    assert.equal(saved.customGroups[1].label, 'Existing');
    assert.deepEqual(saved.pinnedNotes, ['Work/A.md', 'Workplace/B.md']);
    saved.customGroups.splice(0, 1);
    const reloaded = new module.exports.default();
    await reloaded.onload();
    assert.equal(saves, 1);
    assert.deepEqual(reloaded.settings.customGroups.map((group) => group.id), ['orphans']);
    reloaded.onRename({ path: 'Projects' }, 'Work');
    assert.deepEqual(saved.pinnedNotes, ['Projects/A.md', 'Workplace/B.md']);
    reloaded.onRename({ path: 'Projects/Renamed.md' }, 'Projects/A.md');
    assert.deepEqual(saved.pinnedNotes, ['Projects/Renamed.md', 'Workplace/B.md']);
    const restored = new module.exports.default();
    await restored.onload();
    assert.deepEqual(restored.settings.pinnedNotes, ['Projects/Renamed.md', 'Workplace/B.md']);
});

test('Groups settings contain Orphans and persist exclusion choices', async () => {
    const prototype = window.HTMLElement.prototype;
    prototype.createEl = function (tag, options = {}) {
        const element = document.createElement(tag);
        if (options.cls) element.className = options.cls;
        if (options.text) element.textContent = options.text;
        if (options.value !== undefined) element.value = options.value;
        if (options.type) element.type = options.type;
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
        external: ['obsidian', './view', './IconModal'],
    });
    let activePicker;
    const notices = [];
    const stub = {
        PluginSettingTab: class { constructor(app) { this.app = app; } },
        FuzzySuggestModal: class {
            setPlaceholder() {}
            open() { activePicker = () => this; }
            close() { this.onClose(); }
            onClose() {}
        },
        TFolder: class {},
        getAllTags: (cache) => cache.tags ?? [],
        Notice: class { constructor(message) { notices.push(message); } },
        Setting: class {
            setName() { return this; }
            setDesc() { return this; }
            addToggle(callback) {
                callback({ setValue() { return this; }, onChange() { return this; } });
                return this;
            }
        },
        setIcon(element, icon) { element.dataset.icon = icon; },
    };
    const module = { exports: {} };
    new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(
        (id) => {
            if (id === 'obsidian') return stub;
            if (id === './view') return { NoteTreeView: class {}, VIEW_TYPE_NOTE_TREE: 'note-tree-view' };
            if (id === './IconModal') return { IconModal: class {} };
            return require(id);
        },
        module,
        module.exports,
    );
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.customGroups[0].filter.conditions.push({ type: 'folder', path: 'Private' });
    let saved;
    const app = {
        workspace: { getLeavesOfType: () => [] },
        vault: { getMarkdownFiles: () => [], getAllLoadedFiles: () => [] },
    };
    const plugin = { settings, async saveData(data) { saved = structuredClone(data); } };
    const tab = new module.exports.NoteHierarchySettingTab(app, plugin, 'test');
    const container = document.createElement('div');
    document.body.append(container);
    tab.renderGroups(container);
    const heading = container.querySelector('.note-hierarchy-custom-groups-heading');
    const list = container.querySelector('.note-hierarchy-custom-groups-list');
    assert.equal(heading.querySelector('.setting-item-name').textContent, 'Groups');
    const orphanCard = list.querySelector('[data-group-id="orphans"]');
    assert.ok(orphanCard);
    assert.ok(orphanCard.textContent.includes('Orphaned note'));
    assert.ok(list.querySelector('[data-group-id="fleeting"]'));
    assert.equal(orphanCard.querySelector('.note-hierarchy-filter-count').textContent, '0 direct matches');
    assert.equal(orphanCard.querySelectorAll('.note-hierarchy-filter-kind')[1].value, 'folder');
    const rootFilter = orphanCard.querySelector('.note-hierarchy-filter-group');
    assert.equal(rootFilter.getAttribute('role'), 'group');
    assert.equal(rootFilter.getAttribute('aria-label'), 'Conditions');
    assert.equal(rootFilter.querySelector('.note-hierarchy-filter-group-label'), null);
    assert.doesNotMatch(rootFilter.querySelector('.note-hierarchy-filter-logic').textContent, /conditions/i);
    let rootPolarity = rootFilter.querySelector('[aria-label="Include or exclude filter matches"]');
    assert.equal(rootPolarity.value, 'include');
    assert.equal(rootPolarity.selectedOptions[0].textContent, 'matches');
    rootPolarity.value = 'exclude';
    rootPolarity.dispatchEvent(new window.Event('change', { bubbles: true }));
    await tab.saveQueue;
    assert.equal(saved.customGroups[0].filter.exclude, true);
    const restored = document.createElement('div');
    tab.renderGroups(restored);
    assert.equal(restored.querySelector('[data-group-id="orphans"] [aria-label="Include or exclude filter matches"]').value, 'exclude');
    rootPolarity = orphanCard.querySelector('[aria-label="Include or exclude filter matches"]');
    rootPolarity.value = 'include';
    rootPolarity.dispatchEvent(new window.Event('change', { bubbles: true }));
    await tab.saveQueue;
    assert.equal(saved.customGroups[0].filter.exclude, undefined);

    const options = orphanCard.querySelector('.note-hierarchy-group-advanced');
    options.open = true;
    const selector = orphanCard.querySelector('[aria-label="Include or exclude folder matches"]');
    selector.focus();
    selector.value = 'exclude';
    selector.dispatchEvent(new window.Event('change', { bubbles: true }));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(saved.customGroups[0].filter.conditions[1].exclude, true);
    assert.equal(options.open, true);
    assert.equal(document.activeElement.className, 'dropdown note-hierarchy-filter-polarity');
    const logic = orphanCard.querySelector('.note-hierarchy-filter-logic-select');
    const warning = orphanCard.querySelector('.note-hierarchy-filter-group > .note-hierarchy-filter-empty');
    assert.equal(warning.hidden, true);
    logic.value = 'or';
    logic.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(warning.hidden, false);
    logic.value = 'and';
    logic.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(warning.hidden, true);
    orphanCard.querySelector('.note-hierarchy-filter-add-group').click();
    const nestedGroup = orphanCard.querySelector('.note-hierarchy-filter-group.is-nested');
    assert.equal(nestedGroup.getAttribute('role'), 'group');
    assert.equal(nestedGroup.getAttribute('aria-label'), 'Condition group');
    assert.equal(nestedGroup.querySelector('.note-hierarchy-filter-group-label'), null);
    assert.doesNotMatch(nestedGroup.querySelector('.note-hierarchy-filter-logic').textContent, /conditions/i);
    assert.equal(orphanCard.querySelector('[aria-label="Remove condition group"]').dataset.icon, 'x');
    assert.equal(orphanCard.querySelector('[aria-label="Remove folder condition"]').dataset.icon, 'x');
    const nestedPolarity = orphanCard.querySelector('.note-hierarchy-filter-group.is-nested .note-hierarchy-filter-polarity');
    nestedPolarity.value = 'exclude';
    nestedPolarity.dispatchEvent(new window.Event('change', { bubbles: true }));
    const nestedLogic = orphanCard.querySelector('.note-hierarchy-filter-group.is-nested .note-hierarchy-filter-logic-select');
    nestedLogic.value = 'or';
    nestedLogic.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(settings.customGroups[0].filter.conditions[2].exclude, true);
    assert.equal(settings.customGroups[0].filter.conditions[2].operator, 'or');
    orphanCard.querySelector('[aria-label="Remove condition group"]').click();
    orphanCard.querySelector('.note-hierarchy-filter-add').click();
    assert.equal(
        orphanCard.querySelector('.note-hierarchy-filter-new-type option[value="orphan"]').textContent,
        'Orphaned note',
    );
    const newType = orphanCard.querySelector('.note-hierarchy-filter-new-type');
    newType.value = 'folder';
    newType.dispatchEvent(new window.Event('change', { bubbles: true }));
    activePicker().close();
    assert.ok(orphanCard.querySelector('.note-hierarchy-filter-add'));
    orphanCard.querySelector('.note-hierarchy-filter-add').click();
    orphanCard.querySelector('.note-hierarchy-filter-new-type').value = 'folder';
    orphanCard.querySelector('.note-hierarchy-filter-new-type').dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.ok(activePicker);
    activePicker().close();
    orphanCard.querySelector('.note-hierarchy-filter-add').click();
    const emptyTag = orphanCard.querySelector('.note-hierarchy-filter-new-type');
    emptyTag.value = 'tag';
    emptyTag.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(notices.at(-1), 'No tags found in this vault');
    assert.ok(orphanCard.querySelector('.note-hierarchy-filter-add'));
    const folderType = orphanCard.querySelectorAll('.note-hierarchy-filter-kind')[1];
    folderType.value = 'tag';
    folderType.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(folderType.value, 'folder');
    assert.equal(settings.customGroups[0].filter.conditions[1].path, 'Private');
    folderType.value = 'property';
    folderType.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.deepEqual(settings.customGroups[0].filter.conditions[1], {
        type: 'property', key: '', operator: 'exists', exclude: true,
    });
    const propertyType = orphanCard.querySelectorAll('.note-hierarchy-filter-kind')[1];
    propertyType.value = 'folder';
    propertyType.dispatchEvent(new window.Event('change', { bubbles: true }));
    activePicker().close();
    assert.equal(propertyType.value, 'property');
    assert.equal(settings.customGroups[0].filter.conditions[1].exclude, true);
    propertyType.value = 'folder';
    propertyType.dispatchEvent(new window.Event('change', { bubbles: true }));
    activePicker().onChooseItem('Work');
    activePicker().close();
    assert.deepEqual(settings.customGroups[0].filter.conditions[1], {
        type: 'folder', path: 'Work', exclude: true,
    });
    const name = orphanCard.querySelector('.note-hierarchy-group-name');
    name.value = 'Standalone';
    name.dispatchEvent(new window.Event('input', { bubbles: true }));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(saved.customGroups[0].label, 'Standalone');
    const enabled = orphanCard.querySelector('.note-hierarchy-group-checkbox');
    enabled.checked = false;
    enabled.dispatchEvent(new window.Event('change', { bubbles: true }));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(saved.customGroups[0].enabled, false);
    orphanCard.parentElement.querySelector('[aria-label="Move group down"]').click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(saved.customGroups[1].id, 'orphans');
    const rerendered = document.createElement('div');
    tab.renderGroups(rerendered);
    rerendered.querySelector('[data-group-id="orphans"] .note-hierarchy-group-delete').click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(saved.customGroups.some((group) => group.id === 'orphans'), false);

    const file = makeGroupFile('Matching');
    const files = [file];
    app.vault.getMarkdownFiles = () => files;
    app.metadataCache = {
        getFileCache: () => ({ frontmatter: { status: 'ready' } }),
        getFirstLinkpathDest: () => null,
    };
    settings.iconRules = [{
        id: 'rule',
        icon: null,
        enabled: true,
        filter: { type: 'group', operator: 'and', conditions: [
            { type: 'property', key: '', operator: 'exists' },
        ] },
    }];
    const rules = document.createElement('div');
    tab.renderIconRules(rules);
    const count = rules.querySelector('.note-hierarchy-icon-rule-count');
    assert.equal(count.textContent, '0 direct matches');
    let rulePolarity = rules.querySelector('[aria-label="Include or exclude filter matches"]');
    rulePolarity.value = 'exclude';
    rulePolarity.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(count.textContent, '1 direct match');
    await tab.saveQueue;
    assert.equal(saved.iconRules[0].filter.exclude, true);
    assert.equal(normalizeFilterGroup(saved.iconRules[0].filter).exclude, true);
    rulePolarity = rules.querySelector('[aria-label="Include or exclude filter matches"]');
    rulePolarity.value = 'include';
    rulePolarity.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(count.textContent, '0 direct matches');
    await tab.saveQueue;
    assert.equal(saved.iconRules[0].filter.exclude, undefined);
    files.push(makeGroupFile('Added after opening settings'));
    const key = rules.querySelector('.note-hierarchy-filter-key');
    key.value = 'status';
    key.dispatchEvent(new window.Event('input', { bubbles: true }));
    await new Promise((resolve) => window.setTimeout(resolve, 250));
    assert.equal(count.textContent, '2 direct matches');
    assert.equal(saved.iconRules[0].filter.conditions[0].key, 'status');
    let operator = rules.querySelector('.note-hierarchy-filter-property-operator');
    operator.value = 'equals';
    operator.dispatchEvent(new window.Event('change', { bubbles: true }));
    let propertyValue = rules.querySelector('.note-hierarchy-filter-property-value');
    propertyValue.value = 'ready';
    propertyValue.dispatchEvent(new window.Event('input', { bubbles: true }));
    operator = rules.querySelector('.note-hierarchy-filter-property-operator');
    operator.value = 'not:equals';
    operator.dispatchEvent(new window.Event('change', { bubbles: true }));
    const ruleFilter = settings.iconRules[0].filter;
    assert.equal(ruleFilter.conditions[0].exclude, true);
    assert.equal(ruleFilter.conditions[0].operator, 'equals');
    const missingApp = { metadataCache: { getFileCache: () => ({}) } };
    assert.equal(matchesGroupFilter(file, missingApp, ruleFilter, new Set()), true);
    operator = rules.querySelector('.note-hierarchy-filter-property-operator');
    operator.value = 'not-equals';
    operator.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(ruleFilter.conditions[0].exclude, undefined);
    assert.equal(matchesGroupFilter(file, missingApp, ruleFilter, new Set()), false);
    for (const [stored, excluded, displayed] of [
        ['exists', false, 'exists'],
        ['exists', true, 'missing'],
        ['missing', false, 'missing'],
        ['missing', true, 'exists'],
        ['equals', false, 'equals'],
        ['equals', true, 'not:equals'],
        ['not-equals', false, 'not-equals'],
        ['not-equals', true, 'not:not-equals'],
        ['contains', false, 'contains'],
        ['contains', true, 'not:contains'],
    ]) {
        const condition = { type: 'property', key: 'status', operator: stored, exclude: excluded };
        const original = structuredClone(condition);
        const preview = document.createElement('div');
        tab.filterEditor.render(preview, { type: 'group', operator: 'and', conditions: [condition] });
        assert.equal(preview.querySelector('.note-hierarchy-filter-property-operator').value, displayed);
        assert.deepEqual(condition, original);
    }
    await new Promise((resolve) => window.setTimeout(resolve, 250));
    await tab.saveQueue;

    const writes = [];
    plugin.saveData = (data) => new Promise((resolve) => writes.push({ data, resolve }));
    settings.customGroups[0].label = 'First';
    const firstSave = tab.saveAndRefresh();
    settings.customGroups[0].label = 'Second';
    const secondSave = tab.saveAndRefresh();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(writes.length, 1);
    assert.equal(writes[0].data.customGroups[0].label, 'First');
    writes[0].resolve();
    await firstSave;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(writes.length, 2);
    assert.equal(writes[1].data.customGroups[0].label, 'Second');
    writes[1].resolve();
    await secondSave;
    const originalError = console.error;
    console.error = () => {};
    try {
        plugin.saveData = async () => { throw new Error('disk error'); };
        assert.equal(await tab.saveAndRefresh(), false);
        assert.equal(notices.at(-1), 'Could not save hierarchical notes settings');
        plugin.saveData = async () => {};
        assert.equal(await tab.saveAndRefresh(), true);
    } finally {
        console.error = originalError;
    }
    plugin.saveData = async (data) => { saved = structuredClone(data); };

    settings.customGroups[0].filter = {
        type: 'group', operator: 'and', conditions: [
            { type: 'property', key: 'status', operator: 'exists' },
        ],
    };
    const counted = document.createElement('div');
    tab.renderGroups(counted);
    const groupCount = counted.querySelector('.note-hierarchy-filter-count');
    assert.equal(groupCount.textContent, '2 direct matches');
    let groupPolarity = counted.querySelector('[aria-label="Include or exclude filter matches"]');
    groupPolarity.value = 'exclude';
    groupPolarity.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(groupCount.textContent, '0 direct matches');
    await tab.saveQueue;
    assert.equal(saved.customGroups[0].filter.exclude, true);
    assert.equal(normalizeFilterGroup(saved.customGroups[0].filter).exclude, true);
    groupPolarity = counted.querySelector('[aria-label="Include or exclude filter matches"]');
    groupPolarity.value = 'include';
    groupPolarity.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(groupCount.textContent, '2 direct matches');
    await tab.saveQueue;
    const groupKey = counted.querySelector('.note-hierarchy-filter-key');
    groupKey.value = 'unknown';
    groupKey.dispatchEvent(new window.Event('input', { bubbles: true }));
    await new Promise((resolve) => window.setTimeout(resolve, 250));
    assert.equal(groupCount.textContent, '0 direct matches');

    const emptyFilter = { type: 'group', operator: 'and', conditions: [] };
    const emptyEditor = document.createElement('div');
    tab.filterEditor.render(emptyEditor, emptyFilter);
    assert.doesNotMatch(emptyEditor.textContent, /All notes match until conditions are added/);
    assert.equal(matchesGroupFilter(file, app, emptyFilter, new Set()), true);
    const emptyPolarity = emptyEditor.querySelector('[aria-label="Include or exclude filter matches"]');
    emptyPolarity.value = 'exclude';
    emptyPolarity.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.match(emptyEditor.textContent, /No notes match when an empty group/);
    assert.equal(matchesGroupFilter(file, app, emptyFilter, new Set()), false);
    const inverted = {
        type: 'group', operator: 'or', exclude: true,
        conditions: [{ type: 'folder', path: 'Work', exclude: true }],
    };
    const invertedEditor = document.createElement('div');
    tab.filterEditor.render(invertedEditor, inverted);
    assert.match(invertedEditor.textContent, /before the group is inverted/);

    let deep = { type: 'group', operator: 'and', conditions: [] };
    for (let depth = 0; depth < 16; depth++)
        deep = { type: 'group', operator: 'and', conditions: [deep] };
    settings.customGroups[0].filter = deep;
    const deepContainer = document.createElement('div');
    tab.renderGroups(deepContainer);
    const rows = deepContainer.querySelectorAll('.note-hierarchy-filter-add-row');
    assert.ok([...rows].some((row) => row.textContent.includes('Maximum condition depth reached.')));
    container.remove();
});
