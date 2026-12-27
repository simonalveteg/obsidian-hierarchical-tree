import type { TFile } from 'obsidian';
import type { NoteRef } from '../core/notes';
import type { TreeNode } from '../core/tree';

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
}

export class TreeStore {
    autoReveal = true;
    roots: TreeNode[] = [];
    searchResults: Map<
        string,
        { node: TreeNode; parent: TFile | null }[]
    > | null = null;
    selectedPath: string | null = null;
    selectedKey: string | null = null;
    selectedNotes: { key: string; note: NoteRef }[] = [];
    private selectionAnchorKey: string | null = null;
    private selectionGroupId: string | null = null;
    focusedKey: string | null = null;
    expanded = new ObservableSet<string>(() => this.notify());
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
                if (
                    changed &&
                    typeof property === 'string' &&
                    ![
                        'revision',
                        'selectionAnchorKey',
                        'selectionGroupId',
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
        this.selectedPath = note.file.path;
        this.selectedKey = key;
        this.selectedNotes = [{ key, note }];
        this.selectionAnchorKey = key;
        this.selectionGroupId = note.groupId;
    }

    selectRange(targetKey: string, groupId: string): void {
        const searchResults = this.searchResults?.get(groupId);
        if (searchResults) {
            const visibleNotes = searchResults.flatMap(({ node, parent }) =>
                node.kind === 'file'
                    ? [
                          {
                              key: node.key,
                              note: { file: node.file, parent, groupId },
                          },
                      ]
                    : [],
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
        this.selectedPath = visibleNotes[targetIndex]!.note.file.path;
        this.selectedKey = targetKey;
        this.focusedKey = targetKey;
        if (anchorIndex < 0) {
            this.selectionAnchorKey = targetKey;
            this.selectionGroupId = groupId;
        }
    }

    reveal(path: string): void {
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
        function findMatches(
            node: TreeNode,
            ancestors: string[],
        ): { node: TreeNode; ancestors: string[] }[] {
            if (node.kind === 'file' && node.file.path === path) {
                return [{ node, ancestors }];
            }
            const matches: { node: TreeNode; ancestors: string[] }[] = [];
            for (const child of node.children) {
                matches.push(...findMatches(child, [...ancestors, node.key]));
            }
            return matches;
        }
        const matches = this.roots.flatMap((root) => findMatches(root, []));
        const focusedMatch = matches.find(
            (match) =>
                match.node.key === this.focusedKey &&
                match.node.kind === 'file' &&
                match.node.file.path === path,
        );
        const focusedMatches = focusedRoot ? findMatches(focusedRoot, []) : [];
        const match = focusedMatch ?? focusedMatches[0] ?? matches[0];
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
        for (const found of matches) {
            for (const key of found.ancestors) this.expanded.add(key);
        }
        const containsFocus = (node: TreeNode): boolean =>
            node.key === this.focusedKey || node.children.some(containsFocus);
        if (!this.roots.some(containsFocus)) {
            this.focusedKey = this.selectedKey ?? this.roots[0]?.key ?? null;
        }
    }
}
