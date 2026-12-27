import {
    useEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
    type CSSProperties,
    type DragEvent,
    type MouseEvent as ReactMouseEvent,
    type ReactNode,
} from 'react';
import { setIcon, type TFile } from 'obsidian';
import {
    hotkeysCoreFeature,
    syncDataLoaderFeature,
    type ItemInstance,
} from '@headless-tree/core';
import { useTree } from '@headless-tree/react';
import { nodeLabel, type TreeNode } from '../core/tree';
import type { NoteRef } from '../core/notes';
import type { TreeStore } from './store';

export interface TreeActions {
    onOpen: (file: TFile, newTab?: boolean) => void;
    onContextMenu: (
        node: TreeNode,
        parent: TFile | null,
        event: MouseEvent,
        groupId: string,
    ) => void;
    prepareDrag: (candidates: NoteRef[]) => NoteRef[];
    canDrop: (candidates: NoteRef[], target: TFile, add: boolean) => boolean;
    tryDrop: (
        candidates: NoteRef[],
        target: TFile,
        add: boolean,
    ) => Promise<boolean>;
}

interface Entry {
    node: TreeNode;
    parent: TFile | null;
    children: string[];
}

interface Props {
    store: TreeStore;
    groupId: string;
    actions: TreeActions;
}

function Icon({ name, className }: { name: string; className: string }) {
    const ref = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        if (ref.current) setIcon(ref.current, name);
    }, [name]);
    return <span ref={ref} className={className} aria-hidden="true" />;
}

export default function Tree(props: Props) {
    useSyncExternalStore(props.store.subscribe, props.store.getSnapshot);
    const root = props.store.roots.find(
        (node) => node.key === `group:${props.groupId}`,
    );
    return root ? <GroupTree {...props} root={root} /> : null;
}

