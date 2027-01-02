import { getAllTags, type App, type TFile } from 'obsidian';

function normalizeTag(tag: string): string {
    const trimmed = tag.trim().replace(/^#+/, '');
    return trimmed ? `#${trimmed}`.toLocaleLowerCase() : '';
}

function matchesTag(tag: string, selectedTag: string): boolean {
    return tag === selectedTag || tag.startsWith(`${selectedTag}/`);
}

function matchesFolder(folderPath: string, selectedFolder: string): boolean {
    const path = selectedFolder.replace(/\/$/, '');
    return (
        path.length > 0 &&
        (folderPath === path || folderPath.startsWith(`${path}/`))
    );
}

export function isNoteHidden(
    app: App,
    file: TFile,
    includedFolders: string[],
    includedTags: string[],
    excludedFolders: string[],
    excludedTags: string[],
): boolean {
    const folderPath = file.parent?.path ?? '';
    if (excludedFolders.some((folder) => matchesFolder(folderPath, folder)))
        return true;
    if (
        includedFolders.length > 0 &&
        !includedFolders.some((folder) => matchesFolder(folderPath, folder))
    )
        return true;

    if (includedTags.length === 0 && excludedTags.length === 0) return false;
    const normalizedIncludedTags = includedTags
        .map(normalizeTag)
        .filter(Boolean);
    const normalizedExcludedTags = excludedTags
        .map(normalizeTag)
        .filter(Boolean);
    if (
        normalizedIncludedTags.length === 0 &&
        normalizedExcludedTags.length === 0
    )
        return false;

    const cache = app.metadataCache.getFileCache(file);
    const tags = (cache ? (getAllTags(cache) ?? []) : [])
        .map(normalizeTag)
        .filter(Boolean);
    if (
        tags.some((tag) =>
            normalizedExcludedTags.some((excluded) =>
                matchesTag(tag, excluded),
            ),
        )
    )
        return true;
    if (
        normalizedIncludedTags.length > 0 &&
        !tags.some((tag) =>
            normalizedIncludedTags.some((included) =>
                matchesTag(tag, included),
            ),
        )
    )
        return true;
    return false;
}
