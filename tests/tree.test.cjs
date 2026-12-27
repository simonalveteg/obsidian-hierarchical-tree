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
global.IS_REACT_ACT_ENVIRONMENT = true;
dom.window.HTMLElement.prototype.scrollTo = function () {};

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
