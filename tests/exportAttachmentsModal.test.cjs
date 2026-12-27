const test = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!doctype html><html><body></body></html>');
const document = dom.window.document;
global.window = dom.window;
global.document = document;
global.navigator = dom.window.navigator;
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
prototype.removeClass = function (className) {
    this.classList.remove(className);
};
prototype.setText = function (text) {
    this.textContent = text;
};

let activeContent;
class Modal {
    constructor(app) {
        this.app = app;
        this.contentEl = document.createElement('div');
        this.modalEl = document.createElement('div');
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
}
const obsidian = { ButtonComponent, Modal };
const bundled = esbuild.buildSync({
    stdin: {
        contents:
            "export { ExportAttachmentsModal } from './src/ui/ExportAttachmentsModal';",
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
const { ExportAttachmentsModal } = compiled.exports;

test('summarizes selected attachments and exports only checked files', async () => {
    const attachments = [
        { path: 'Images/one.png', name: 'one.png', parent: { path: 'Images' } },
        { path: 'Audio/two.mp3', name: 'two.mp3', parent: { path: 'Audio' } },
    ];
    let exported;
    const modal = new ExportAttachmentsModal({}, attachments, async (files) => {
        exported = files;
    });
    modal.open();

    assert.equal(modal.title, 'Include attachments');
    assert.ok(
        activeContent.querySelector(
            '.note-tree-action-modal-layout .note-tree-action-modal-content.note-tree-selection-modal',
        ),
    );
    assert.ok(
        activeContent.querySelector(
            '.note-tree-action-modal-layout .note-tree-action-modal-footer.modal-button-container',
        ),
    );
    assert.equal(
        activeContent.querySelector('.note-tree-selection-count').textContent,
        '2 of 2 selected',
    );
    assert.equal(
        activeContent.querySelector('.note-tree-action-summary-heading')
            .textContent,
        'Including 2 attachments',
    );
    assert.equal(
        activeContent.querySelector(
            '.note-tree-folder-move-summary-destination',
        ).textContent,
        'Export: ZIP archive',
    );
    assert.deepEqual(
        [...activeContent.querySelectorAll('.note-tree-action-summary li')].map(
            (item) => item.textContent,
        ),
        ['Images/one.png', 'Audio/two.mp3'],
    );

    const checkboxes = [
        ...activeContent.querySelectorAll('input[data-attachment-path]'),
    ];
    checkboxes[1].checked = false;
    checkboxes[1].dispatchEvent(new dom.window.Event('change'));
    assert.equal(
        activeContent.querySelector('.note-tree-action-summary-heading')
            .textContent,
        'Including 1 attachment',
    );
    assert.deepEqual(
        [...activeContent.querySelectorAll('.note-tree-action-summary li')].map(
            (item) => item.textContent,
        ),
        ['Images/one.png'],
    );
    const exportButton = [...activeContent.querySelectorAll('button')].find(
        (button) => button.textContent === 'Export',
    );
    exportButton.click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(exported, [attachments[0]]);
});
