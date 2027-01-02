import type { TFile } from 'obsidian';
import type { NoteRef } from '../core/notes';
import type { TreeNode } from '../core/tree';
import type { SearchTreeRow } from '../core/searchTree';

type TreeMatch = { node: TreeNode; ancestors: string[] };

function findMatches(
    node: TreeNode,
    path: string,
    ancestors: string[],
): TreeMatch[] {
    if (node.kind === 'file' && node.file.path === path)
        return [{ node, ancestors }];
    return node.children.flatMap((child) =>
        findMatches(child, path, [...ancestors, node.key]),
    );
}

class ObservableSet<T> extends Set<T> {
    constructor(private readonly changed: () => void) {
        super();
    }

    override add(value: T): this {
        if (!this.has(value)) {
            super.add(value);
            this.changed();
        }
        return this;
    }

    override delete(value: T): boolean {
        const deleted = super.delete(value);
        if (deleted) this.changed();
        return deleted;
    }

    override clear(): void {
        if (this.size) {
            super.clear();
            this.changed();
        }
    }

    replace(values: Iterable<T>): void {
        const next = new Set(values);
        if (
            next.size === this.size &&
            [...next].every((value) => this.has(value))
        )
            return;
        super.clear();
        for (const value of next) super.add(value);
        this.changed();
    }
}

export class TreeStore {
    autoReveal = true;
    roots: TreeNode[] = [];
    searchResults: Map<string, SearchTreeRow[]> | null = null;
    selectedPath: string | null = null;
    selectedKey: string | null = null;
    selectedNotes: { key: string; note: NoteRef }[] = [];
    renamingKey: string | null = null;
    revealRevision = 0;
    scrollToSelection = true;
    private selectionAnchorKey: string | null = null;
    private selectionGroupId: string | null = null;
    private pendingMovedSelection: { key: string; path: string } | null = null;
    private revealCycle: {
        path: string;
        key: string;
        searchResults: TreeStore['searchResults'];
    } | null = null;
    focusedKey: string | null = null;
    expanded = new ObservableSet<string>(() => this.notify());
    searchCollapsed = new ObservableSet<string>(() => this.notify());
    dragging: {
        notes: NoteRef[];
        primary: NoteRef;
    } | null = null;
    private listeners = new Set<() => void>();
    private revision = 0;

    constructor() {
        return new Proxy(this, {
            set: (target, property, value) => {
                const changed = Reflect.get(target, property) !== value;
                const result = Reflect.set(target, property, value);
                if (changed && property === 'searchResults')
                    target.revealCycle = null;
                if (
                    changed &&
                    typeof property === 'string' &&
                    ![
                        'revision',
                        'selectionAnchorKey',
                        'selectionGroupId',
                        'revealCycle',
                    ].includes(property)
                ) {
                    target.notify();
                }
                return result;
            },
        });
    }

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    getSnapshot = (): number => this.revision;

    private notify(): void {
        this.revision++;
        for (const listener of this.listeners) listener();
    }

    selectNote(key: string, note: NoteRef): void {
        if (this.selectedPath !== note.file.path || this.selectedKey !== key) {
            this.scrollToSelection = true;
            this.resetRevealCycle();
        }
        this.pendingMovedSelection = null;
        this.selectedPath = note.file.path;
        this.selectedKey = key;
        this.selectedNotes = [{ key, note }];
        this.selectionAnchorKey = key;
        this.selectionGroupId = note.groupId;
    }

    selectMovedNote(key: string, note: NoteRef): void {
        this.selectNote(key, note);
        this.scrollToSelection = this.autoReveal;
        this.pendingMovedSelection = { key, path: note.file.path };
    }

    selectReparentedNote(
        file: TFile,
        parent: TFile,
        groupId: string,
        sourceKey: string,
    ): void {
        const root = this.roots.find(
            (candidate) => candidate.key === `group:${groupId}`,
        );
        if (!root) return;
        const matches: TreeNode[] = [];
        const visit = (candidate: TreeNode) => {
            if (
                candidate.kind === 'file' &&
                candidate.file.path === parent.path
            )
                matches.push(candidate);
            for (const child of candidate.children) visit(child);
        };
        visit(root);
        const commonPrefix = (key: string) => {
            let index = 0;
            while (index < key.length && key[index] === sourceKey[index])
                index++;
            return index;
        };
        matches.sort(
            (left, right) => commonPrefix(right.key) - commonPrefix(left.key),
        );
        const destination = matches[0];
        if (!destination) return;
        if (this.autoReveal) {
            if (this.searchResults)
                this.searchCollapsed.delete(destination.key);
            else this.expanded.add(destination.key);
        }
        this.selectMovedNote(`${destination.key}/${file.path}`, {
            file,
            parent,
            groupId,
        });
        this.reveal(file.path, undefined, this.autoReveal);
    }

