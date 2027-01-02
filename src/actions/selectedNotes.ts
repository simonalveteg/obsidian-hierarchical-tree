import type { TFile } from 'obsidian';
import type { Env } from './actionTypes';

export function getSelectedSubtreeFiles(roots: TFile[], env: Env): TFile[] {
    const files = new Map(roots.map((file) => [file.path, file]));
    const childrenByParent = new Map<string, string[]>();
    for (const [childPath, parents] of env.parentIndex) {
        for (const parent of parents) {
            const children = childrenByParent.get(parent.path) ?? [];
            children.push(childPath);
            childrenByParent.set(parent.path, children);
        }
    }
    const visited = new Set(files.keys());
    const pending = [...visited];
    for (let index = 0; index < pending.length; index++) {
        for (const child of childrenByParent.get(pending[index]!) ?? []) {
            if (visited.has(child)) continue;
            visited.add(child);
            pending.push(child);
        }
    }
    for (const file of env.app.vault.getMarkdownFiles()) {
        if (visited.has(file.path)) files.set(file.path, file);
    }

    return [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
}