function GroupTree({
    store,
    groupId,
    actions,
    root,
}: Props & { root: TreeNode }) {
    const searchRows = store.searchResults?.get(groupId) ?? [];
    const searching = store.searchResults !== null;
    const syntheticRoot = `headless-root:${groupId}`;
    const entries = useMemo(() => {
        const index = new Map<string, Entry>();
        const visit = (node: TreeNode, parent: TFile | null) => {
            index.set(node.key, {
                node,
                parent,
                children: node.children.map((child) => child.key),
            });
            for (const child of node.children)
                visit(child, node.kind === 'file' ? node.file : parent);
        };
        if (searching) {
            index.set(root.key, {
                node: root,
                parent: null,
                children: searchRows.map(({ node }) => node.key),
            });
            for (const { node, parent } of searchRows)
                index.set(node.key, { node, parent, children: [] });
        } else visit(root, null);
        return index;
    }, [root, searching, store.searchResults, groupId]);
    const expandedKey = JSON.stringify([...store.expanded]);
    const expandedItems = useMemo(() => {
        const expanded = JSON.parse(expandedKey) as string[];
        if (searching && !expanded.includes(root.key)) expanded.push(root.key);
        return expanded;
    }, [expandedKey, searching, root.key]);
    const tree = useTree<Entry>({
        rootItemId: syntheticRoot,
        state: { expandedItems, focusedItem: store.focusedKey },
        setExpandedItems: (value) => {
            const next =
                typeof value === 'function'
                    ? value([...store.expanded])
                    : value;
            for (const key of [...store.expanded])
                if (!next.includes(key)) store.expanded.delete(key);
            for (const key of next)
                if (!(
                    searching &&
                    key === root.key &&
                    !store.expanded.has(key)
                ))
                    store.expanded.add(key);
        },
        setFocusedItem: (value) => {
            store.focusedKey =
                typeof value === 'function' ? value(store.focusedKey) : value;
        },
        getItemName: (item) => nodeLabel(item.getItemData().node),
        isItemFolder: (item) =>
            item.getItemData().node.kind === 'group' ||
            item.getItemData().children.length > 0,
        dataLoader: {
            getItem: (id) => entries.get(id)!,
            getChildren: (id) =>
                id === syntheticRoot
                    ? [root.key]
                    : (entries.get(id)?.children ?? []),
        },
        onPrimaryAction: (item) => {
            const entry = entries.get(item.getId());
            if (!entry) return;
            if (entry.node.kind === 'file') {
                store.selectNote(entry.node.key, {
                    file: entry.node.file,
                    parent: entry.parent,
                    groupId,
                });
                actions.onOpen(entry.node.file);
            }
        },
        features: [syncDataLoaderFeature, hotkeysCoreFeature],
    });
    const container = useRef<HTMLDivElement>(null);
    useEffect(() => {
        tree.rebuildTree();
    }, [tree, entries]);
    useEffect(() => {
        const row = container.current?.querySelector<HTMLElement>(
            '.note-tree-row.is-reveal-target',
        );
        const scrollable = container.current?.parentElement;
        if (!row || !scrollable) return;
        const rowRect = row.getBoundingClientRect();
        const boxRect = scrollable.getBoundingClientRect();
        const top = rowRect.top - boxRect.top + scrollable.scrollTop;
        scrollable.scrollTo({
            top:
                rowRect.height <= boxRect.height
                    ? top - boxRect.height / 2 + rowRect.height / 2
                    : top,
        });
    }, [store.selectedKey, root]);
    const containerProps = tree.getContainerProps(
        root.kind === 'group' ? root.group.label : 'Notes',
    );
    const registerContainer = containerProps.ref as (
        element: HTMLElement | null,
    ) => void;
    const childrenByParent = new Map<string, ItemInstance<Entry>[]>();
    for (const item of tree.getItems()) {
        if (!entries.has(item.getId())) continue;
        const parentId = item.getItemMeta().parentId;
        const siblings = childrenByParent.get(parentId) ?? [];
        siblings.push(item);
        childrenByParent.set(parentId, siblings);
    }
    const renderItems = (parentId: string): ReactNode =>
        childrenByParent.get(parentId)?.map((item) => {
            const entry = entries.get(item.getId())!;
            return (
                <TreeRow
                    key={item.getId()}
                    item={item}
                    entry={entry}
                    store={store}
                    groupId={groupId}
                    actions={actions}
                    searching={searching}
                >
                    {renderItems(item.getId())}
                </TreeRow>
            );
        });
    return (
        <div
            {...containerProps}
            ref={(element) => {
                container.current = element;
                registerContainer(element);
            }}
            className="note-tree"
        >
            {renderItems(syntheticRoot)}
        </div>
    );
}

