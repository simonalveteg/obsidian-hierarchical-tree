import type { TFile } from 'obsidian';
import { isDescendant } from '../core/notes';
import type { Env } from './actionTypes';

export function getSelectedSubtreeFiles(
    roots: TFile[],
    env: Env,
): TFile[] {
    const selectedPaths = new Set(roots.map((file) => file.path));
    const files = new Map(roots.map((file) => [file.path, file]));

    for (const file of env.app.vault.getMarkdownFiles()) {
        if (
            roots.some((root) => isDescendant(env.parentIndex, file, root))
        ) {
            files.set(file.path, file);
        }
    }

    return [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
}