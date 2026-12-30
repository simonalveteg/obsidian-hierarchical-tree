const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const esbuild = require('esbuild');
const fs = require('node:fs');

const dom = new JSDOM('<!doctype html><body></body>');
global.document = dom.window.document;

let hook;
let lastContext;
let supportsSaving = true;
const obsidian = {
    Component: class {},
    BasesView: class {},
    Notice: class {},
    parseYaml: JSON.parse,
    stringifyYaml: JSON.stringify,
    MarkdownRenderer: {
        async render(app, text, element) {
            const opening = text.slice(0, text.indexOf('\n'));
            const fence = opening.slice(0, -4);
            const context = {};
            if (supportsSaving) {
                context.replaceCode = (source) =>
                    context.replace(`${opening}\n${source}\n${fence}`);
            }
            hook(element, context);
            const view = document.createElement('div');
            view.className = 'bases-view';
            element.append(view);
            lastContext = context;
        },
    },
};
const bundle = esbuild.buildSync({
    entryPoints: ['src/ui/basesEditor.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['obsidian'],
});
const compiled = { exports: {} };
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(
    (id) => id === 'obsidian' ? obsidian : require(id),
    compiled,
    compiled.exports,
);
const { connectBasesEditor, renderBasesEditor } = compiled.exports;
hook = connectBasesEditor;
const owner = () => {
    const cleanups = [];
    return {
        register(cleanup) { cleanups.push(cleanup); },
        unload() { for (const cleanup of cleanups) cleanup(); },
    };
};

test('native edits are persisted, preserve view filters, and stop after cleanup', async () => {
    supportsSaving = true;
    const el = document.createElement('div');
    const component = owner();
    const changes = [];
    const errors = [];
    const saves = await renderBasesEditor({}, '{"filters":"global"}', el, component,
        (source) => changes.push(JSON.parse(source)), (message) => errors.push(message));
    assert.equal(saves, true);
    assert.equal(changes.length, 0);
    const updated = JSON.stringify({ filters: 'global', views: [{ type: 'table', name: 'Filter', filters: 'local' }] });
    lastContext.replaceCode(updated);
    assert.equal(changes[0].filters, 'global');
    assert.equal(changes[0].views[0].filters, 'local');
    lastContext.replaceCode('{"views":[{},{}]}');
    assert.match(errors[0], /exactly one/);
    assert.equal(changes.length, 1);
    component.unload();
    lastContext.replaceCode(updated);
    assert.equal(changes.length, 1);
});

test('unsupported save hooks disable the native editor without losing the source', async () => {
    supportsSaving = false;
    const component = owner();
    const changes = [];
    const saves = await renderBasesEditor({}, '{"filters":"global"}', document.createElement('div'),
        component, (source) => changes.push(source), () => {});
    assert.equal(saves, false);
    assert.deepEqual(changes, []);
    component.unload();
});

test('settings hide Bases results without hiding the filter toolbar or removing its layout', () => {
    const stylesheet = fs.readFileSync('styles.css', 'utf8');
    const visualDom = new JSDOM(`<!doctype html><style>
        .menu { opacity: 0; visibility: hidden; overflow: hidden; }
        ${stylesheet}
    </style><body></body>`);
    const document = visualDom.window.document;
    const settings = document.createElement('div');
    settings.className = 'note-hierarchy-settings-bases';
    const visual = document.createElement('div');
    visual.className = 'note-hierarchy-bases-visual';
    const toolbar = document.createElement('div');
    toolbar.className = 'bases-header';
    const filter = document.createElement('button');
    toolbar.append(filter);
    const results = document.createElement('div');
    results.className = 'bases-view';
    visual.append(toolbar, results);
    settings.append(visual);
    document.body.append(settings);
    const resultsStyle = visualDom.window.getComputedStyle(results);
    assert.equal(resultsStyle.visibility, 'hidden');
    assert.notEqual(resultsStyle.display, 'none');
    assert.equal(resultsStyle.position, 'absolute');
    assert.notEqual(visualDom.window.getComputedStyle(toolbar).visibility, 'hidden');
    assert.notEqual(visualDom.window.getComputedStyle(filter).display, 'none');

    const externalBases = document.createElement('div');
    const externalResults = document.createElement('div');
    externalResults.className = 'bases-view';
    const externalSearch = document.createElement('div');
    externalSearch.className = 'bases-toolbar-search';
    externalBases.append(externalResults, externalSearch);
    document.body.append(externalBases);
    assert.notEqual(visualDom.window.getComputedStyle(externalResults).visibility, 'hidden');
    assert.notEqual(visualDom.window.getComputedStyle(externalResults).position, 'absolute');
    assert.notEqual(visualDom.window.getComputedStyle(externalSearch).display, 'none');
    const inline = document.createElement('div');
    inline.className = 'menu note-hierarchy-inline-filter-menu';
    settings.append(inline);
    const inlineStyle = visualDom.window.getComputedStyle(inline);
    assert.equal(inlineStyle.opacity, '1');
    assert.equal(inlineStyle.visibility, 'visible');
    assert.equal(inlineStyle.overflow, 'visible');
    const section = document.createElement('div');
    section.className = 'bases-toolbar-section note-hierarchy-view-filter-section';
    const header = document.createElement('div');
    header.className = 'bases-toolbar-section-header';
    section.append(header);
    const content = document.createElement('div');
    content.className = 'bases-toolbar-section-content';
    section.append(content);
    inline.append(section);
    const headerStyle = visualDom.window.getComputedStyle(header);
    assert.equal(headerStyle.display, 'none');
    assert.notEqual(visualDom.window.getComputedStyle(content).display, 'none');
    const externalMenu = document.createElement('div');
    externalMenu.className = 'menu note-hierarchy-inline-filter-menu';
    document.body.append(externalMenu);
    assert.equal(visualDom.window.getComputedStyle(externalMenu).position, '');
    assert.equal(visualDom.window.getComputedStyle(externalMenu).visibility, 'hidden');
    const formula = document.createElement('div');
    formula.className = 'filter-statement mod-formula';
    const label = document.createElement('div');
    label.className = 'filter-formula-label';
    formula.append(label);
    content.append(formula);
    const labelStyle = visualDom.window.getComputedStyle(label);
    assert.equal(labelStyle.display, 'flex');
    assert.equal(labelStyle.alignItems, 'center');
    assert.equal(labelStyle.paddingInline, 'var(--size-4-2)');
    const formulaEditor = document.createElement('div');
    formulaEditor.className = 'formula-editor-container';
    const cmContent = document.createElement('div');
    cmContent.className = 'cm-content';
    formulaEditor.append(cmContent);
    formula.append(formulaEditor);
    assert.equal(visualDom.window.getComputedStyle(cmContent).paddingBlock, 'var(--size-4-1)');
    visualDom.window.close();
});