function TreeRow({
    item,
    entry,
    store,
    groupId,
    actions,
    searching,
    children,
}: Props & {
    item: ItemInstance<Entry>;
    entry: Entry;
    searching: boolean;
    children: ReactNode;
}) {
    const { node, parent } = entry;
    const file = node.kind === 'file' ? node.file : null;
    const [dragOver, setDragOver] = useState<'move' | 'add' | null>(null);
    const itemProps = item.getProps();
    const expanded = item.isExpanded();
    const selected =
        file !== null &&
        (store.selectedNotes.some((entry) => entry.key === node.key) ||
            (store.selectedNotes.length === 0 &&
                (store.selectedKey
                    ? node.key === store.selectedKey
                    : file.path === store.selectedPath)));
    const level = item.getItemMeta().level;
    const toggle = () => {
        if (expanded) item.collapse();
        else item.expand();
    };
    const onClick = (event: ReactMouseEvent<HTMLDivElement>) => {
        event.stopPropagation();
        item.setFocused();
        if (file && event.shiftKey) store.selectRange(node.key, groupId);
        else if (file) {
            store.selectNote(node.key, { file, parent, groupId });
            actions.onOpen(file, event.ctrlKey || event.metaKey);
        } else if (!searching) toggle();
    };
    const startDrag = (event: DragEvent<HTMLDivElement>) => {
        event.stopPropagation();
        if (!file) return;
        const primary = { file, parent, groupId };
        const isSelected = store.selectedNotes.some(
            (entry) => entry.key === node.key,
        );
        const candidates =
            isSelected && store.selectedNotes.length > 1
                ? [primary, ...store.selectedNotes.map((entry) => entry.note)]
                : [primary];
        store.dragging = { notes: actions.prepareDrag(candidates), primary };
        event.dataTransfer.effectAllowed = 'copyMove';
        event.dataTransfer.setData('text/plain', file.path);
    };
    const over = (event: DragEvent<HTMLDivElement>) => {
        event.stopPropagation();
        const add = event.ctrlKey || event.metaKey;
        if (
            !file ||
            !store.dragging ||
            !actions.canDrop(store.dragging.notes, file, add)
        ) {
            setDragOver(null);
            return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = add ? 'copy' : 'move';
        setDragOver(add ? 'add' : 'move');
    };
    const drop = async (event: DragEvent<HTMLDivElement>) => {
        event.stopPropagation();
        event.preventDefault();
        const add = event.ctrlKey || event.metaKey;
        const dragging = store.dragging;
        setDragOver(null);
        store.dragging = null;
        if (
            file &&
            dragging &&
            (await actions.tryDrop(dragging.notes, file, add))
        ) {
            store.expanded.add(node.key);
            if (
                dragging.notes.some(
                    (note) => note.file.path === dragging.primary.file.path,
                )
            ) {
                store.selectMovedNote(
                    `${node.key}/${dragging.primary.file.path}`,
                    {
                        file: dragging.primary.file,
                        parent: file,
                        groupId,
                    },
                );
            }
            actions.onOpen(dragging.primary.file);
        }
    };
    return (
        <div
            {...itemProps}
            className="note-tree-item"
            data-key={node.key}
            aria-selected={selected}
            onClick={onClick}
            onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.stopPropagation();
                event.preventDefault();
                if (file) {
                    store.selectNote(node.key, { file, parent, groupId });
                    actions.onOpen(file);
                } else if (!searching) toggle();
            }}
            onFocus={(event) => {
                event.stopPropagation();
                store.focusedKey = node.key;
            }}
            onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (
                    file &&
                    !(
                        store.selectedNotes.length > 1 &&
                        store.selectedNotes.some(
                            (entry) => entry.key === node.key,
                        )
                    )
                )
                    store.selectNote(node.key, { file, parent, groupId });
                actions.onContextMenu(node, parent, event.nativeEvent, groupId);
            }}
            onDragStart={startDrag}
            onDragEnd={(event) => {
                event.stopPropagation();
                store.dragging = null;
            }}
            onDragOver={over}
            onDragLeave={(event) => {
                event.stopPropagation();
                if (
                    !event.currentTarget.contains(
                        event.relatedTarget as Node | null,
                    )
                )
                    setDragOver(null);
            }}
            onDrop={(event) => {
                void drop(event);
            }}
        >
            <div
                className={`note-tree-row${selected ? ' is-selected' : ''}${node.key === store.selectedKey ? ' is-reveal-target' : ''}${dragOver === 'move' ? ' note-tree-drop-target' : ''}${dragOver === 'add' ? ' note-tree-drop-target-add' : ''}`}
                style={{ '--level': level } as CSSProperties}
                draggable={file !== null}
            >
                {item.isFolder() ? (
                    <span
                        onClick={(event) => {
                            event.stopPropagation();
                            if (!searching) toggle();
                        }}
                    >
                        <Icon
                            name="chevron-right"
                            className={`note-tree-chevron note-tree-icon${expanded ? ' is-expanded' : ''}`}
                        />
                    </span>
                ) : (
                    <span className="note-tree-chevron note-tree-icon" />
                )}
                {node.icon && (
                    <Icon
                        name={node.icon}
                        className="note-tree-user-icon note-tree-icon"
                    />
                )}
                <span
                    className={`note-tree-name${level === 0 ? ' is-bold' : ''}`}
                >
                    {nodeLabel(node)}
                </span>
                <span className="note-tree-count" aria-hidden="true">
                    {entry.children.length || ''}
                </span>
            </div>
            {node.kind === 'group' &&
                entry.children.length === 0 &&
                expanded &&
                !searching && (
                    <div
                        className="note-tree-empty"
                        style={{ '--level': level + 1 } as CSSProperties}
                    >
                        No matching notes
                    </div>
                )}
            {children && <div role="group">{children}</div>}
        </div>
    );
}
