const test = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { JSDOM } = require('jsdom');
const { unzipSync, strFromU8 } = require('fflate');

const dom = new JSDOM('<!doctype html><html><body></body></html>');
global.window = dom.window;
global.document = dom.window.document;
global.HTMLInputElement = dom.window.HTMLInputElement;
global.createFragment = () => document.createElement('div');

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
        this.modalEl = document.createElement('div');
        this.contentEl = this.modalEl.createDiv();
    }
    setTitle(title) {
        this.title = title;
    }
    open() {
        activeContent = this.contentEl;
        document.body.appendChild(this.modalEl);
        this.selection = document.getSelection();
        this.onOpen();
    }
    close() {
        assert.equal(this.selection, document.getSelection());
        this.onClose();
        this.modalEl.remove();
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
    setCta() {
        return this;
    }
    onClick(handler) {
        this.buttonEl.addEventListener('click', handler);
        return this;
    }
}
class Notice {
    hide() {}
}
const obsidian = {
    Modal,
    ButtonComponent,
    Notice,
    getLinkpath: (link) => link.split('#')[0],
    setIcon: (element, icon) => element.setAttribute('data-icon', icon),
};
const bundled = esbuild.buildSync({
    stdin: {
        contents: `
            export { ExportSelection } from './src/actions/exportSelection';
            export { downloadZipAction } from './src/actions/exportNotes';
            export { getSelectedSubtreeFiles } from './src/actions/selectedNotes';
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
const compiled = { exports: {} };
new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(
    (name) => (name === 'obsidian' ? obsidian : require(name)),
    compiled,
    compiled.exports,
);
const {
    ExportSelection,
    downloadZipAction,
    getSelectedSubtreeFiles,
    UiTarget,
} = compiled.exports;

function file(path) {
    return {
        path,
        name: path.split('/').pop(),
        extension: path.split('.').pop(),
    };
}
function fixture() {
    const root = file('Notes/Root.md');
    const child = file('Notes/Child.md');
    const linked = file('Other/Linked.md');
    const indirect = file('Other/Indirect.md');
    const image = file('Media/image.png');
    const frontmatterAttachment = file('Media/cover.pdf');
    const linkedAttachment = file('Media/linked.png');
    const all = [
        root,
        child,
        linked,
        indirect,
        image,
        frontmatterAttachment,
        linkedAttachment,
    ];
    const references = {
        [root.path]: {
            links: [
                { link: 'Other/Linked' },
                { link: 'Missing' },
                { link: '#Heading' },
                { link: 'https://example.com' },
            ],
            embeds: [{ link: 'Media/image.png' }],
            frontmatterLinks: [
                { link: 'Media/cover.pdf', key: 'cover' },
                { link: 'Other/Linked', key: 'up' },
            ],
        },
        [child.path]: { links: [{ link: 'Other/Linked' }] },
        [linked.path]: {
            links: [{ link: 'Other/Indirect' }],
            embeds: [{ link: 'Media/linked.png' }],
        },
    };
    const byLink = new Map(
        all.flatMap((f) => [
            [f.path, f],
            [f.path.replace(/\.md$/, ''), f],
        ]),
    );
    const app = {
        metadataCache: {
            getFileCache: (f) => references[f.path] ?? {},
            getFirstLinkpathDest: (link) => byLink.get(link) ?? null,
        },
        vault: {
            getMarkdownFiles: () => all.filter((f) => f.extension === 'md'),
        },
    };
    return {
        root,
        child,
        linked,
        indirect,
        image,
        frontmatterAttachment,
        linkedAttachment,
        references,
        app,
    };
}
const paths = (files) => files.map((f) => f.path).sort();

test('discovers direct body and frontmatter links and attachments', () => {
    const f = fixture();
    const selection = new ExportSelection(
        f.app,
        [f.root, f.child, f.child],
        [f.root],
    );
    let result = selection.snapshot();
    assert.deepEqual(paths(result.selectedNotes), paths([f.root, f.child]));
    assert.deepEqual(paths(result.linked), paths([f.linked]));
    assert.deepEqual(
        paths(result.selectedAttachments),
        paths([f.image, f.frontmatterAttachment]),
    );
    selection.setLinked(f.linked, true);
    result = selection.snapshot();
    assert.deepEqual(
        paths(result.selectedNotes),
        paths([f.root, f.child, f.linked]),
    );
    assert.deepEqual(paths(result.linked), paths([f.linked, f.indirect]));
    assert.deepEqual(
        paths(result.selectedAttachments),
        paths([f.image, f.frontmatterAttachment, f.linkedAttachment]),
    );
    selection.setAttachment(f.linkedAttachment, false);
    selection.setLinked(f.linked, false);
    selection.snapshot();
    selection.setLinked(f.linked, true);
    assert.ok(
        !selection.snapshot().selectedAttachments.includes(f.linkedAttachment),
    );
    selection.setHierarchy(f.root, false);
    assert.ok(selection.snapshot().selectedNotes.includes(f.root));
});

test('updates candidates when hierarchy selections change', () => {
    const f = fixture();
    const selection = new ExportSelection(f.app, [f.root, f.child], [f.child]);
    selection.setHierarchy(f.root, false);
    let result = selection.snapshot();
    assert.deepEqual(paths(result.selectedAttachments), []);
    assert.deepEqual(paths(result.linked), paths([f.linked]));
    selection.setLinked(f.linked, true);
    assert.deepEqual(
        paths(selection.snapshot().selectedAttachments),
        paths([f.linkedAttachment]),
    );
    selection.setHierarchy(f.root, true);
    selection.setAttachment(f.image, false);
    selection.setHierarchy(f.root, false);
    selection.snapshot();
    selection.setHierarchy(f.root, true);
    result = selection.snapshot();
    assert.ok(!result.selectedAttachments.includes(f.image));
});

test('prunes unreachable linked cycles and remembers attachment choices', () => {
    const f = fixture();
    f.references[f.root.path].links = [];
    f.references[f.root.path].frontmatterLinks = [];
    f.references[f.indirect.path] = {
        links: [{ link: 'Other/Linked' }],
        embeds: [{ link: 'Media/linked.png' }],
    };
    const selection = new ExportSelection(f.app, [f.root, f.child], [f.root]);
    selection.setLinked(f.linked, true);
    selection.setLinked(f.indirect, true);
    selection.setAttachment(f.linkedAttachment, false);
    assert.deepEqual(
        paths(selection.snapshot().selectedNotes),
        paths([f.root, f.child, f.linked, f.indirect]),
    );
    selection.setHierarchy(f.child, false);
    let result = selection.snapshot();
    assert.deepEqual(paths(result.selectedNotes), paths([f.root]));
    assert.deepEqual(paths(result.linked), []);
    selection.setHierarchy(f.child, true);
    result = selection.snapshot();
    assert.deepEqual(paths(result.selectedNotes), paths([f.root, f.child]));
    selection.setLinked(f.linked, true);
    assert.ok(
        !selection.snapshot().selectedAttachments.includes(f.linkedAttachment),
    );
});

test('renders hierarchy and references per source with synchronized selection', () => {
    const f = fixture();
    const sibling = file('Notes/Sibling.md');
    const sharedChild = file('Notes/Shared.md');
    f.app.vault.getMarkdownFiles = () => [
        f.root,
        f.child,
        sibling,
        sharedChild,
    ];
    f.references[f.child.path].embeds = [{ link: 'Media/image.png' }];
    f.references[f.linked.path].embeds.push({ link: 'Media/image.png' });
    f.references[f.indirect.path] = {
        links: [{ link: 'Other/Linked' }, { link: 'Notes/Root' }],
    };
    const env = {
        app: f.app,
        parentIndex: new Map([
            [f.child.path, [f.root]],
            [sibling.path, [f.root]],
            [sharedChild.path, [f.child, sibling]],
        ]),
    };
    downloadZipAction.run({ kind: UiTarget.Note, note: { file: f.root } }, env);
    const inputs = (kind, file) =>
        Array.from(
            activeContent.querySelectorAll('input[data-export-kind]'),
        ).filter(
            (input) =>
                input.dataset.exportKind === kind &&
                input.dataset.exportPath === file.path,
        );
    const toggleFor = (input) =>
        input.closest('li').querySelector(':scope > div > button');
    const review = activeContent.querySelector('.note-tree-export-review');
    review.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'Tab' }),
    );
    assert.ok(
        review.classList.contains('note-tree-selection-keyboard-navigation'),
    );
    review.dispatchEvent(new dom.window.Event('pointerdown'));
    assert.ok(
        !review.classList.contains('note-tree-selection-keyboard-navigation'),
    );
    assert.equal(inputs('hierarchy', sharedChild).length, 2);
    inputs('hierarchy', sharedChild)[0].focus();
    const focusedOccurrence = document.activeElement.dataset.exportOccurrence;
    inputs('hierarchy', sharedChild)[0].click();
    assert.ok(
        inputs('hierarchy', sharedChild).every((input) => !input.checked),
    );
    assert.equal(
        document.activeElement.dataset.exportOccurrence,
        focusedOccurrence,
    );

    toggleFor(inputs('hierarchy', f.child)[0]).click();
    assert.equal(inputs('hierarchy', sharedChild).length, 1);
    toggleFor(inputs('hierarchy', f.child)[0]).click();
    assert.equal(inputs('hierarchy', sharedChild).length, 2);
    assert.ok(
        inputs('hierarchy', sharedChild).every((input) => !input.checked),
    );

    assert.equal(inputs('linked', f.linked).length, 2);
    assert.ok(inputs('linked', f.linked).every((input) => !input.checked));
    assert.equal(inputs('attachment', f.linkedAttachment).length, 2);
    for (const input of inputs('attachment', f.linkedAttachment)) {
        const icon = input.closest('label').lastElementChild;
        assert.equal(icon.className, 'note-tree-export-attachment-icon');
        assert.equal(icon.getAttribute('data-icon'), 'paperclip');
        assert.equal(icon.getAttribute('aria-hidden'), 'true');
    }
    assert.equal(
        inputs('linked', f.linked)[0]
            .closest('label')
            .querySelector('.note-tree-export-attachment-icon'),
        null,
    );
    assert.ok(
        inputs('attachment', f.linkedAttachment).every(
            (input) =>
                input.disabled &&
                !input.checked &&
                input.closest('label').classList.contains('is-disabled'),
        ),
    );
    inputs('attachment', f.linkedAttachment)[0].click();
    assert.ok(
        inputs('attachment', f.linkedAttachment).every(
            (input) => !input.checked,
        ),
    );
    assert.equal(inputs('attachment', f.image).length, 4);
    assert.ok(
        inputs('attachment', f.image).every(
            (input) => !input.disabled && input.checked,
        ),
    );
    inputs('attachment', f.image)[0].click();
    assert.ok(inputs('attachment', f.image).every((input) => !input.checked));
    inputs('linked', f.linked)[0].click();
    assert.ok(inputs('linked', f.linked).every((input) => input.checked));
    assert.ok(
        inputs('attachment', f.linkedAttachment).every(
            (input) =>
                !input.disabled &&
                input.checked &&
                !input.closest('label').classList.contains('is-disabled'),
        ),
    );
    assert.equal(inputs('linked', f.indirect).length, 2);
    assert.ok(inputs('linked', f.indirect).every((input) => !input.checked));
    inputs('attachment', f.linkedAttachment)[0].click();
    assert.ok(
        inputs('attachment', f.linkedAttachment).every(
            (input) => !input.checked,
        ),
    );
    inputs('linked', f.indirect)[0].click();
    assert.equal(inputs('linked', f.linked).length, 2);
    assert.equal(inputs('linked', f.root).length, 0);

    inputs('hierarchy', sharedChild)[0].click();
    inputs('hierarchy', f.child)[0].click();
    assert.ok(inputs('hierarchy', sharedChild).every((input) => input.checked));
    assert.equal(inputs('linked', f.linked).length, 1);
    assert.equal(inputs('linked', f.indirect).length, 1);
    assert.ok(inputs('linked', f.indirect)[0].checked);
    inputs('hierarchy', f.child)[0].click();
    assert.equal(inputs('linked', f.indirect).length, 2);
    assert.ok(inputs('linked', f.indirect).every((input) => input.checked));

    toggleFor(inputs('linked', f.linked)[0]).click();
    assert.equal(inputs('linked', f.indirect).length, 1);
    toggleFor(inputs('linked', f.linked)[0]).click();
    assert.equal(inputs('linked', f.indirect).length, 2);
    toggleFor(inputs('linked', f.linked)[0]).click();
    inputs('linked', f.linked)[0].click();
    assert.equal(inputs('linked', f.indirect).length, 0);
    inputs('linked', f.linked)[0].click();
    assert.equal(inputs('linked', f.indirect).length, 2);
    assert.ok(inputs('linked', f.indirect).every((input) => !input.checked));
    assert.ok(
        inputs('attachment', f.linkedAttachment).every(
            (input) => !input.checked,
        ),
    );
    Array.from(activeContent.querySelectorAll('button'))
        .find((button) => button.textContent === 'Cancel')
        .click();
});

test('multi-note review deduplicates overlapping and cyclic descendants', () => {
    const f = fixture();
    const grandchild = file('Notes/Grandchild.md');
    f.app.vault.getMarkdownFiles = () => [f.root, f.child, grandchild];
    const env = {
        app: f.app,
        parentIndex: new Map([
            [f.root.path, [f.child]],
            [f.child.path, [f.root]],
            [grandchild.path, [f.child, f.root]],
        ]),
    };
    downloadZipAction.run(
        {
            kind: UiTarget.Notes,
            notes: [{ file: f.root }, { file: f.child }],
        },
        env,
    );
    const inputs = Array.from(
        activeContent.querySelectorAll('input[data-export-kind="hierarchy"]'),
    );
    assert.deepEqual(
        [...new Set(inputs.map((input) => input.dataset.exportPath))].sort(),
        paths([f.root, f.child, grandchild]),
    );
    assert.equal(inputs.filter((input) => input.disabled).length, 4);
    assert.equal(
        inputs.filter((input) => input.dataset.exportPath === grandchild.path)
            .length,
        4,
    );
    assert.ok(inputs.every((input) => input.checked));
    Array.from(activeContent.querySelectorAll('button'))
        .find((button) => button.textContent === 'Cancel')
        .click();
});

test('finds descendants through intermediate paths and ignores unrelated cycles', () => {
    const root = file('Root.md');
    const missing = file('Missing.md');
    const child = file('Child.md');
    const otherParent = file('Other.md');
    const cycleA = file('CycleA.md');
    const cycleB = file('CycleB.md');
    const parentIndex = new Map([
        [missing.path, [root]],
        [child.path, [missing, otherParent]],
        [cycleA.path, [cycleB]],
        [cycleB.path, [cycleA]],
    ]);
    const result = getSelectedSubtreeFiles([root], {
        app: { vault: { getMarkdownFiles: () => [child, cycleA, cycleB] } },
        parentIndex,
    });
    assert.deepEqual(paths(result), paths([root, child]));
});

test('finds descendants in a large hierarchy with cycles and multiple roots', (t) => {
    const root = file('Root.md');
    const otherRoot = file('Other.md');
    const notes = Array.from({ length: 1800 }, (_, index) =>
        file(`Chain/${String(index).padStart(4, '0')}.md`),
    );
    const parents = new Map(
        notes.map((note, index) => [
            note.path,
            [index === 0 ? root : notes[index - 1]],
        ]),
    );
    parents.set(root.path, [notes[notes.length - 1]]);
    parents.set(otherRoot.path, [root]);
    const start = performance.now();
    const result = getSelectedSubtreeFiles([root, otherRoot], {
        app: { vault: { getMarkdownFiles: () => [root, otherRoot, ...notes] } },
        parentIndex: parents,
    });
    t.diagnostic(
        `1800-note hierarchy: ${(performance.now() - start).toFixed(0)}ms`,
    );
    assert.deepEqual(paths(result), paths([root, otherRoot, ...notes]));
});

test('large export review retains unaffected rows when selecting a note', (t) => {
    const root = file('Root.md');
    const notes = Array.from({ length: 1800 }, (_, index) =>
        file(`Notes/${String(index).padStart(4, '0')}.md`),
    );
    const app = {
        metadataCache: {
            getFileCache: () => ({}),
            getFirstLinkpathDest: () => null,
        },
        vault: { getMarkdownFiles: () => [root, ...notes] },
    };
    const env = {
        app,
        parentIndex: new Map(notes.map((note) => [note.path, [root]])),
    };
    const start = performance.now();
    downloadZipAction.run({ kind: UiTarget.Note, note: { file: root } }, env);
    const opened = performance.now();
    const checkbox = (note) =>
        Array.from(
            activeContent.querySelectorAll('input[data-export-kind]'),
        ).find((input) => input.dataset.exportPath === note.path);
    const unchangedRow = checkbox(notes[1]).closest('li');
    const target = checkbox(notes[0]);
    const selectionStart = performance.now();
    target.click();
    const selected = performance.now();
    t.diagnostic(
        `1800 notes: open ${(opened - start).toFixed(0)}ms; select ${(selected - selectionStart).toFixed(0)}ms`,
    );
    assert.equal(checkbox(notes[1]).closest('li'), unchangedRow);
    Array.from(activeContent.querySelectorAll('button'))
        .find((button) => button.textContent === 'Cancel')
        .click();
});

test('review exports selected files unchanged in a real ZIP', async () => {
    const f = fixture();
    f.references[f.child.path].embeds = [{ link: 'Media/image.png' }];
    const bytes = new Map([
        [
            f.root.path,
            Buffer.from(
                '---\r\nup: "[[Other/Linked]]"\r\n---\r\n![[Media/image.png]]\r\n',
            ),
        ],
        [f.child.path, Buffer.from('[[Other/Linked|alias]]\n')],
        [f.linked.path, Buffer.from('Linked ![[Media/linked.png]]\n')],
        [f.indirect.path, Buffer.from('Indirect note\n')],
        [f.image.path, Buffer.from([0, 1, 255, 128])],
        [f.frontmatterAttachment.path, Buffer.from([9, 8, 7])],
        [f.linkedAttachment.path, Buffer.from([5, 6])],
    ]);
    f.app.vault.readBinary = async (target) => {
        const content = bytes.get(target.path);
        assert.ok(content, `unexpected read: ${target.path}`);
        return content;
    };
    let resolveNotice;
    const notice = new Promise((resolve) => {
        resolveNotice = resolve;
    });
    const env = {
        app: f.app,
        parentIndex: new Map([[f.child.path, [f.root]]]),
        ui: { notice: resolveNotice },
    };
    let zipBlob;
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const originalClick = dom.window.HTMLAnchorElement.prototype.click;
    URL.createObjectURL = (blob) => {
        zipBlob = blob;
        return 'blob:export';
    };
    URL.revokeObjectURL = () => {};
    dom.window.HTMLAnchorElement.prototype.click = () => {};
    try {
        downloadZipAction.run(
            { kind: UiTarget.Note, note: { file: f.root } },
            env,
        );
        const checkbox = (kind, path) =>
            Array.from(
                activeContent.querySelectorAll('input[data-export-kind]'),
            ).find(
                (input) =>
                    input.dataset.exportKind === kind &&
                    input.dataset.exportPath === path,
            );
        assert.equal(checkbox('hierarchy', f.root.path).disabled, true);
        assert.ok(
            checkbox('hierarchy', f.root.path)
                .closest('label')
                .classList.contains('is-disabled'),
        );
        assert.equal(checkbox('hierarchy', f.child.path).checked, true);
        assert.equal(checkbox('linked', f.linked.path).checked, false);
        assert.doesNotMatch(activeContent.textContent, /Links not included/);
        checkbox('linked', f.linked.path).click();
        checkbox('linked', f.indirect.path).click();
        assert.equal(
            checkbox('attachment', f.linkedAttachment.path).checked,
            true,
        );
        checkbox('attachment', f.frontmatterAttachment.path).click();
        assert.doesNotMatch(activeContent.textContent, /Links not included/);
        Array.from(activeContent.querySelectorAll('button'))
            .find((button) => button.textContent === 'Export')
            .click();
        assert.match(await notice, /Prepared 4 notes and 2 attachments/);
        const archive = unzipSync(new Uint8Array(await zipBlob.arrayBuffer()));
        assert.deepEqual(
            Object.keys(archive).sort(),
            paths([
                f.root,
                f.child,
                f.linked,
                f.indirect,
                f.image,
                f.linkedAttachment,
            ]),
        );
        for (const path of Object.keys(archive))
            assert.deepEqual(Buffer.from(archive[path]), bytes.get(path));
        assert.equal(
            strFromU8(archive[f.root.path]),
            bytes.get(f.root.path).toString(),
        );
    } finally {
        URL.createObjectURL = originalCreate;
        URL.revokeObjectURL = originalRevoke;
        dom.window.HTMLAnchorElement.prototype.click = originalClick;
    }
});
