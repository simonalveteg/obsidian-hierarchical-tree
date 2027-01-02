const test = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!doctype html><html><body></body></html>');
const document = dom.window.document;
const prototype = dom.window.HTMLElement.prototype;
prototype.createEl = function (tag, options = {}) {
    const element = document.createElement(tag);
    if (options.cls) element.className = options.cls;
    if (options.text) element.textContent = options.text;
    for (const [key, value] of Object.entries(options.attr ?? {}))
        element.setAttribute(key, value);
    this.appendChild(element);
    return element;
};
prototype.createDiv = function (options) {
    return this.createEl('div', options);
};
global.createFragment = () => document.createElement('div');
prototype.createSpan = function (options) {
    return this.createEl('span', options);
};
prototype.empty = function () {
    this.replaceChildren();
};

let activeContent;
let closeActiveModal;
class Modal {
    constructor() {
        this.contentEl = document.createElement('div');
    }
    setTitle(title) {
        this.title = title;
    }
    open() {
        activeContent = this.contentEl;
        closeActiveModal = () => this.close();
        this.onOpen();
    }
    close() {
        this.onClose();
    }
}
class ButtonComponent {
    constructor(parent) {
        this.button = parent.createEl('button');
    }
    setButtonText(text) {
        this.button.textContent = text;
        return this;
    }
    onClick(handler) {
        this.button.addEventListener('click', handler);
        return this;
    }
    setCta() {
        return this;
    }
}
let activePicker;
class FuzzySuggestModal {
    constructor(app) {
        this.app = app;
    }
    setPlaceholder(value) {
        this.placeholder = value;
    }
    open() {
        activePicker = {
            close: () => this.close(),
            selectSuggestion: (file) => this.selectSuggestion(file),
            getSuggestions: (query) => this.getSuggestions(query),
            renderSuggestion: (suggestion, el) => this.renderSuggestion(suggestion, el),
            placeholder: this.placeholder,
        };
    }
    close() {
        this.onClose();
    }
    selectSuggestion(file) {
        this.close();
        this.onChooseItem(file);
    }
}
const obsidian = {
    Modal,
    ButtonComponent,
    FuzzySuggestModal,
    prepareFuzzySearch: (query) => (text) => {
        const index = text.toLowerCase().indexOf(query.toLowerCase());
        return index < 0
            ? null
            : { score: 1000 - index, matches: [[index, index + query.length]] };
    },
    renderMatches: (el, text, matches) => {
        let offset = 0;
        for (const [start, end] of matches) {
            el.append(document.createTextNode(text.slice(offset, start)));
            el.createSpan({ cls: 'suggestion-highlight', text: text.slice(start, end) });
            offset = end;
        }
        el.append(document.createTextNode(text.slice(offset)));
    },
    sortSearchResults: (results) => results.sort((a, b) => b.match.score - a.match.score),
    setIcon() {},
    Notice: class {},
};
const bundled = esbuild.buildSync({
    stdin: {
        contents:
            "export { confirmModal } from './src/ui/ConfirmModal'; export { pickNote } from './src/ui/filePicker'; export { reparentNotesAction, canDrop, tryDrop } from './src/actions/reparent'; export { createNoteAction } from './src/actions/createNote'; export { manageIconAction } from './src/actions/manageIcon'; export { UiTarget } from './src/actions/actionTypes';",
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
const mockRequire = (name) => (name === 'obsidian' ? obsidian : require(name));
new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(
    mockRequire,
    compiled,
    compiled.exports,
);
const { confirmModal, pickNote, reparentNotesAction, canDrop, tryDrop, createNoteAction, manageIconAction, UiTarget } = compiled.exports;

test('frontmatter actions and hierarchy drops reject non-Markdown files and mixed selections', () => {
    const markdown = { file: { path: 'note.md', extension: 'md' }, parent: null, groupId: 'test' };
    const image = { file: { path: 'image.png', extension: 'png' }, parent: null, groupId: 'test' };
    const other = { path: 'other.md', extension: 'md' };
    const mixed = { kind: UiTarget.Notes, notes: [markdown, image] };
    for (const action of [reparentNotesAction, manageIconAction]) {
        assert.equal(action.applies({ kind: UiTarget.Note, note: image }), false);
        assert.equal(action.applies(mixed), false);
        assert.equal(action.applies({ kind: UiTarget.Note, note: markdown }), true);
    }
    assert.equal(createNoteAction.applies({ kind: UiTarget.Note, note: image }), false);
    assert.equal(createNoteAction.applies({ kind: UiTarget.Note, note: markdown }), true);
    assert.equal(canDrop(new Map(), [image], other, false), false);
    assert.equal(canDrop(new Map(), [markdown, image], other, false), false);
    assert.equal(canDrop(new Map(), [markdown], image.file, false), false);
    assert.equal(canDrop(new Map(), [markdown], other, false), true);
});

test('shows source and destination and preserves cancellation', async () => {
    const result = confirmModal(
        {},
        'Move?',
        'Move note?',
        undefined,
        undefined,
        {
            files: [{ path: 'One/note.md', name: 'note', from: 'One' }],
            to: 'Two',
        },
    );
    const preview = activeContent.querySelector('[role="group"]');
    assert.equal(preview.getAttribute('aria-label'), 'Move from One to Two');
    assert.match(preview.textContent, /One.*Two/);
    activeContent.querySelector('button').click();
    assert.equal(await result, false);
});

test('shows every moving note and its source folder for multi-note moves', async () => {
    const result = confirmModal(
        {},
        'Move?',
        'Move notes?',
        undefined,
        undefined,
        {
            files: [
                { path: 'One/a.md', name: 'a', from: 'One' },
                { path: 'b.md', name: 'b', from: 'Vault root' },
            ],
            to: 'Target',
        },
    );
    const rows = [
        ...activeContent.querySelectorAll('.note-tree-folder-move-file'),
    ];
    assert.deepEqual(
        rows.map((row) => ({
            note: row.querySelector('.note-tree-folder-move-file-name')
                .textContent,
            folders: [
                ...row.querySelectorAll(
                    '.note-tree-folder-move-path .note-tree-folder-move-name',
                ),
            ].map((folder) => folder.textContent),
        })),
        [
            { note: 'a', folders: ['One', 'Target'] },
            { note: 'b', folders: ['Vault root', 'Target'] },
        ],
    );
    closeActiveModal();
    assert.equal(await result, false);
});

test('allows excluding individual notes from a folder move', async () => {
    const result = confirmModal(
        {},
        'Move?',
        'Move notes?',
        undefined,
        undefined,
        {
            files: [
                { path: 'One/a.md', name: 'a', from: 'One' },
                { path: 'Two/b.md', name: 'b', from: 'Two' },
            ],
            to: 'Target',
        },
    );
    const checkboxes = [
        ...activeContent.querySelectorAll(
            '.note-tree-folder-move-file-label input',
        ),
    ];
    assert.deepEqual(
        checkboxes.map((checkbox) => checkbox.checked),
        [true, true],
    );
    checkboxes[1].checked = false;
    activeContent.querySelectorAll('button')[1].click();
    assert.deepEqual([...(await result)], ['One/a.md']);
});

test('change-parent action passes only notes outside the destination to confirmation', async () => {
    const target = { path: 'Target/parent.md', extension: 'md', parent: { path: 'Target' } };
    const note = (path, folder) => ({
        file: {
            path,
            extension: 'md',
            basename: path.split('/').pop().replace(/\.md$/, ''),
            parent: { path: folder },
        },
        parent: null,
        groupId: 'test',
    });
    const notes = [
        note('One/a.md', 'One'),
        note('Target/b.md', 'Target'),
        note('Two/c.md', 'Two'),
    ];
    let preview;
    let renames = 0;
    const env = {
        parentIndex: new Map(),
        parentKey: 'up',
        app: {
            metadataCache: { fileToLinktext: (file) => file.path },
            fileManager: {
                renameFile: async () => {
                    renames++;
                },
                processFrontMatter: async () => {},
            },
        },
        ui: {
            pickFiles: async () => [target],
            confirm: async (title, message, value) => {
                preview = value;
                return false;
            },
            notice: () => {},
        },
    };
    await reparentNotesAction.run({ kind: UiTarget.Notes, notes }, env);
    assert.deepEqual(preview, {
        files: [
            { path: 'One/a.md', name: 'a', from: 'One' },
            { path: 'Two/c.md', name: 'c', from: 'Two' },
        ],
        to: 'Target',
    });
    assert.equal(renames, 0);
});

test('change-parent moves only notes selected in the folder confirmation', async () => {
    const target = { path: 'Target/parent.md', extension: 'md', parent: { path: 'Target' } };
    const notes = ['One/a.md', 'Two/b.md'].map((path) => ({
        file: {
            path,
            extension: 'md',
            name: path.split('/').pop(),
            parent: { path: path.split('/')[0] },
        },
        parent: null,
        groupId: 'test',
    }));
    const renamed = [];
    const written = [];
    const env = {
        parentIndex: new Map(),
        parentKey: 'up',
        app: {
            metadataCache: { fileToLinktext: (file) => file.path },
            fileManager: {
                renameFile: async (file, path) => {
                    renamed.push(file.path);
                    file.path = path;
                    file.parent = target.parent;
                },
                processFrontMatter: async (file) => {
                    written.push(file.path);
                },
            },
        },
        ui: {
            pickFiles: async () => [target],
            confirm: async () => new Set(['Two/b.md']),
            notice: () => {},
        },
    };

    await reparentNotesAction.run({ kind: UiTarget.Notes, notes }, env);
    assert.deepEqual(renamed, ['Two/b.md']);
    assert.equal(written.length, 2);
});

test('change-parent action reports a successful reparent to the view', async () => {
    const target = { path: 'Target/parent.md', extension: 'md', parent: { path: 'Target' } };
    const note = {
        file: { path: 'Target/note.md', extension: 'md', parent: { path: 'Target' } },
        parent: null,
        groupId: 'test',
    };
    let result;
    const env = {
        parentIndex: new Map(),
        parentKey: 'up',
        app: {
            metadataCache: { fileToLinktext: (file) => file.path },
            fileManager: { processFrontMatter: async () => {} },
        },
        ui: {
            pickFiles: async () => [target],
            onReparented: (notes, destination) => {
                result = { notes, destination };
            },
            notice: () => {},
        },
    };
    await reparentNotesAction.run({ kind: UiTarget.Note, note }, env);
    assert.deepEqual(result, { notes: [note], destination: target });
});

test('change-parent action uses the note chosen after the picker closes', async () => {
    const target = { path: 'Target/parent.md', extension: 'md', parent: { path: 'Target' } };
    const note = {
        file: { path: 'Target/note.md', extension: 'md', parent: { path: 'Target' } },
        parent: null,
        groupId: 'test',
    };
    const frontmatter = {};
    const app = {
        metadataCache: { fileToLinktext: (file) => file.path },
        fileManager: {
            processFrontMatter: async (_file, callback) => callback(frontmatter),
        },
    };
    const env = {
        app,
        parentIndex: new Map(),
        parentKey: 'up',
        ui: {
            pickFiles: async () => {
                const file = await pickNote(app);
                return file ? [file] : [];
            },
            notice: () => {},
        },
    };
    const result = reparentNotesAction.run({ kind: UiTarget.Note, note }, env);
    activePicker.selectSuggestion(target);
    await result;
    assert.deepEqual(frontmatter.up, ['[[Target/parent.md]]']);
});

test('closing the note picker without a selection cancels', async () => {
    const result = pickNote({});
    activePicker.close();
    assert.equal(await result, null);
});

test('note picker ranks filename matches before folder matches', async () => {
    const files = [
        { path: 'meeting/Other.md', name: 'Other.md', basename: 'Other' },
        { path: 'Work/Weekly meeting.md', name: 'Weekly meeting.md', basename: 'Weekly meeting' },
        { path: 'meeting.md', name: 'meeting.md', basename: 'meeting' },
    ];
    const result = pickNote({ vault: { getMarkdownFiles: () => files } });
    assert.equal(activePicker.placeholder, 'Choose a note to set as parent');
    assert.deepEqual(
        activePicker.getSuggestions('meeting').map(({ item }) => item.path),
        ['meeting.md', 'Work/Weekly meeting.md', 'meeting/Other.md'],
    );
    assert.deepEqual(activePicker.getSuggestions('md'), []);
    assert.equal(activePicker.getSuggestions('').length, 3);
    activePicker.close();
    assert.equal(await result, null);
});

test('note picker shows highlighted names and less prominent extensionless paths', async () => {
    const files = [
        { path: 'Projects/Plan.md', name: 'Plan.md', basename: 'Plan' },
        { path: 'Plan.md', name: 'Plan.md', basename: 'Plan' },
    ];
    const result = pickNote({ vault: { getMarkdownFiles: () => files } });
    const suggestion = activePicker.getSuggestions('Projects/Plan')[0];
    const row = document.createElement('div');
    activePicker.renderSuggestion(suggestion, row);
    assert.equal(row.querySelector('.note-tree-picker-name').textContent, 'Plan');
    assert.equal(row.querySelector('.note-tree-picker-path').textContent, 'Projects');
    assert.equal(row.querySelector('.note-tree-picker-name .suggestion-highlight').textContent, 'Plan');
    assert.equal(row.querySelector('.note-tree-picker-path .suggestion-highlight').textContent, 'Projects');
    assert.doesNotMatch(row.textContent, /\.md/);

    const rootRow = document.createElement('div');
    activePicker.renderSuggestion(activePicker.getSuggestions('Plan')[1], rootRow);
    assert.equal(rootRow.querySelector('.note-tree-picker-path').textContent, 'Vault root');
    activePicker.close();
    assert.equal(await result, null);
});

test('prepares the active parent snapshot before writing frontmatter', async () => {
    const target = { path: 'Target/parent.md', parent: { path: 'Target' } };
    const note = {
        file: { path: 'Notes/note.md', parent: { path: 'Notes' } },
        parent: null,
        groupId: 'test',
    };
    let parentPaths = ['Existing/parent.md'];
    let pathsDuringWrite;
    const prepareParentChange = (_file, parent) => {
        const previousPaths = parentPaths;
        const expectedPaths = [...new Set([...previousPaths, parent.path])].sort();
        parentPaths = expectedPaths;
        return () => {
            if (parentPaths === expectedPaths) parentPaths = previousPaths;
        };
    };
    const app = {
        metadataCache: { fileToLinktext: (file) => file.path },
        fileManager: {
            processFrontMatter: async () => {
                pathsDuringWrite = [...parentPaths];
            },
        },
    };

    assert.equal(
        await tryDrop(app, [note], target, false, 'up', false, prepareParentChange),
        true,
    );
    assert.deepEqual(pathsDuringWrite, ['Existing/parent.md', target.path]);
    assert.deepEqual(parentPaths, pathsDuringWrite);
});

test('rolls back the active parent snapshot when the frontmatter write fails', async () => {
    const target = { path: 'Target/parent.md', parent: { path: 'Target' } };
    const note = {
        file: { path: 'Notes/note.md', parent: { path: 'Notes' } },
        parent: null,
        groupId: 'test',
    };
    const originalPaths = ['Existing/parent.md'];
    let parentPaths = originalPaths;
    const prepareParentChange = (_file, parent) => {
        const previousPaths = parentPaths;
        const expectedPaths = [...new Set([...previousPaths, parent.path])].sort();
        parentPaths = expectedPaths;
        return () => {
            if (parentPaths === expectedPaths) parentPaths = previousPaths;
        };
    };
    const app = {
        metadataCache: { fileToLinktext: (file) => file.path },
        fileManager: {
            processFrontMatter: async () => {
                throw new Error('write failed');
            },
        },
    };
    const originalConsoleError = console.error;
    console.error = () => {};
    try {
        assert.equal(
            await tryDrop(app, [note], target, false, 'up', false, prepareParentChange),
            false,
        );
    } finally {
        console.error = originalConsoleError;
    }
    assert.equal(parentPaths, originalPaths);
});

test('moves different notes concurrently and writes each only after its move', async () => {
    const target = { path: 'Target/parent.md', parent: { path: 'Target' } };
    const notes = ['a', 'b'].map((name) => ({
        file: { path: `Notes/${name}.md`, name: `${name}.md`, parent: { path: 'Notes' } },
        parent: null,
        groupId: 'test',
    }));
    const renames = [];
    const writes = [];
    const app = {
        metadataCache: { fileToLinktext: (file) => file.path },
        fileManager: {
            renameFile: (file, path) => new Promise((resolve) => {
                renames.push({
                    path,
                    finish: () => {
                        file.path = path;
                        file.parent = target.parent;
                        resolve();
                    },
                });
            }),
            processFrontMatter: async (file) => { writes.push(file.path); },
        },
    };

    const result = tryDrop(app, notes, target, false, 'up', true);
    assert.deepEqual(renames.map(({ path }) => path), ['Target/a.md', 'Target/b.md']);
    assert.deepEqual(writes, []);
    renames[1].finish();
    await new Promise(setImmediate);
    assert.deepEqual(writes, ['Target/b.md']);
    renames[0].finish();
    assert.equal(await result, true);
    assert.deepEqual(writes, ['Target/b.md', 'Target/a.md']);
});

test('serializes multiple selected occurrences of the same note', async () => {
    const first = { path: 'first.md' };
    const second = { path: 'second.md' };
    const target = { path: 'target.md' };
    const file = { path: 'note.md' };
    const notes = [first, second].map((parent) => ({ file, parent, groupId: 'test' }));
    const frontmatter = { up: ['[[first.md]]', '[[second.md]]'] };
    const files = new Map([first, second, target].map((item) => [item.path, item]));
    const writes = [];
    const app = {
        metadataCache: {
            fileToLinktext: (item) => item.path,
            getFirstLinkpathDest: (path) => files.get(path) ?? null,
        },
        fileManager: {
            processFrontMatter: (_file, callback) => new Promise((resolve) => {
                writes.push(() => {
                    callback(frontmatter);
                    resolve();
                });
            }),
        },
    };

    const result = tryDrop(app, notes, target, false);
    assert.equal(writes.length, 1);
    writes[0]();
    await new Promise(setImmediate);
    assert.equal(writes.length, 2);
    writes[1]();
    assert.equal(await result, true);
    assert.deepEqual(frontmatter.up, ['[[target.md]]']);
});

test('waits for other notes to finish when a concurrent update fails', async () => {
    const target = { path: 'target.md' };
    const notes = ['a.md', 'b.md'].map((path) => ({
        file: { path },
        parent: null,
        groupId: 'test',
    }));
    let finishSecond;
    let completed = false;
    const app = {
        metadataCache: { fileToLinktext: (file) => file.path },
        fileManager: {
            processFrontMatter: (file) => file.path === 'a.md'
                ? Promise.reject(new Error('write failed'))
                : new Promise((resolve) => { finishSecond = resolve; }),
        },
    };
    const originalConsoleError = console.error;
    console.error = () => {};
    try {
        const result = tryDrop(app, notes, target, false).then((success) => {
            completed = true;
            return success;
        });
        await new Promise(setImmediate);
        assert.equal(completed, false);
        assert.equal(typeof finishSecond, 'function');
        finishSecond();
        assert.equal(await result, false);
    } finally {
        console.error = originalConsoleError;
    }
});
