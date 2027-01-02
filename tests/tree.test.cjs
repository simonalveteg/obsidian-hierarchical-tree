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
            "export { default as Tree } from './src/ui/Tree'; export { TreeStore } from './src/ui/store'; export { observeStickyHeaders } from './src/ui/stickyHeaders'; export { buildSearchTree } from './src/core/searchTree';",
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
const { Tree, TreeStore, observeStickyHeaders, buildSearchTree } = compiled.exports;

function file(name, children = []) {
    return {
        kind: 'file',
        key: `group:test/${name}`,
        file: { path: `${name}.md`, basename: name, name: `${name}.md`, extension: 'md' },
        children,
        icon: null,
    };
}

test('context menu rename edits the tree row, commits and cancels without opening notes', async () => {
    const note = file('Original');
    const group = {
        kind: 'group', key: 'group:test',
        group: { id: 'test', label: 'Group' }, children: [note], icon: null,
    };
    const store = new TreeStore();
    store.roots = [group];
    store.expanded.add(group.key);
    const renamed = [];
    let opened = 0;
    let succeeds = true;
    const actions = {
        onOpen: () => { opened++; },
        onContextMenu: (node) => { store.renamingKey = node.key; },
        onRename: async (node, name) => { renamed.push([node, name]); return succeeds; },
        prepareDrag: (notes) => notes,
        canDrop: () => false,
        tryDrop: async () => false,
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(React.createElement(Tree, { store, groupId: 'test', actions })));
    const row = (key) => [...container.querySelectorAll('.note-tree-item')]
        .find((element) => element.dataset.key === key);
    const start = async (key) => {
        await act(async () => row(key).dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true })));
        return row(key).querySelector('input');
    };
    const change = async (input, value) => {
        await act(async () => {
            Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
            input.dispatchEvent(new window.Event('input', { bubbles: true }));
        });
    };
    let input = await start(note.key);
    assert.equal(document.activeElement, input);
    assert.equal(input.value, 'Original');
    await change(input, 'Updated');
    await act(async () => input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    assert.deepEqual(renamed, [[note, 'Updated']]);
    assert.equal(row(note.key).querySelector('input'), null);
    assert.equal(opened, 0);

    input = await start(group.key);
    await change(input, 'Cancelled');
    await act(async () => input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    assert.equal(row(group.key).querySelector('input'), null);
    assert.equal(renamed.length, 1);

    succeeds = false;
    input = await start(group.key);
    await change(input, 'Projects');
    await act(async () => input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    assert.equal(row(group.key).querySelector('input'), input);
    assert.equal(document.activeElement, input);
    succeeds = true;
    await act(async () => input.blur());
    assert.deepEqual(renamed.slice(1), [[group, 'Projects'], [group, 'Projects']]);
    assert.equal(row(group.key).querySelector('input'), null);
    await act(async () => root.unmount());
    container.remove();
});

test('non-Markdown entries show their extension, open normally and cannot be dragged', async () => {
    const image = {
        ...file('image'),
        file: { path: 'image.png', name: 'image.png', basename: 'image', extension: 'png' },
    };
    const group = {
        kind: 'group', key: 'group:test',
        group: { id: 'test', label: 'Test' }, children: [image], icon: null,
    };
    const store = new TreeStore();
    store.roots = [group];
    store.expanded.add(group.key);
    let opened;
    const actions = {
        onOpen: (file) => { opened = file; },
        onContextMenu: () => {},
        prepareDrag: (notes) => notes,
        canDrop: () => false,
        tryDrop: async () => false,
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(React.createElement(Tree, { store, groupId: 'test', actions })));
    const row = container.querySelector(`[data-key="${image.key}"] .note-tree-row`);
    assert.match(row.textContent, /image\.png/);
    assert.equal(row.draggable, false);
    await act(async () => row.dispatchEvent(new window.MouseEvent('click', { bubbles: true })));
    assert.equal(opened, image.file);
    await act(async () => root.unmount());
    container.remove();
});

test('search preserves all matching occurrences, ancestors, and descendants', () => {
    const shared = { path: 'Match.md', basename: 'Match' };
    const makeBranch = (name) => {
        const grandchild = { ...file('Grandchild'), key: `group:test/${name}/Match/Child/Grandchild` };
        const child = { ...file('Child', [grandchild]), key: `group:test/${name}/Match/Child` };
        const match = { ...file('Match', [child]), key: `group:test/${name}/Match`, file: shared };
        const sibling = { ...file('Sibling'), key: `group:test/${name}/Sibling` };
        const parent = { ...file(name, [match, sibling]), key: `group:test/${name}` };
        return { parent, match, child, grandchild };
    };
    const first = makeBranch('First');
    const second = makeBranch('Second');
    const group = {
        kind: 'group',
        key: 'group:test',
        group: { id: 'test', label: 'Test' },
        children: [first.parent, second.parent, file('Unrelated')],
        icon: null,
    };
    const rows = buildSearchTree([group], new Set([shared.path])).get('test');
    assert.deepEqual(
        rows.map(({ node, matched }) => [node.key, matched]),
        [first, second].flatMap(({ parent, match, child, grandchild }) => [
            [parent.key, false],
            [match.key, true],
            [child.key, false],
            [grandchild.key, false],
        ]),
    );
    assert.equal(rows[1].parent, first.parent.file);
    assert.equal(rows[2].parent, shared);
    assert.deepEqual(buildSearchTree([group], new Set()).get('test'), []);
});

test('search renders and collapses context without changing normal expansion', async () => {
    const descendant = { ...file('Descendant'), key: 'group:test/Grandparent/Parent/Match/Descendant' };
    const match = { ...file('Match', [descendant]), key: 'group:test/Grandparent/Parent/Match' };
    const sibling = { ...file('Sibling'), key: 'group:test/Grandparent/Parent/Sibling' };
    const parent = { ...file('Parent', [match, sibling]), key: 'group:test/Grandparent/Parent' };
    const grandparent = { ...file('Grandparent', [parent]), key: 'group:test/Grandparent' };
    const group = {
        kind: 'group',
        key: 'group:test',
        group: { id: 'test', label: 'Test' },
        children: [grandparent],
        icon: null,
    };
    const store = new TreeStore();
    store.roots = [group];
    store.expanded.add(group.key);
    store.searchResults = buildSearchTree([group], new Set([match.file.path]));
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
        root.render(React.createElement(Tree, { store, groupId: 'test', actions })),
    );
    const row = (key) => container.querySelector(`[data-key="${key}"]`);
    for (const node of [grandparent, parent, match, descendant])
        assert.ok(row(node.key), `${node.file.basename} should be visible`);
    assert.equal(row(sibling.key), null);
    assert.ok(row(parent.key).querySelector('.is-search-context'));
    assert.equal(row(match.key).querySelector('.is-search-context'), null);
    assert.ok(row(descendant.key).querySelector('.is-search-context'));
    assert.equal(row(match.key).getAttribute('aria-level'), '4');

    await act(async () => {
        store.selectNote(parent.key, { file: parent.file, parent: grandparent.file, groupId: 'test' });
        store.selectRange(descendant.key, 'test');
    });
    assert.deepEqual(store.selectedNotes.map(({ key }) => key), [
        parent.key, match.key, descendant.key,
    ]);
    await act(async () =>
        row(parent.key).querySelector('.note-tree-chevron').parentElement.dispatchEvent(
            new window.MouseEvent('click', { bubbles: true }),
        ),
    );
    assert.ok(store.searchCollapsed.has(parent.key));
    assert.equal(row(match.key), null);
    assert.deepEqual([...store.expanded], [group.key]);
    const revision = store.revealRevision;
    await act(async () => store.revealNext(match.file.path));
    assert.equal(store.revealRevision, revision);
    await act(async () => store.reveal(match.file.path));
    assert.ok(row(match.key));
    assert.deepEqual([...store.expanded], [group.key]);
    await act(async () =>
        row(parent.key).querySelector('.note-tree-chevron').parentElement.dispatchEvent(
            new window.MouseEvent('click', { bubbles: true }),
        ),
    );
    await act(async () => { store.searchResults = null; });
    assert.equal(row(grandparent.key) !== null, true);
    assert.equal(row(parent.key), null);
    await act(async () => root.unmount());
    container.remove();
});

