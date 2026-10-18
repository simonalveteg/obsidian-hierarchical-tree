import { getAllTags, type App, type TFile } from 'obsidian';
import type {
    GroupFilter,
    GroupFilterCondition,
    GroupFilterGroup,
} from '../settings';

function normalizeTag(tag: string): string {
    const trimmed = tag.trim().replace(/^#+/, '');
    return trimmed ? `#${trimmed}`.toLocaleLowerCase() : '';
}

function matchesFolder(file: TFile, selectedFolder: string): boolean {
    const folder = selectedFolder.trim().replace(/\/$/, '');
    const path = file.parent?.path ?? '';
    return folder.length === 0
        ? path.length === 0
        : path === folder || path.startsWith(`${folder}/`);
}

function matchesTag(file: TFile, app: App, selectedTag: string): boolean {
    const normalized = normalizeTag(selectedTag);
    if (!normalized) return false;
    const tags = getAllTags(app.metadataCache.getFileCache(file) ?? {}) ?? [];
    return tags.some((tag) => {
        const current = normalizeTag(tag);
        return current === normalized || current.startsWith(`${normalized}/`);
    });
}

function comparableValues(value: unknown): string[] {
    const values = Array.isArray(value) ? value : [value];
    return values
        .filter((item): item is string | number | boolean =>
            ['string', 'number', 'boolean'].includes(typeof item),
        )
        .map((item) => String(item).toLocaleLowerCase());
}

function matchesProperty(
    file: TFile,
    app: App,
    condition: Extract<GroupFilterCondition, { type: 'property' }>,
): boolean {
    const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
    const present =
        frontmatter !== undefined &&
        Object.prototype.hasOwnProperty.call(frontmatter, condition.key);
    if (condition.operator === 'exists') return present;
    if (condition.operator === 'missing') return !present;
    if (!present) return false;

    const value: unknown = frontmatter[condition.key];
    const actual = comparableValues(value);
    const expected = (condition.value ?? '').toLocaleLowerCase();
    if (condition.operator === 'equals')
        return actual.some((item) => item === expected);
    if (condition.operator === 'not-equals')
        return actual.every((item) => item !== expected);
    if (Array.isArray(value))
        return actual.some((item) => item === expected);
    return actual.some((item) => item.includes(expected));
}

function matchesCondition(
    file: TFile,
    app: App,
    condition: GroupFilterCondition,
): boolean {
    if (condition.type === 'folder') return matchesFolder(file, condition.path);
    if (condition.type === 'tag') return matchesTag(file, app, condition.tag);
    return matchesProperty(file, app, condition);
}

function matchesFilter(file: TFile, app: App, filter: GroupFilter): boolean {
    if (filter.type !== 'group') return matchesCondition(file, app, filter);
    if (filter.conditions.length === 0) return true;
    return filter.operator === 'and'
        ? filter.conditions.every((condition) => matchesFilter(file, app, condition))
        : filter.conditions.some((condition) => matchesFilter(file, app, condition));
}

export function matchesGroupFilter(
    file: TFile,
    app: App,
    filter: GroupFilterGroup,
): boolean {
    return matchesFilter(file, app, filter);
}
