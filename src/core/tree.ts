import type { App, TFile } from 'obsidian';
import { findOrphanPaths, type ParentIndex } from './notes';
import { TreeGroup, type GroupSet } from './groups';

export type TreeNode =
    | {
          kind: 'group';
          key: string;
          group: TreeGroup;
          children: TreeNode[];
          icon: string | null;
      }
    | {
          kind: 'file';
          key: string;
          file: TFile;
          children: TreeNode[];
          icon: string | null;
          pinned: boolean;
      };

export function nodeLabel(node: TreeNode): string {
    return node.kind === 'group' ? node.group.label : node.file.basename;
}

export function nodeFile(node: TreeNode): TFile | null {
    return node.kind === 'file' ? node.file : null;
}

export function collectFiles(node: TreeNode): TFile[] {
    return [
        ...(node.kind === 'file' ? [node.file] : []),
        ...node.children.flatMap(collectFiles),
    ];
}

function buildForest(
    files: TFile[],
    parentsByPath: ParentIndex,
    compare: (a: TFile, b: TFile) => number,
    splitOrphans: boolean,
    rootKey: string,
    icons: Map<string, string | null>,
    pinnedPaths: ReadonlySet<string>,
    forcedRootPaths: ReadonlySet<string> = new Set(),
): { nodes: TreeNode[]; orphans: TreeNode[] } {
    const comparePinned = (a: TFile, b: TFile) =>
        Number(pinnedPaths.has(b.path)) - Number(pinnedPaths.has(a.path)) ||
        compare(a, b);
    const sorted = [...files].sort(comparePinned);
    const included = new Set(sorted.map((file) => file.path));
    const childrenByParent = new Map<string, TFile[]>();
    const roots: TFile[] = [];
    for (const file of sorted) {
        const parents = (parentsByPath.get(file.path) ?? []).filter((parent) =>
            included.has(parent.path),
        );
        if (parents.length === 0 || forcedRootPaths.has(file.path))
            roots.push(file);
        for (const parent of parents) {
            const children = childrenByParent.get(parent.path);
            if (children) children.push(file);
            else childrenByParent.set(parent.path, [file]);
        }
    }

    const ancestors = new Set<string>();
    const visited = new Set<string>();
    const buildNode = (file: TFile, parentKey: string): TreeNode => {
        ancestors.add(file.path);
        visited.add(file.path);
        const key = `${parentKey}/${file.path}`;
        const children = (childrenByParent.get(file.path) ?? [])
            .filter((child) => !ancestors.has(child.path))
            .map((child) => buildNode(child, key));
        ancestors.delete(file.path);
        return {
            kind: 'file',
            key,
            file,
            children,
            icon: icons.get(file.path) ?? null,
            pinned: pinnedPaths.has(file.path),
        };
    };

    const nodes: TreeNode[] = [];
    const orphans: TreeNode[] = [];
    for (const file of roots) {
        const node = buildNode(file, rootKey);
        (splitOrphans && node.children.length === 0 ? orphans : nodes).push(
            node,
        );
    }
    for (const file of sorted)
        if (!visited.has(file.path)) nodes.push(buildNode(file, rootKey));
    if (pinnedPaths.size > 0)
        nodes.sort((a, b) => comparePinned(nodeFile(a)!, nodeFile(b)!));
    return { nodes, orphans };
}