test('auto-reveal prefers an occurrence included in search context', () => {
    const shared = { path: 'Shared.md', basename: 'Shared' };
    const hidden = { ...file('Shared'), key: 'group:test/Other/Shared', file: shared };
    const visible = { ...file('Shared'), key: 'group:test/Match/Shared', file: shared };
    const other = { ...file('Other', [hidden]), key: 'group:test/Other' };
    const match = { ...file('Match', [visible]), key: 'group:test/Match' };
    const group = {
        kind: 'group',
        key: 'group:test',
        group: { id: 'test', label: 'Test' },
        children: [other, match],
        icon: null,
    };
    const store = new TreeStore();
    store.roots = [group];
    store.selectNote(hidden.key, { file: shared, parent: other.file, groupId: 'test' });
    store.searchResults = buildSearchTree([group], new Set([match.file.path]));
    store.reveal(shared.path);
    assert.equal(store.selectedKey, visible.key);
});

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

test('button reveal cycles in tree order and restarts after selection changes', () => {
    const note = { path: 'Note.md', basename: 'Note' };
    const occurrence = (key) => ({
        ...file('Note'),
        key,
        file: note,
    });
    const first = occurrence('group:test/First.md/Note.md');
    const second = occurrence('group:test/Second.md/Note.md');
    const third = occurrence('group:other/Note.md');
    const firstParent = { ...file('First'), key: 'group:test/First.md', children: [first] };
    const secondParent = { ...file('Second'), key: 'group:test/Second.md', children: [second] };
    const group = (id, children) => ({
        kind: 'group',
        key: `group:${id}`,
        group: { id, label: id },
        children,
        icon: null,
    });
    const store = new TreeStore();
    store.roots = [group('test', [firstParent, secondParent]), group('other', [third])];
    store.selectNote(second.key, { file: note, parent: secondParent.file, groupId: 'test' });

    store.revealNext(note.path);
    assert.equal(store.selectedKey, second.key);
    assert.ok(store.expanded.has(firstParent.key));
    assert.ok(store.expanded.has(secondParent.key));
    store.revealNext(note.path);
    assert.equal(store.selectedKey, third.key);
    store.reveal(note.path);
    store.revealNext(note.path);
    assert.equal(store.selectedKey, first.key);
    store.revealNext(note.path);
    assert.equal(store.selectedKey, second.key);

    store.selectNote(first.key, { file: note, parent: firstParent.file, groupId: 'test' });
    store.revealNext(note.path);
    assert.equal(store.selectedKey, first.key);
    store.revealNext(note.path);
    assert.equal(store.selectedKey, second.key);
    store.resetRevealCycle();
    store.revealNext(note.path);
    assert.equal(store.selectedKey, second.key);

    store.roots = [group('other', [third])];
    store.revealNext(note.path);
    assert.equal(store.selectedKey, third.key);
    store.revealNext(note.path);
    assert.equal(store.selectedKey, third.key);
});

