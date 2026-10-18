import { getAllTags, type App, type TFile } from 'obsidian';

function normalizeTag(tag: string): string {
    const trimmed = tag.trim().replace(/^#+/, '');
    return trimmed ? `#${trimmed}`.toLocaleLowerCase() : '';
}

function matchesTag(tag: string, excludedTag: string): boolean {
    return tag === excludedTag || tag.startsWith(`${excludedTag}/`);
}

export function isExcludedNote(
    app: App,
    file: TFile,
    excludedFolders: string[],
    excludedTags: string[],
): boolean {
    const folderPath = file.parent?.path ?? '';
    if (
        excludedFolders.some((excluded) => {
            const path = excluded.replace(/\/$/, '');
            return (
                path.length > 0 &&
                (folderPath === path || folderPath.startsWith(`${path}/`))
            );
        })
    )
        return true;

    const cache = app.metadataCache.getFileCache(file);
    const tags = (cache ? getAllTags(cache) ?? [] : [])
        .map(normalizeTag)
        .filter(Boolean);
    const normalizedExcludedTags = excludedTags
        .map(normalizeTag)
        .filter(Boolean);
    return tags.some((tag) =>
        normalizedExcludedTags.some((excluded) => matchesTag(tag, excluded)),
    );
}