import type { App, TFile } from 'obsidian';
import type { NoteHierarchySettings } from '../settings';

export enum SortType {
    ModifiedDesc = 'modified-desc',
    ModifiedAsc = 'modified-asc',
    NameAsc = 'name-asc',
    NameDesc = 'name-desc',
    CreatedAsc = 'created-asc',
    CreatedDesc = 'created-desc',
}

export type FileComparator = (a: TFile, b: TFile) => number;

export const SORT_OPTIONS = {
    [SortType.NameAsc]: {
        label: 'File Name (A to Z)',
        group: 'name',
        compare: (a, b) =>
            a.basename.localeCompare(b.basename, undefined, { numeric: true }),
    },
    [SortType.NameDesc]: {
        label: 'File Name (Z to A)',
        group: 'name',
        compare: (a, b) =>
            b.basename.localeCompare(a.basename, undefined, { numeric: true }),
    },
    [SortType.ModifiedAsc]: {
        label: 'Modified (old to new)',
        group: 'modified',
        compare: (a, b) => a.stat.mtime - b.stat.mtime,
    },
    [SortType.ModifiedDesc]: {
        label: 'Modified (new to old)',
        group: 'modified',
        compare: (a, b) => b.stat.mtime - a.stat.mtime,
    },
    [SortType.CreatedAsc]: {
        label: 'Created (old to new)',
        group: 'created',
        compare: (a, b) => a.stat.ctime - b.stat.ctime,
    },
    [SortType.CreatedDesc]: {
        label: 'Created (new to old)',
        group: 'created',
        compare: (a, b) => b.stat.ctime - a.stat.ctime,
    },
} as const satisfies Record<
    string,
    { label: string; group: string; compare: FileComparator }
>;

export function sortGroup(id: SortId): string {
    return SORT_OPTIONS[id].group;
}

export type SortId = keyof typeof SORT_OPTIONS;

export const SORT_IDS = Object.keys(SORT_OPTIONS) as SortId[];

function parseDate(value: unknown): number {
    if (value instanceof Date) return value.getTime();
    if (typeof value !== 'string') return NaN;
    const text = value.trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(text);
    if (!match) return NaN;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (month < 1 || month > 12 || day < 1 || day > days[month - 1]!)
        return NaN;
    return Date.parse(text);
}

export function getComparator(
    id: SortId,
    app: App,
    settings: Pick<
        NoteHierarchySettings,
        'createdDateProperty' | 'modifiedDateProperty'
    >,
): FileComparator {
    const isCreated = id === SortType.CreatedAsc || id === SortType.CreatedDesc;
    const isModified =
        id === SortType.ModifiedAsc || id === SortType.ModifiedDesc;
    const property = isCreated
        ? settings.createdDateProperty
        : settings.modifiedDateProperty;
    if ((isCreated || isModified) && property) {
        const timestamp = (file: TFile): number => {
            const value: unknown =
                app.metadataCache.getFileCache(file)?.frontmatter?.[property];
            const date = parseDate(value);
            return Number.isFinite(date)
                ? date
                : isCreated
                  ? file.stat.ctime
                  : file.stat.mtime;
        };
        const direction =
            id === SortType.CreatedDesc || id === SortType.ModifiedDesc
                ? -1
                : 1;
        return (a, b) => direction * (timestamp(a) - timestamp(b));
    }
    return SORT_OPTIONS[id].compare;
}

export function sortLabel(id: SortId): string {
    return SORT_OPTIONS[id].label;
}
