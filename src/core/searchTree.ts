import type { TFile } from 'obsidian';
import type { TreeNode } from './tree';

export interface SearchTreeRow {
    node: Extract<TreeNode, { kind: 'file' }>;
    parent: TFile | null;
    matched: boolean;
}

export function buildSearchTree(
    roots: TreeNode[],
    matchingPaths: ReadonlySet<string>,
): Map<string, SearchTreeRow[]> {
    const results = new Map<string, SearchTreeRow[]>();

    for (const root of roots) {
        if (root.kind !== 'group') continue;
        const included = new Set<string>();
        const mark = (node: TreeNode, insideMatch: boolean): boolean => {
            const matches =
                node.kind === 'file' && matchingPaths.has(node.file.path);
            let containsMatch = matches;
            for (const child of node.children) {
                if (mark(child, insideMatch || matches)) containsMatch = true;
            }
            if (insideMatch || containsMatch) included.add(node.key);
            return containsMatch;
        };
        mark(root, false);

        const rows: SearchTreeRow[] = [];
        const collect = (node: TreeNode, parent: TFile | null) => {
            if (!included.has(node.key)) return;
            if (node.kind === 'file') {
                rows.push({
                    node,
                    parent,
                    matched: matchingPaths.has(node.file.path),
                });
            }
            for (const child of node.children)
                collect(child, node.kind === 'file' ? node.file : parent);
        };
        collect(root, null);
        results.set(root.group.id, rows);
    }

    return results;
}
