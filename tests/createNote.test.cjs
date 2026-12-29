const test = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { JSDOM } = require('jsdom');
const fs = require('node:fs');

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    pretendToBeVisual: true,
});
global.window = dom.window;
global.document = dom.window.document;

const transformed = esbuild.transformSync(
    fs.readFileSync('src/actions/createNote.ts', 'utf8'),
    { loader: 'ts', format: 'cjs' },
);
const compiled = { exports: {} };
new Function('require', 'module', 'exports', transformed.code)(
    (name) =>
        ({
            obsidian: { MarkdownView: class {} },
            '../core/links': { linkToFile: () => '' },
            './actionTypes': {
                UiTarget: { Group: 0, Note: 1 },
                UiSection: { Create: 0 },
            },
            './notices': { noteActionNotice: () => '' },
        })[name] ?? require(name),
    compiled,
    compiled.exports,
);
const { focusNoteName } = compiled.exports;

test('focuses and selects the inline title after the view renders', async () => {
    const title = document.createElement('div');
    title.className = 'inline-title';
    title.textContent = 'Untitled';
    title.setAttribute('contenteditable', 'true');
    title.setAttribute('tabindex', '-1');
    document.body.appendChild(title);

    await focusNoteName({
        workspace: {
            getActiveViewOfType: () => ({ containerEl: document.body }),
        },
    });

    assert.equal(document.activeElement, title);
    assert.equal(document.getSelection().toString(), 'Untitled');
});

test('uses Obsidian rename command when inline title is unavailable', async () => {
    const commands = [];
    await focusNoteName({
        workspace: { getActiveViewOfType: () => null },
        commands: {
            executeCommandById: (commandId) => {
                commands.push(commandId);
                return true;
            },
        },
    });

    assert.deepEqual(commands, ['editor:rename-file']);
});
