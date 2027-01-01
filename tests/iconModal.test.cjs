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
global.createFragment = () => document.createElement('div');
prototype.createSpan = function (options) {
    return this.createEl('span', options);
};
prototype.empty = function () {
    this.replaceChildren();
};
prototype.setText = function (text) {
    this.textContent = text;
};
prototype.addClass = function (className) {
    this.classList.add(className);
};
prototype.removeClass = function (className) {
    this.classList.remove(className);
};
prototype.toggleClass = function (className, force) {
    this.classList.toggle(className, force);
};
prototype.toggle = function (force) {
    this.hidden = !force;
};
prototype.scrollIntoView = function () {};

let activeContent;
let activeTitle;
class Modal {
    constructor(app) {
        this.app = app;
        this.contentEl = document.createElement('div');
        this.titleEl = document.createElement('div');
        this.modalEl = document.createElement('div');
    }
    setTitle(title) {
        this.title = title;
    }
    open() {
        activeContent = this.contentEl;
        activeTitle = this.titleEl;
        this.onOpen();
    }
    close() {
        this.onClose?.();
    }
}
class ButtonComponent {
    constructor(parent) {
        this.buttonEl = parent.createEl('button');
    }
    setButtonText(text) {
        this.buttonEl.textContent = text;
        return this;
    }
    onClick(handler) {
        this.buttonEl.addEventListener('click', handler);
        return this;
    }
    setCta() {
        return this;
    }
    setWarning() {
        return this;
    }
    setDisabled(disabled) {
        this.buttonEl.disabled = disabled;
        return this;
    }
}
const obsidian = {
    ButtonComponent,
    Modal,
    Notice: class {},
    debounce: (callback) => callback,
    getIconIds: () => ['lucide-file', 'lucide-folder', 'lucide-star'],
    setIcon(element, icon) {
        element.setAttribute('data-icon', icon);
        element.appendChild(document.createElement('svg'));
    },
};
const bundled = esbuild.buildSync({
    stdin: {
        contents:
            "export { IconModal } from './src/ui/IconModal'; export { NoteActionModal } from './src/ui/NoteActionModal'; export { DescendantSelectionModal } from './src/ui/DescendantSelectionModal'; export { SelectionOperation } from './src/ui/selectionOperation';",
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
const {
    IconModal,
    NoteActionModal,
    DescendantSelectionModal,
    SelectionOperation,
} = compiled.exports;

test('shows affected files and selected icon in an expandable summary', () => {
    const files = [{ path: 'Notes/one.md' }, { path: 'Notes/two.md' }];
    const app = {
        metadataCache: {
            getFileCache: () => ({ frontmatter: { icon: 'star' } }),
        },
    };
    const picker = new IconModal(app, files, () => {});
    picker.open();
    const pickerContent = activeContent;
    assert.equal(activeTitle.textContent, 'Change icon');
    let details = pickerContent.querySelector(
        '.note-tree-folder-move-summary-files',
    );
    assert.ok(
        pickerContent.querySelector(
            '.note-tree-folder-move-summary.note-tree-action-summary.note-tree-icon-change-summary',
        ),
    );
    assert.ok(
        pickerContent.querySelector(
            '.note-tree-action-modal-layout .note-tree-action-modal-footer.note-tree-icon-footer',
        ),
    );
    assert.ok(
        pickerContent
            .querySelector('.note-tree-action-summary')
            .compareDocumentPosition(
                pickerContent.querySelector('.note-tree-icon-search'),
            ) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
    );
    assert.equal(
        pickerContent.querySelector('.note-tree-action-summary-heading')
            .textContent,
        'Changing icon for 2 files',
    );
    const iconFooter = pickerContent.querySelector('.note-tree-icon-footer');
    assert.deepEqual(
        [
            ...iconFooter
                .querySelector('.note-tree-modal-button-group.is-left')
                .querySelectorAll('button'),
        ].map((button) => button.textContent),
        ['Remove icon', 'Adjust selection'],
    );
    assert.deepEqual(
        [
            ...iconFooter
                .querySelector('.note-tree-modal-button-group.is-right')
                .querySelectorAll('button'),
        ].map((button) => button.textContent),
        ['Cancel', 'Apply'],
    );
    assert.equal(
        pickerContent.querySelector(
            '.note-tree-folder-move-summary-destination',
        ).textContent,
        'Icon: star',
    );

    pickerContent.querySelector('[aria-label="folder"]').click();
    details = pickerContent.querySelector(
        '.note-tree-folder-move-summary-files',
    );
    assert.equal(
        pickerContent.querySelector(
            '.note-tree-folder-move-summary-destination',
        ).textContent,
        'Icon: folder',
    );
    details.querySelector('summary').click();
    assert.equal(details.open, true);
    assert.equal(
        pickerContent
            .querySelector('.note-tree-action-summary-icon')
            .getAttribute('data-icon'),
        'folder',
    );
    assert.deepEqual(
        [...details.querySelectorAll('li')].map((item) => item.textContent),
        ['Notes/one.md', 'Notes/two.md'],
    );
    assert.equal(activeContent, pickerContent);
});

test('settings icon picker keeps the choose-an-icon title', () => {
    IconModal.choose({}, 'star', () => {});
    assert.equal(activeTitle.textContent, 'Choose an icon');
});

test('reads, writes, and removes icons using the configured property', async () => {
    const frontmatter = { icon: 'folder', symbol: 'star' };
    const file = { path: 'note.md' };
    const app = {
        metadataCache: { getFileCache: () => ({ frontmatter }) },
        fileManager: { processFrontMatter: async (_file, update) => update(frontmatter) },
    };
    const modal = new IconModal(app, [file], undefined, undefined, undefined, 'symbol');
    modal.open();
    assert.equal(activeContent.querySelector('.note-tree-folder-move-summary-destination').textContent, 'Icon: star');
    await modal.save('file');
    assert.deepEqual(frontmatter, { icon: 'folder', symbol: 'file' });
    await modal.save(null);
    assert.deepEqual(frontmatter, { icon: 'folder' });

    const defaultModal = new IconModal(app, [file]);
    defaultModal.open();
    assert.equal(activeContent.querySelector('.note-tree-folder-move-summary-destination').textContent, 'Icon: folder');
    await defaultModal.save('star');
    assert.deepEqual(frontmatter, { icon: 'star' });
});

test('single-root Export notes modal shows the selected notes and ZIP target', () => {
    const root = { path: 'Project/root.md' };
    const modal = new NoteActionModal(
        {},
        [root],
        [root],
        new Map(),
        SelectionOperation.Export,
        () => {},
    );
    modal.open();
    assert.equal(modal.title, 'Export notes');
    assert.equal(
        activeContent.querySelector('.note-tree-action-summary-heading')
            .textContent,
        'Exporting 1 note',
    );
    assert.equal(
        activeContent.querySelector(
            '.note-tree-folder-move-summary-destination',
        ).textContent,
        'Format: ZIP archive',
    );
    assert.deepEqual(
        [...activeContent.querySelectorAll('.note-tree-action-summary li')].map(
            (item) => item.textContent,
        ),
        ['Project/root.md'],
    );
    modal.close();
});

test('multi-root Export notes summary updates when a descendant is selected', () => {
    const root = {
        path: 'Project/root.md',
        basename: 'root',
        parent: { path: 'Project' },
    };
    const child = {
        path: 'Project/child.md',
        basename: 'child',
        parent: { path: 'Project' },
    };
    const parentIndex = new Map([[child.path, [root]]]);
    const modal = new DescendantSelectionModal(
        {},
        [root, child],
        [root],
        parentIndex,
        SelectionOperation.Export,
        () => {},
    );
    modal.open();
    assert.equal(
        activeContent.querySelector('.note-tree-action-summary-heading')
            .textContent,
        'Exporting 1 note',
    );
    const childCheckbox = activeContent.querySelector(
        'input[data-note-path="Project/child.md"]',
    );
    childCheckbox.checked = true;
    childCheckbox.dispatchEvent(new dom.window.Event('change'));
    assert.equal(
        activeContent.querySelector('.note-tree-action-summary-heading')
            .textContent,
        'Exporting 2 notes',
    );
    assert.deepEqual(
        [...activeContent.querySelectorAll('.note-tree-action-summary li')].map(
            (item) => item.textContent,
        ),
        ['Project/root.md', 'Project/child.md'],
    );
    modal.close();
});