    selectRange(targetKey: string, groupId: string): void {
        this.pendingMovedSelection = null;
        if (this.searchResults) {
            const visibleNotes = this.visibleSearchRows(groupId).map(
                ({ node, parent }) => ({
                    key: node.key,
                    note: { file: node.file, parent, groupId },
                }),
            );
            this.selectVisibleRange(targetKey, groupId, visibleNotes);
            return;
        }

        const root = this.roots.find(
            (node) => node.kind === 'group' && node.group.id === groupId,
        );
        if (!root || root.kind !== 'group') return;

        const visibleNotes: { key: string; note: NoteRef }[] = [];
        const visit = (node: TreeNode, parent: TFile | null) => {
            if (node.kind === 'group') {
                for (const child of node.children) visit(child, parent);
                return;
            }

            visibleNotes.push({
                key: node.key,
                note: { file: node.file, parent, groupId },
            });
            if (this.expanded.has(node.key)) {
                for (const child of node.children) visit(child, node.file);
            }
        };
        visit(root, null);

        this.selectVisibleRange(targetKey, groupId, visibleNotes);
    }

    private visibleSearchRows(groupId: string): SearchTreeRow[] {
        const root = this.roots.find(
            (node) => node.kind === 'group' && node.group.id === groupId,
        );
        if (!root) return [];
        const rows = new Map(
            (this.searchResults?.get(groupId) ?? []).map((row) => [
                row.node.key,
                row,
            ]),
        );
        const visible: SearchTreeRow[] = [];
        const visit = (node: TreeNode) => {
            if (node.kind === 'file') {
                const row = rows.get(node.key);
                if (!row) return;
                visible.push(row);
            }
            if (!this.searchCollapsed.has(node.key))
                for (const child of node.children) visit(child);
        };
        visit(root);
        return visible;
    }

    searchExpandableKeys(): string[] {
        const keys: string[] = [];
        for (const root of this.roots) {
            if (root.kind !== 'group') continue;
            const rows = this.searchResults?.get(root.group.id) ?? [];
            if (!rows.length) continue;
            keys.push(root.key);
            const included = new Set(rows.map(({ node }) => node.key));
            for (const { node } of rows)
                if (node.children.some((child) => included.has(child.key)))
                    keys.push(node.key);
        }
        return keys;
    }

    private selectVisibleRange(
        targetKey: string,
        groupId: string,
        visibleNotes: { key: string; note: NoteRef }[],
    ): void {
        const targetIndex = visibleNotes.findIndex(
            (entry) => entry.key === targetKey,
        );
        if (targetIndex < 0) return;
        const anchorIndex =
            this.selectionGroupId === groupId
                ? visibleNotes.findIndex(
                      (entry) => entry.key === this.selectionAnchorKey,
                  )
                : -1;
        const start =
            anchorIndex < 0 ? targetIndex : Math.min(anchorIndex, targetIndex);
        const end =
            anchorIndex < 0 ? targetIndex : Math.max(anchorIndex, targetIndex);

        this.selectedNotes = visibleNotes.slice(start, end + 1);
        this.focusedKey = targetKey;
        if (anchorIndex < 0) {
            this.selectionAnchorKey = targetKey;
            this.selectionGroupId = groupId;
        }
    }

    resetRevealCycle(): void {
        this.revealCycle = null;
    }

