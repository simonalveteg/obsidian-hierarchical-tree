import type { TFile } from 'obsidian';
import type { ParentIndex } from './notes';

export function groupIncludedPaths(
    files: TFile[],
    matchingFiles: TFile[],
    parentIndex: ParentIndex,
    includeDescendants: boolean,
): Set<string> {
    const included = new Set(matchingFiles.map((file) => file.path));
    if (!includeDescendants || included.size === 0) return included;

    const filePaths = new Set(files.map((file) => file.path));
    const childrenByParent = new Map<string, string[]>();
    for (const file of files) {
        for (const parent of parentIndex.get(file.path) ?? []) {
            if (!filePaths.has(parent.path)) continue;
            const children = childrenByParent.get(parent.path);
            if (children) children.push(file.path);
            else childrenByParent.set(parent.path, [file.path]);
        }
    }
    const pending = [...included];
    while (pending.length > 0) {
        const parentPath = pending.pop()!;
        for (const childPath of childrenByParent.get(parentPath) ?? []) {
            if (included.has(childPath)) continue;
            included.add(childPath);
            pending.push(childPath);
        }
    }
    return included;
}
