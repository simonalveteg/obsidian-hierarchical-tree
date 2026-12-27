const test = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!doctype html><html><body></body></html>');
const document = dom.window.document;
global.window = dom.window;
global.document = document;
global.navigator = dom.window.navigator;
global.CSS = { escape: (value) => value };
const prototype = dom.window.HTMLElement.prototype;
prototype.createEl = function (tag, options = {}) {
    const element = document.createElement(tag);
    if (options.cls) element.className = options.cls;
    if (options.text) element.textContent = options.text;
    if (options.type) element.type = options.type;
    for (const [key, value] of Object.entries(options.attr ?? {}))
        element.setAttribute(key, value);
    this.appendChild(element);
    return element;
};
prototype.createDiv = function (options) {
    return this.createEl('div', options);
};
prototype.createSpan = function (options) {
    return this.createEl('span', options);
};
prototype.empty = function () {
    this.replaceChildren();
};
prototype.addClass = function (className) {
    this.classList.add(className);
};
prototype.toggleClass = function (className, force) {
    this.classList.toggle(className, force);
};
prototype.toggle = function (force) {
    this.hidden = !force;
};
prototype.scrollIntoView = function () {};

let activeContent;
let activeMenu;
class Modal {
    constructor(app) {
        this.app = app;
        this.contentEl = document.createElement('div');
    }
    setTitle(title) {
        this.title = title;
    }
    open() {
        activeContent = this.contentEl;
        this.onOpen();
    }
    close() {
        this.onClose?.();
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
    setDisabled(disabled) {
        this.button.disabled = disabled;
        return this;
    }
}
class TFolder {
    constructor(path) {
        this.path = path;
    }
}
class Menu {
    constructor() {
        this.items = [];
    }
    addItem(callback) {
        const item = {
            onClick(handler) {
                this.handler = handler;
                return this;
            },
            setTitle(title) {
                this.title = title;
                return this;
            },
        };
        callback(item);
        this.items.push(item);
        return this;
    }
    showAtMouseEvent() {
        activeMenu = { items: this.items };
    }
}
const obsidian = {
    ButtonComponent,
    Menu,
    Modal,
    Notice: class {},
    TFolder,
    setIcon(element, icon) {
        element.setAttribute('data-icon', icon);
    },
};
const bundled = esbuild.buildSync({
    stdin: {
        contents: "export { pickFolder } from './src/ui/folderPicker';",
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
const { pickFolder } = compiled.exports;

function createApp() {
    const folders = [
        '/',
        'Books',
        'Books/Fiction',
        'Books/Fiction/SciFi',
        'Work',
    ].map((path) => new TFolder(path));
    return {
        vault: {
            getAllLoadedFiles: () => folders,
            getAbstractFileByPath: (path) =>
                folders.find((folder) => folder.path === path) ?? null,
            createFolder: async (path) => {
                folders.push(new TFolder(path));
            },
        },
    };
}

function clickFooterButton(content, label) {
    const button = [
        ...content.querySelectorAll('.modal-button-container button'),
    ].find((candidate) => candidate.textContent === label);
    assert.ok(button, `Expected a footer button labeled "${label}"`);
    button.click();
}

test('renders nested folders with depth and expansion state', async () => {
    const selection = pickFolder(createApp(), [], [], new Map());
    const list = activeContent.querySelector('.note-tree-folder-list');
    const rows = [...list.querySelectorAll('.note-tree-folder-row')];

    assert.deepEqual(
        rows.map(
            (row) => row.querySelector('.note-tree-folder-name').textContent,
        ),
        ['Vault root', 'Books', 'Fiction', 'Work'],
    );
    assert.equal(
        rows.filter(
            (row) =>
                row.querySelector('.note-tree-folder-name').textContent === '',
        ).length,
        0,
    );
    assert.equal(rows[2].getAttribute('aria-level'), '2');
    assert.equal(rows[2].getAttribute('data-depth'), '1');
    assert.equal(
        rows[1]
            .querySelector('.note-tree-folder-toggle')
            .getAttribute('data-icon'),
        'folder-open',
    );
    assert.equal(
        rows[2]
            .querySelector('.note-tree-folder-toggle')
            .getAttribute('data-icon'),
        'folder-closed',
    );
    assert.equal(list.querySelector('[data-icon^="chevron"]'), null);
    assert.equal(
        rows[1].querySelector('[aria-expanded]').getAttribute('aria-expanded'),
        'true',
    );

    rows[2].querySelector('.note-tree-folder-option').click();
    const expandedRows = [...list.querySelectorAll('.note-tree-folder-row')];
    assert.deepEqual(
        expandedRows.map(
            (row) => row.querySelector('.note-tree-folder-name').textContent,
        ),
        ['Vault root', 'Books', 'Fiction', 'SciFi', 'Work'],
    );
    assert.equal(expandedRows[3].getAttribute('aria-level'), '3');
    assert.equal(
        expandedRows[2]
            .querySelector('.note-tree-folder-option')
            .getAttribute('aria-selected'),
        'true',
    );
    assert.equal(
        expandedRows[2]
            .querySelector('.note-tree-folder-toggle')
            .getAttribute('data-icon'),
        'folder-open',
    );
    assert.equal(
        expandedRows[2]
            .querySelector('[aria-expanded]')
            .getAttribute('aria-expanded'),
        'true',
    );

    expandedRows[2].querySelector('.note-tree-folder-name').click();
    const collapsedRows = [...list.querySelectorAll('.note-tree-folder-row')];
    assert.equal(
        collapsedRows[2]
            .querySelector('.note-tree-folder-toggle')
            .getAttribute('aria-expanded'),
        'false',
    );
    assert.equal(
        collapsedRows[2]
            .querySelector('.note-tree-folder-toggle')
            .getAttribute('data-icon'),
        'folder-closed',
    );
    const footerButtons = [
        ...activeContent.querySelectorAll('.modal-button-container button'),
    ];
    assert.deepEqual(
        footerButtons.map((button) => button.textContent),
        ['Adjust selection', 'Cancel', 'Move to folder'],
    );
    clickFooterButton(activeContent, 'Cancel');
    assert.equal(await selection, null);
});

test('returns the selected nested folder', async () => {
    const movingFiles = [
        { path: 'Notes/first.md' },
        { path: 'Notes/second.md' },
    ];
    const selection = pickFolder(createApp(), [], movingFiles, new Map());
    const list = activeContent.querySelector('.note-tree-folder-list');
    const moveSummary = activeContent.querySelector(
        '.note-tree-folder-move-summary',
    );
    assert.ok(moveSummary.classList.contains('note-tree-action-summary'));
    assert.ok(
        activeContent.querySelector(
            '.note-tree-action-modal-layout .note-tree-action-modal-content',
        ),
    );
    assert.ok(
        activeContent.querySelector(
            '.note-tree-action-modal-layout .note-tree-action-modal-footer.modal-button-container',
        ),
    );
    const footer = activeContent.querySelector('.modal-button-container');
    assert.ok(
        moveSummary.compareDocumentPosition(list) &
            dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
    );
    assert.ok(
        moveSummary.compareDocumentPosition(footer) &
            dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
    );
    assert.equal(
        moveSummary.querySelector('.note-tree-action-summary-heading')
            .textContent,
        'Moving 2 files',
    );
    assert.deepEqual(
        [...moveSummary.querySelectorAll('li')].map((item) => item.textContent),
        ['Notes/first.md', 'Notes/second.md'],
    );
    assert.equal(
        moveSummary.querySelector('.note-tree-folder-move-summary-empty')
            .textContent,
        'Choose a folder',
    );
    assert.equal(
        moveSummary.querySelector(
            '.note-tree-folder-move-summary-files summary',
        ).textContent,
        'Show 2 files',
    );
    const expandFiction = list.querySelector('[aria-label="Expand Fiction"]');
    assert.ok(expandFiction);
    expandFiction.click();
    list.querySelector('[aria-label="Books/Fiction/SciFi"]').click();
    assert.equal(
        list
            .querySelector('[aria-label="Books/Fiction/SciFi"]')
            .getAttribute('aria-selected'),
        'true',
    );
    assert.ok(
        list
            .querySelector('[aria-label="Books/Fiction/SciFi"]')
            .closest('.note-tree-folder-row')
            .classList.contains('is-selected'),
    );
    assert.equal(
        moveSummary.querySelector('.note-tree-folder-move-summary-path')
            .textContent,
        'Books/Fiction/SciFi',
    );
    clickFooterButton(activeContent, 'Move to folder');
    assert.deepEqual(await selection, {
        folder: 'Books/Fiction/SciFi',
        files: movingFiles,
    });
});

test('shows Vault root as the selected destination', async () => {
    const selection = pickFolder(createApp(), [], [], new Map());
    const summary = activeContent.querySelector(
        '.note-tree-folder-move-summary',
    );
    activeContent
        .querySelector('.note-tree-folder-row .note-tree-folder-option')
        .click();
    assert.equal(
        summary.querySelector('.note-tree-folder-move-summary-path')
            .textContent,
        'Vault root',
    );
    clickFooterButton(activeContent, 'Move to folder');
    assert.deepEqual(await selection, { folder: '', files: [] });
});

test('creates a child folder from the folder context menu', async () => {
    const selection = pickFolder(createApp(), [], [], new Map());
    const pickerContent = activeContent;
    const list = pickerContent.querySelector('.note-tree-folder-list');
    const footer = pickerContent.querySelector('.modal-button-container');
    assert.equal(
        [...footer.querySelectorAll('button')].some((button) =>
            button.textContent.includes('Create folder'),
        ),
        false,
    );

    const booksRow = list
        .querySelector('[aria-label="Books"]')
        .closest('.note-tree-folder-row');
    const contextEvent = new dom.window.MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
    });
    booksRow.dispatchEvent(contextEvent);
    assert.equal(contextEvent.defaultPrevented, true);
    assert.deepEqual(
        activeMenu.items.map((item) => item.title),
        ['Create folder'],
    );

    activeMenu.items[0].handler();
    const nameInput = activeContent.querySelector(
        'input[aria-label="Folder name"]',
    );
    assert.ok(nameInput);
    nameInput.value = 'Research';
    nameInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    activeContent
        .querySelector('.modal-button-container button:last-child')
        .click();
    await new Promise((resolve) => setImmediate(resolve));

    const newFolder = pickerContent.querySelector(
        '[aria-label="Books/Research"]',
    );
    assert.ok(newFolder);
    assert.equal(newFolder.getAttribute('aria-selected'), 'true');
    clickFooterButton(pickerContent, 'Move to folder');
    assert.deepEqual(await selection, { folder: 'Books/Research', files: [] });
});
