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
            "export { default as Tree } from './src/ui/Tree'; export { TreeStore } from './src/ui/store';",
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
const { Tree, TreeStore } = compiled.exports;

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
    assert.equal(row(duplicate.key).getAttribute('aria-selected'), 'false');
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