test('button reveal cycles only displayed search results and ignores absent notes', () => {
    const note = { path: 'Note.md', basename: 'Note' };
    const makeGroup = (id) => {
        const node = { ...file('Note'), key: `group:${id}/Note.md`, file: note };
        return {
            kind: 'group',
            key: `group:${id}`,
            group: { id, label: id },
            children: [node],
            icon: null,
        };
    };
    const first = makeGroup('first');
    const second = makeGroup('second');
    const store = new TreeStore();
    store.roots = [first, second];
    store.selectNote(first.children[0].key, { file: note, parent: null, groupId: 'first' });
    const results = () => new Map([
        ['second', [{ node: second.children[0], parent: null }]],
        ['first', [{ node: first.children[0], parent: null }]],
    ]);
    store.searchResults = results();
    store.revealNext(note.path);
    assert.equal(store.selectedKey, first.children[0].key);
    store.revealNext(note.path);
    assert.equal(store.selectedKey, second.children[0].key);
    store.searchResults = results();
    store.revealNext(note.path);
    assert.equal(store.selectedKey, second.children[0].key);
    store.revealNext(note.path);
    assert.equal(store.selectedKey, first.children[0].key);

    store.searchResults = new Map();
    const revision = store.revealRevision;
    store.revealNext(note.path);
    assert.equal(store.selectedKey, first.children[0].key);
    assert.equal(store.revealRevision, revision);
    store.searchResults = new Map([
        ['second', [{ node: second.children[0], parent: null }]],
    ]);
    store.revealNext(note.path);
    assert.equal(store.selectedKey, second.children[0].key);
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

test('passive reparenting preserves collapsed groups and parents', async () => {
    const note = { path: 'Note.md', basename: 'Note' };
    const old = { ...file('Note'), key: 'group:test/Note.md', file: note };
    const target = file('Target');
    const moved = { ...old, key: `${target.key}/${note.path}` };
    const duplicateParent = {
        ...file('Other'),
        key: 'group:other/Other.md',
        children: [{
            ...old,
            key: 'group:other/Other.md/Note.md',
        }],
    };
    const group = {
        kind: 'group',
        key: 'group:test',
        group: { id: 'test', label: 'Test' },
        children: [old, target],
        icon: null,
    };
    const otherGroup = {
        kind: 'group',
        key: 'group:other',
        group: { id: 'other', label: 'Other' },
        children: [duplicateParent],
        icon: null,
    };
    const store = new TreeStore();
    store.roots = [group, otherGroup];
    store.autoReveal = false;
    store.expanded.add(group.key);
    store.selectNote(old.key, { file: note, parent: null, groupId: 'test' });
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
    await act(async () => root.render(
        [group, otherGroup].map(({ group }) =>
            React.createElement(Tree, { key: group.id, store, groupId: group.id, actions }),
        ),
    ));
    await act(async () => {
        store.selectReparentedNote(note, target.file, 'test', old.key);
    });
    assert.deepEqual([...store.expanded], [group.key]);
    await act(async () => {
        store.roots = [
            { ...group, children: [{ ...target, children: [moved] }] },
            otherGroup,
        ];
        store.reveal(note.path, undefined, store.autoReveal);
    });
    assert.equal(store.selectedKey, moved.key);
    assert.deepEqual([...store.expanded], [group.key]);
    assert.equal(container.querySelector(`[data-key="${moved.key}"]`), null);

    await act(async () => {
        store.expanded.clear();
        store.roots = [...store.roots];
        store.reveal(note.path, undefined, store.autoReveal);
    });
    assert.deepEqual([...store.expanded], []);

    await act(async () => store.revealNext(note.path));
    assert.ok(store.expanded.has(target.key));
    assert.ok(store.expanded.has(otherGroup.key));
    assert.ok(store.expanded.has(duplicateParent.key));
    assert.ok(container.querySelector(`[data-key="${moved.key}"]`));
    await act(async () => root.unmount());
    container.remove();
});

test('reparenting preserves the viewport when auto-reveal is disabled', async () => {
    const note = { path: 'Note.md', basename: 'Note' };
    const old = { ...file('Note'), key: 'group:test/Note.md', file: note };
    const fillers = Array.from({ length: 60 }, (_, index) => file(`Filler-${index}`));
    const target = file('Target');
    const moved = { ...old, key: `${target.key}/${note.path}` };
    const group = {
        kind: 'group',
        key: 'group:test',
        group: { id: 'test', label: 'Test' },
        children: [old, ...fillers, target],
        icon: null,
    };
    const store = new TreeStore();
    store.roots = [group];
    store.expanded.add(group.key);
    store.autoReveal = false;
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
        root.render(React.createElement(Tree, { store, groupId: 'test', actions })),
    );
    await act(async () =>
        store.selectNote(old.key, { file: note, parent: null, groupId: 'test' }),
    );
    await act(async () => container.scrollTo({ top: 100 }));
    await act(async () => {
        store.selectReparentedNote(note, target.file, 'test', old.key);
    });
    assert.equal(container.scrollTop, 100);
    await act(async () => {
        store.roots = [{
            ...group,
            children: [...fillers, { ...target, children: [moved] }],
        }];
        store.reveal(note.path, undefined, store.autoReveal);
    });
    assert.equal(store.selectedKey, moved.key);
    assert.equal(container.scrollTop, 100);

    await act(async () => store.revealNext(note.path));
    assert.equal(container.scrollTop, 62 * 28 + 14 - 200);

    await act(async () => {
        container.scrollTo({ top: 100 });
        store.selectMovedNote(moved.key, {
            file: note, parent: target.file, groupId: 'test',
        });
        store.reveal(note.path, undefined, store.autoReveal);
    });
    assert.equal(container.scrollTop, 100);

    await act(async () => {
        store.autoReveal = true;
        store.reveal(note.path, undefined, store.autoReveal);
    });
    assert.equal(container.scrollTop, 62 * 28 + 14 - 200);
    await act(async () => root.unmount());
    container.remove();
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
    await act(async () => {
        store.expanded.delete(groups[0].key);
        container.scrollTo({ top: 0 });
    });
    await act(async () => store.revealNext(note.path));
    assert.equal(store.selectedKey, groups[0].children[25].key);
    assert.ok(store.expanded.has(groups[0].key));
    assert.equal(container.scrollTop, 26 * 28 + 14 - 200);
    await act(async () => store.revealNext(note.path));
    assert.equal(store.selectedKey, chosen.key);
    assert.equal(container.scrollTop, expectedScroll);
    await act(async () => store.revealNext(note.path));
    assert.equal(store.selectedKey, groups[0].children[25].key);
    assert.equal(container.scrollTop, 26 * 28 + 14 - 200);
    await act(async () => {
        store.searchResults = new Map(groups.map(({ group, children }) => [
            group.id,
            [{ node: children[25], parent: null }],
        ]));
    });
    await act(async () => store.revealNext(note.path));
    assert.equal(store.selectedKey, groups[0].children[25].key);
    await act(async () => store.revealNext(note.path));
    assert.equal(store.selectedKey, chosen.key);
    assert.ok(container.querySelector(`[data-key="${chosen.key}"] .is-reveal-target`));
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
        store.searchResults = buildSearchTree(
            [group],
            new Set(children.map((node) => node.file.path)),
        );
    });
    assert.ok(row(parent.key));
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
const { createGroups, buildRoots, DEFAULT_SETTINGS, togglePinAction, UiTarget } = compiledCore.exports;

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
    const groups = createGroups(app, settings, { get: () => ({ paths: new Set(files.map((file) => file.path)) }) });
    const build = () => buildRoots(app, files, parents, new Map(), groups);
    const names = (nodes) => nodes.map((node) => node.file.basename);

    settings.pinnedNotes = [parentB.path, beta.path, zeta.path];
    for (const root of build()) {
        assert.deepEqual(names(root.children), ['Parent B', 'Parent A']);
        for (const parent of root.children) {
            assert.deepEqual(
                names(parent.children),
                root.group.id === 'vault'
                    ? ['Beta', 'Zeta', 'Alpha']
                    : root.group.id === 'all'
                      ? ['Zeta', 'Beta', 'Alpha']
                      : ['Beta', 'Zeta', 'Alpha'],
            );
            assert.deepEqual(
                parent.children.map((child) => child.pinned),
                [true, true, false],
            );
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