function buildShortcutsRoot(
    shortcuts: TreeGroup,
    shortcutPaths: string[],
    allFiles: TFile[],
    parentIndex: ParentIndex,
    icons: Map<string, string | null>,
    pinnedPaths: ReadonlySet<string>,
): TreeNode {
    const filesByPath = new Map(allFiles.map((file) => [file.path, file]));
    const roots = new Set(shortcutPaths.filter((path) => filesByPath.has(path)));
    const childrenByParent = new Map<string, string[]>();
    for (const file of allFiles) {
        for (const parent of parentIndex.get(file.path) ?? []) {
            if (!filesByPath.has(parent.path)) continue;
            const children = childrenByParent.get(parent.path);
            if (children) children.push(file.path);
            else childrenByParent.set(parent.path, [file.path]);
        }
    }
    const included = new Set(roots);
    const pending = [...roots];
    while (pending.length > 0) {
        const parentPath = pending.pop()!;
        for (const childPath of childrenByParent.get(parentPath) ?? []) {
            if (included.has(childPath)) continue;
            included.add(childPath);
            pending.push(childPath);
        }
    }
    const forest = buildForest(
        allFiles.filter((file) => included.has(file.path)),
        parentIndex,
        shortcuts.compare,
        false,
        `group:${shortcuts.id}`,
        icons,
        pinnedPaths,
        roots,
    );
    return {
        kind: 'group',
        key: `group:${shortcuts.id}`,
        group: shortcuts,
        children: forest.nodes,
        icon: shortcuts.icon,
    };
}

export function buildRoots(
    app: App,
    files: TFile[],
    parentIndex: ParentIndex,
    icons: Map<string, string | null>,
    groups: GroupSet,
    allFiles: TFile[] = files,
    allOrphanPathsOverride?: ReadonlySet<string>,
): TreeNode[] {
    const { shortcuts, vault, custom } = groups;
    const pinnedPaths = new Set(groups.pinnedPaths);
    const roots: TreeNode[] = [];
    if (shortcuts)
        roots.push(
            buildShortcutsRoot(
                shortcuts,
                groups.shortcutPaths,
                allFiles,
                parentIndex,
                icons,
                pinnedPaths,
            ),
        );
    const main = buildForest(
        files,
        parentIndex,
        vault.compare,
        true,
        `group:${vault.id}`,
        icons,
        pinnedPaths,
    );
    const visibleOrphanPaths = new Set(main.orphans.map((node) => nodeFile(node)!.path));
    const allOrphanPaths = allFiles === files
        ? visibleOrphanPaths
        : allOrphanPathsOverride ?? findOrphanPaths(allFiles, parentIndex);

    const vaultNodes = [...main.nodes, ...main.orphans].sort((a, b) => {
        const left = nodeFile(a)!;
        const right = nodeFile(b)!;
        return Number(pinnedPaths.has(right.path)) - Number(pinnedPaths.has(left.path)) ||
            vault.compare(left, right);
    });
    if (vaultNodes.length)
        roots.push({
            kind: 'group',
            key: `group:${vault.id}`,
            group: vault,
            children: vaultNodes,
            icon: vault.icon,
        });
    for (const group of custom) {
        const groupFiles = group.ignoreGlobalFilters ? allFiles : files;
        const orphanPaths = group.ignoreGlobalFilters ? allOrphanPaths : visibleOrphanPaths;
        const matchingFiles = groupFiles.filter((file) => group.filter(file, app, orphanPaths));
        const includedPaths = new Set(matchingFiles.map((file) => file.path));
        if (group.includeDescendants && includedPaths.size > 0) {
            const filesByPath = new Map(groupFiles.map((file) => [file.path, file]));
            const childrenByParent = new Map<string, string[]>();
            for (const file of groupFiles) {
                for (const parent of parentIndex.get(file.path) ?? []) {
                    if (!filesByPath.has(parent.path)) continue;
                    const children = childrenByParent.get(parent.path);
                    if (children) children.push(file.path);
                    else childrenByParent.set(parent.path, [file.path]);
                }
            }
            const pending = [...includedPaths];
            while (pending.length > 0) {
                const parentPath = pending.pop()!;
                for (const childPath of childrenByParent.get(parentPath) ?? []) {
                    if (includedPaths.has(childPath)) continue;
                    includedPaths.add(childPath);
                    pending.push(childPath);
                }
            }
        }
        const result = buildForest(
            groupFiles.filter((file) => includedPaths.has(file.path)),
            parentIndex,
            group.compare,
            false,
            `group:${group.id}`,
            icons,
            pinnedPaths,
        );
        roots.push({
            kind: 'group',
            key: `group:${group.id}`,
            group,
            children: result.nodes,
            icon: group.icon,
        });
    }
    return roots;
}