    revealNext(path: string): void {
        const treeMatches = this.roots.flatMap((root) =>
            findMatches(root, path, []).map(({ node }) => node.key),
        );
        const treeMatchKeys = new Set(treeMatches);
        const matches = this.searchResults
            ? this.roots.flatMap((root) =>
                  root.kind === 'group'
                      ? this.visibleSearchRows(root.group.id)
                            .filter(
                                ({ node }) =>
                                    node.kind === 'file' &&
                                    node.file.path === path &&
                                    treeMatchKeys.has(node.key),
                            )
                            .map(({ node }) => node.key)
                      : [],
              )
            : treeMatches;
        if (!matches.length) return;

        const cycle = this.revealCycle;
        const continuing =
            cycle?.path === path &&
            cycle.key === this.selectedKey &&
            this.selectedPath === path &&
            cycle.searchResults === this.searchResults &&
            matches.includes(cycle.key);
        const focusedRoot = this.roots.find(
            (root) =>
                root.kind === 'group' &&
                (this.focusedKey === root.key ||
                    this.focusedKey?.startsWith(`${root.key}/`)) &&
                this.expanded.has(root.key),
        );
        const current =
            (this.selectedPath === path &&
            matches.includes(this.selectedKey ?? '')
                ? this.selectedKey
                : null) ??
            (matches.includes(this.focusedKey ?? '')
                ? this.focusedKey
                : null) ??
            matches.find((key) => key.startsWith(`${focusedRoot?.key}/`)) ??
            matches[0]!;
        const key = continuing
            ? matches[(matches.indexOf(cycle.key) + 1) % matches.length]!
            : current;
        this.pendingMovedSelection = null;
        this.reveal(path, key);
        this.revealCycle = { path, key, searchResults: this.searchResults };
    }

    reveal(path: string, preferredKey?: string, follow = true): void {
        this.scrollToSelection = follow;
        this.revealRevision++;
        const previousKey =
            this.selectedPath === path ? this.selectedKey : null;
        if (this.pendingMovedSelection?.path !== path)
            this.pendingMovedSelection = null;
        this.selectedPath = path || null;
        this.selectedKey = null;
        this.selectedNotes = [];
        const focusedRoot = this.roots.find(
            (root) =>
                root.kind === 'group' &&
                (this.focusedKey === root.key ||
                    this.focusedKey?.startsWith(`${root.key}/`)) &&
                this.expanded.has(root.key),
        );
        const matches = this.roots.flatMap((root) =>
            findMatches(root, path, []),
        );
        const searchKeys = this.searchResults
            ? new Set(
                  [...this.searchResults.values()].flatMap((rows) =>
                      rows.map(({ node }) => node.key),
                  ),
              )
            : null;
        const searchMatches = searchKeys
            ? matches.filter(({ node }) => searchKeys.has(node.key))
            : [];
        const selectableMatches = searchMatches.length
            ? searchMatches
            : matches;
        const pending = this.pendingMovedSelection;
        const pendingMatch =
            pending && matches.find((match) => match.node.key === pending.key);
        if (pending && !pendingMatch) {
            this.selectedKey = pending.key;
            if (
                this.revealCycle?.path !== path ||
                this.revealCycle.key !== pending.key
            )
                this.resetRevealCycle();
            return;
        }
        if (pendingMatch) {
            this.pendingMovedSelection = null;
            this.focusedKey = pendingMatch.node.key;
        }
        const previousMatch = selectableMatches.find(
            (match) => match.node.key === previousKey,
        );
        const focusedMatch = selectableMatches.find(
            (match) =>
                match.node.key === this.focusedKey &&
                match.node.kind === 'file' &&
                match.node.file.path === path,
        );
        const focusedMatches = focusedRoot
            ? selectableMatches.filter(({ node }) =>
                  node.key.startsWith(`${focusedRoot.key}/`),
              )
            : [];
        const match =
            matches.find((candidate) => candidate.node.key === preferredKey) ||
            pendingMatch ||
            previousMatch ||
            focusedMatch ||
            focusedMatches[0] ||
            selectableMatches[0];
        if (match) {
            this.selectedKey = match.node.key;
            const root = this.roots.find(
                (candidate) =>
                    candidate.kind === 'group' &&
                    match.node.key.startsWith(`${candidate.key}/`),
            );
            this.selectionAnchorKey = match.node.key;
            this.selectionGroupId =
                root?.kind === 'group' ? root.group.id : null;
        }
        if (follow)
            for (const found of matches) {
                if (searchKeys) {
                    if (searchKeys.has(found.node.key))
                        for (const key of found.ancestors)
                            this.searchCollapsed.delete(key);
                } else {
                    for (const key of found.ancestors) this.expanded.add(key);
                }
            }
        const containsFocus = (node: TreeNode): boolean =>
            node.key === this.focusedKey || node.children.some(containsFocus);
        if (!this.roots.some(containsFocus)) {
            this.focusedKey = this.selectedKey ?? this.roots[0]?.key ?? null;
        }
        if (
            this.revealCycle?.path !== path ||
            this.revealCycle.key !== this.selectedKey
        )
            this.resetRevealCycle();
    }
}
