import { getAllTags, type App, type TFile } from 'obsidian';
import type {
    GroupFilter,
    GroupFilterCondition,
    GroupFilterGroup,
} from '../settings';

function normalizeFilter(value: unknown, depth = 0): GroupFilter | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value) || depth > 16)
        return null;
    const item = value as Record<string, unknown>;
    const exclude = item.exclude === true ? { exclude: true } : {};
    if (item.type === 'group') {
        const operator = item.operator === 'or' ? 'or' : 'and';
        const conditions = Array.isArray(item.conditions)
            ? item.conditions
                  .map((condition) => normalizeFilter(condition, depth + 1))
                  .filter((condition): condition is GroupFilter => condition !== null)
            : [];
        return { type: 'group', operator, conditions, ...exclude };
    }
    if (item.type === 'folder' && typeof item.path === 'string')
        return { type: 'folder', path: item.path, ...exclude };
    if (item.type === 'tag' && typeof item.tag === 'string')
        return { type: 'tag', tag: item.tag, ...exclude };
    if (item.type === 'orphan') return { type: 'orphan', ...exclude };
    if (item.type === 'property' && typeof item.key === 'string') {
        const operators = ['exists', 'missing', 'equals', 'not-equals', 'contains'] as const;
        const operator = operators.includes(item.operator as (typeof operators)[number])
            ? (item.operator as (typeof operators)[number])
            : 'exists';
        return {
            type: 'property',
            key: item.key,
            operator,
            ...(operator !== 'exists' && operator !== 'missing'
                ? { value: typeof item.value === 'string' ? item.value : '' }
                : {}),
            ...exclude,
        };
    }
    return null;
}

export function normalizeFilterGroup(value: unknown): GroupFilterGroup | null {
    const filter = normalizeFilter(value);
    return filter?.type === 'group' ? filter : null;
}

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
    orphanPaths: ReadonlySet<string>,
): boolean {
    if (condition.type === 'folder') return matchesFolder(file, condition.path);
    if (condition.type === 'tag') return matchesTag(file, app, condition.tag);
    if (condition.type === 'orphan') return orphanPaths.has(file.path);
    return matchesProperty(file, app, condition);
}

function matchesFilter(file: TFile, app: App, filter: GroupFilter, orphanPaths: ReadonlySet<string>): boolean {
    const matches = filter.type !== 'group'
        ? matchesCondition(file, app, filter, orphanPaths)
        : filter.conditions.length === 0 || (filter.operator === 'and'
            ? filter.conditions.every((condition) => matchesFilter(file, app, condition, orphanPaths))
            : filter.conditions.some((condition) => matchesFilter(file, app, condition, orphanPaths)));
    return filter.exclude ? !matches : matches;
}

export function matchesGroupFilter(
    file: TFile,
    app: App,
    filter: GroupFilterGroup,
    orphanPaths: ReadonlySet<string>,
): boolean {
    return matchesFilter(file, app, filter, orphanPaths);
}
