const test = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');

const bundled = esbuild.buildSync({
    stdin: {
        contents: "export { createGroups } from './src/core/groups'; export { DEFAULT_SETTINGS } from './src/settings';",
        resolveDir: process.cwd(),
        loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    alias: { obsidian: require('node:path').join(process.cwd(), 'tests/obsidian.cjs') },
});
const compiled = { exports: {} };
new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(
    require,
    compiled,
    compiled.exports,
);
const { createGroups, DEFAULT_SETTINGS } = compiled.exports;

const timestamp = (date) => Date.parse(date);
const file = (name, created, modified, frontmatter) => ({
    basename: name,
    stat: { ctime: timestamp(created), mtime: timestamp(modified) },
    frontmatter,
});
const app = {
    vault: { getName: () => 'Vault' },
    metadataCache: { getFileCache: (note) => ({ frontmatter: note.frontmatter }) },
};
const first = file('First', '2020-01-01', '2020-01-01', {
    created: '2022-01-01',
    updated: '2023-01-01T12:30:00Z',
});
const second = file('Second', '2021-01-01', '2021-01-01', {
    created: '2019-01-01',
    updated: '2018-01-01',
});
const sorted = (group, files = [first, second]) =>
    [...files].sort(group.compare).map((note) => note.basename);

test('shortcuts group uses its saved label without changing the vault label', () => {
    const settings = {
        ...DEFAULT_SETTINGS,
        builtinGroups: { vault: {}, shortcuts: { label: 'Favorites' } },
    };
    const groups = createGroups(app, settings);
    assert.equal(groups.shortcuts.label, 'Favorites');
    assert.equal(groups.vault.label, 'Vault');
    assert.equal(createGroups(app, DEFAULT_SETTINGS).shortcuts.label, 'Shortcuts');
});

test('date sorting defaults to file timestamps', () => {
    for (const [sort, expected] of [
        ['created-asc', ['First', 'Second']],
        ['created-desc', ['Second', 'First']],
        ['modified-asc', ['First', 'Second']],
        ['modified-desc', ['Second', 'First']],
    ]) {
        const groups = createGroups(app, { ...DEFAULT_SETTINGS, defaultSort: sort });
        assert.deepEqual(sorted(groups.vault), expected);
    }
});

test('date properties apply independently to vault and custom group sort overrides', () => {
    const settings = {
        ...DEFAULT_SETTINGS,
        createdDateProperty: 'created',
        modifiedDateProperty: 'updated',
        defaultSort: 'created-asc',
        customGroups: [
            { id: 'one', label: 'One', icon: null, enabled: true, sort: 'created-desc' },
            { id: 'two', label: 'Two', icon: null, enabled: true, sort: 'modified-asc' },
            { id: 'three', label: 'Three', icon: null, enabled: true, sort: 'modified-desc' },
        ],
    };
    const groups = createGroups(app, settings);
    assert.deepEqual(sorted(groups.vault), ['Second', 'First']);
    assert.deepEqual(sorted(groups.custom[0]), ['First', 'Second']);
    assert.deepEqual(sorted(groups.custom[1]), ['Second', 'First']);
    assert.deepEqual(sorted(groups.custom[2]), ['First', 'Second']);
    first.frontmatter.created = '2017-01-01';
    assert.deepEqual(sorted(groups.vault), ['First', 'Second']);
    first.frontmatter.created = '2022-01-01';
});

test('missing and invalid property values fall back to the corresponding file timestamp', () => {
    const missing = file('Missing', '2020-01-01', '2023-01-01', {});
    const invalid = file('Invalid', '2021-01-01', '2022-01-01', {
        created: ['2000-01-01'],
        updated: 'not a date',
    });
    const property = file('Property', '2030-01-01', '2030-01-01', {
        created: '2020-06-01',
        updated: new Date('2022-06-01'),
    });
    const invalidCalendarDate = file('Invalid calendar date', '2019-01-01', '2019-01-01', {
        created: '2020-02-30',
    });
    const settings = {
        ...DEFAULT_SETTINGS,
        createdDateProperty: 'created',
        modifiedDateProperty: 'updated',
        defaultSort: 'created-asc',
        customGroups: [{ id: 'modified', label: 'Modified', icon: null, enabled: true, sort: 'modified-desc' }],
    };
    const groups = createGroups(app, settings);
    assert.deepEqual(
        sorted(groups.vault, [invalid, property, missing, invalidCalendarDate]),
        ['Invalid calendar date', 'Missing', 'Property', 'Invalid'],
    );
    assert.deepEqual(sorted(groups.custom[0], [invalid, property, missing]), ['Missing', 'Property', 'Invalid']);
});

test('sorts date and local or timezone-qualified date-time values', () => {
    const date = file('Date', '2030-01-01', '2030-01-01', { when: '2024-01-01' });
    const early = file('Early', '2000-01-01', '2000-01-01', { when: '2024-01-02T09:00' });
    const late = file('Late', '2000-01-01', '2000-01-01', { when: '2024-01-02T17:00' });
    const zoned = file('Zoned', '2000-01-01', '2000-01-01', { when: '2024-01-03T12:30:00Z' });
    const settings = { ...DEFAULT_SETTINGS, modifiedDateProperty: 'when', defaultSort: 'modified-asc' };
    const group = createGroups(app, settings).vault;
    assert.deepEqual(sorted(group, [late, zoned, early, date]), ['Date', 'Early', 'Late', 'Zoned']);
});
