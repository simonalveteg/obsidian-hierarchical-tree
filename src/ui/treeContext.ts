import type { TFile } from 'obsidian';
import type { NoteRef } from '../core/notes';
import type { TreeNode } from '../core/tree';
import type { TreeStore } from './store.svelte';

export interface TreeContext {
    store: TreeStore;
    groupId: string;
    onOpen: (file: TFile, newTab?: boolean) => void;
    onContextMenu: (
        node: TreeNode,
        parent: TFile | null,
        event: MouseEvent,
    ) => void;
    prepareDrag: (candidates: NoteRef[]) => NoteRef[];
    canDrop: (
        candidates: NoteRef[],
        target: TFile,
        add: boolean,
    ) => boolean;
    tryDrop: (
        candidates: NoteRef[],
        target: TFile,
        add: boolean,
    ) => Promise<boolean>;
}

export const TREE_CONTEXT = Symbol('note-tree-context');
