import type { TFile } from 'obsidian';

export interface FolderMovePreview {
    files: { path: string; name: string; from: string }[];
    to: string;
}

function folderLabel(path: string): string {
    return !path || path === '/' ? 'Vault root' : path;
}

export function folderMovePreview(
    files: readonly TFile[],
    target: TFile,
): FolderMovePreview {
    const targetFolder = target.parent?.path ?? '';
    const seen = new Set<string>();
    const movingFiles: FolderMovePreview['files'] = [];
    for (const file of files) {
        const sourceFolder = file.parent?.path ?? '';
        if (sourceFolder === targetFolder || seen.has(file.path)) continue;
        seen.add(file.path);
        movingFiles.push({
            path: file.path,
            name: file.basename,
            from: folderLabel(sourceFolder),
        });
    }
    return { files: movingFiles, to: folderLabel(targetFolder) };
}
