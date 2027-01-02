import {
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
    type CSSProperties,
    type DragEvent,
    type MouseEvent as ReactMouseEvent,
} from 'react';
import { Platform, setIcon, type TFile } from 'obsidian';
import {
    hotkeysCoreFeature,
    syncDataLoaderFeature,
    type ItemInstance,
} from '@headless-tree/core';
import { useTree } from '@headless-tree/react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { nodeLabel, type TreeNode } from '../core/tree';
import type { NoteRef } from '../core/notes';
import type { TreeStore } from './store';

const ROW_HEIGHT = 28;

export interface TreeActions {
    onOpen: (file: TFile, newTab?: boolean) => void;
    onRename: (node: TreeNode, name: string) => Promise<boolean>;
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
    matched?: boolean;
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
            const included = new Set(searchRows.map(({ node }) => node.key));
            index.set(root.key, {
                node: root,
                parent: null,
                children: root.children
                    .filter((child) => included.has(child.key))
                    .map((child) => child.key),
            });
            for (const { node, parent, matched } of searchRows)
                index.set(node.key, {
                    node,
                    parent,
                    matched,
                    children: node.children
                        .filter((child) => included.has(child.key))
                        .map((child) => child.key),
                });
        } else visit(root, null);
        return index;
    }, [root, searching, store.searchResults, groupId]);
    const expandedKey = JSON.stringify([...store.expanded]);
    const searchCollapsedKey = JSON.stringify([...store.searchCollapsed]);
    const expandedItems = useMemo(() => {
        if (searching) {
            const collapsed = new Set(
                JSON.parse(searchCollapsedKey) as string[],
            );
            return [...entries.values()]
                .filter(
                    (entry) =>
                        (entry.node.kind === 'group' ||
                            entry.children.length > 0) &&
                        !collapsed.has(entry.node.key),
                )
                .map((entry) => entry.node.key);
        }
        const expanded = JSON.parse(expandedKey) as string[];
        return expanded;
    }, [expandedKey, searchCollapsedKey, entries, searching]);
    const container = useRef<HTMLDivElement>(null);
    const virtualizerRef = useRef<ReturnType<
        typeof useVirtualizer<HTMLElement, Element>
    > | null>(null);
    const itemIndexesRef = useRef<Map<string, number>>(new Map());
    const [scrollMargin, setScrollMargin] = useState(0);
    const tree = useTree<Entry>({
        rootItemId: syntheticRoot,
        state: { expandedItems, focusedItem: store.focusedKey },
        setExpandedItems: (value) => {
            const next =
                typeof value === 'function' ? value(expandedItems) : value;
            if (searching) {
                const nextKeys = new Set(next);
                const collapsed = new Set(store.searchCollapsed);
                for (const entry of entries.values()) {
                    if (entry.node.kind !== 'group' && !entry.children.length)
                        continue;
                    if (nextKeys.has(entry.node.key))
                        collapsed.delete(entry.node.key);
                    else collapsed.add(entry.node.key);
                }
                store.searchCollapsed.replace(collapsed);
                return;
            }
            for (const key of [...store.expanded])
                if (!next.includes(key)) store.expanded.delete(key);
            for (const key of next) store.expanded.add(key);
        },
        setFocusedItem: (value) => {
            store.focusedKey =
                typeof value === 'function' ? value(store.focusedKey) : value;
        },
        scrollToItem: (item) => {
            const index = itemIndexesRef.current.get(item.getId());
            if (index !== undefined)
                virtualizerRef.current?.scrollToIndex(index, { align: 'auto' });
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
    useEffect(() => {
        tree.rebuildTree();
    }, [tree, entries]);
    useLayoutEffect(() => {
        const scrollable = container.current?.parentElement;
        const updateOffset = () => {
            const element = container.current;
            const viewport = element?.parentElement;
            if (!element || !viewport) return;
            const next =
                element.getBoundingClientRect().top -
                viewport.getBoundingClientRect().top +
                viewport.scrollTop;
            setScrollMargin((current) => (current === next ? current : next));
        };
        updateOffset();
        if (!scrollable) return;
        const observer = new MutationObserver(updateOffset);
        observer.observe(scrollable, {
            attributes: true,
            attributeFilter: ['style'],
            childList: true,
            subtree: true,
        });
        return () => observer.disconnect();
    }, []);
    const items = tree.getItems().filter((item) => entries.has(item.getId()));
    const itemIndexes = new Map(
        items.map((item, index) => [item.getId(), index]),
    );
    itemIndexesRef.current = itemIndexes;
    const emptyGroup =
        root.kind === 'group' &&
        entries.get(root.key)?.children.length === 0 &&
        store.expanded.has(root.key) &&
        !searching;
    const subtreeEndIndexes = new Map(
        items.map((item, index) => [item.getId(), index]),
    );
    for (let index = 0; index < items.length; index++) {
        let parentId = items[index]!.getItemMeta().parentId;
        while (itemIndexes.has(parentId)) {
            subtreeEndIndexes.set(parentId, index);
            const parentIndex = itemIndexes.get(parentId)!;
            parentId = items[parentIndex]!.getItemMeta().parentId;
        }
    }
    if (emptyGroup) subtreeEndIndexes.set(root.key, items.length);
    const rangeExtractor = (
        range: Parameters<typeof defaultRangeExtractor>[0],
    ) => {
        const indexes = new Set(defaultRangeExtractor(range));
        const renameIndex =
            store.renamingKey === null
                ? undefined
                : itemIndexes.get(store.renamingKey);
        if (renameIndex !== undefined) indexes.add(renameIndex);
        for (const index of [...indexes]) {
            if (index >= items.length) continue;
            const item = items[index];
            if (!item) continue;
            let parentId = item.getItemMeta().parentId;
            while (itemIndexes.has(parentId)) {
                const parentIndex = itemIndexes.get(parentId)!;
                indexes.add(parentIndex);
                parentId = items[parentIndex]!.getItemMeta().parentId;
            }
        }
        return [...indexes].sort((left, right) => left - right);
    };
    const virtualizer = useVirtualizer({
        count: items.length + Number(emptyGroup),
        getScrollElement: () => container.current?.parentElement ?? null,
        estimateSize: () => ROW_HEIGHT,
        initialRect: {
            height: container.current?.parentElement?.clientHeight || 400,
            width: container.current?.parentElement?.clientWidth || 320,
        },
        getItemKey: (index) => items[index]?.getId() ?? `${root.key}:empty`,
        overscan: 8,
        rangeExtractor,
        scrollMargin,
    });
    virtualizerRef.current = virtualizer;
    useEffect(() => {
        const element = container.current;
        const viewport = element?.parentElement;
        if (
            !store.scrollToSelection ||
            !store.selectedKey ||
            !element ||
            !viewport
        )
            return;
        const index = itemIndexes.get(store.selectedKey);
        if (index === undefined) return;
        const groupTop =
            element.getBoundingClientRect().top -
            viewport.getBoundingClientRect().top +
            viewport.scrollTop;
        viewport.scrollTo({
            top:
                groupTop +
                index * ROW_HEIGHT +
                (ROW_HEIGHT - viewport.clientHeight) / 2,
            behavior: 'auto',
        });
    }, [
        store.selectedKey,
        store.revealRevision,
        store.scrollToSelection,
        root,
        store.searchResults,
        virtualizer,
    ]);
    const containerProps = tree.getContainerProps(
        root.kind === 'group' ? root.group.label : 'Notes',
    );
    const registerContainer = containerProps.ref as (
        element: HTMLElement | null,
    ) => void;
    return (
        <div
            {...containerProps}
            ref={(element) => {
                container.current = element;
                registerContainer(element);
            }}
            className="note-tree"
            style={{
                height: virtualizer.getTotalSize(),
                flex: 'none',
                position: 'relative',
            }}
        >
            {virtualizer.getVirtualItems().map((virtualItem) => {
                if (virtualItem.index >= items.length)
                    return (
                        <div
                            key={`${root.key}:empty`}
                            className="note-tree-empty"
                            style={
                                {
                                    '--level': 1,
                                    position: 'absolute',
                                    insetInline: 0,
                                    height: ROW_HEIGHT,
                                    top: virtualItem.start - scrollMargin,
                                } as CSSProperties
                            }
                        >
                            {groupId === 'shortcuts'
                                ? 'No shortcuts yet'
                                : 'No matching notes'}
                        </div>
                    );
                const item = items[virtualItem.index];
                if (!item) return null;
                const entry = entries.get(item.getId())!;
                const endIndex = subtreeEndIndexes.get(item.getId())!;
                return (
                    <TreeRow
                        key={item.getId()}
                        item={item}
                        entry={entry}
                        store={store}
                        groupId={groupId}
                        actions={actions}
                        searching={searching}
                        style={{
                            position: 'absolute',
                            insetInline: 0,
                            top: virtualItem.start - scrollMargin,
                            height:
                                (endIndex - virtualItem.index + 1) * ROW_HEIGHT,
                            pointerEvents: 'none',
                        }}
                    />
                );
            })}
        </div>
    );
}

function RenameInput({
    node,
    store,
    actions,
}: {
    node: TreeNode;
    store: TreeStore;
    actions: TreeActions;
}) {
    const initialName = nodeLabel(node);
    const [name, setName] = useState(initialName);
    const input = useRef<HTMLInputElement>(null);
    const submitting = useRef(false);
    useEffect(() => {
        input.current?.focus();
        input.current?.select();
    }, []);
    const cancel = () => {
        if (!submitting.current && store.renamingKey === node.key)
            store.renamingKey = null;
    };
    const submit = async () => {
        if (submitting.current || store.renamingKey !== node.key) return;
        const next = name.trim();
        if (next === initialName) {
            cancel();
            return;
        }
        submitting.current = true;
        const success = await actions.onRename(node, next);
        submitting.current = false;
        if (store.renamingKey !== node.key) return;
        if (success) store.renamingKey = null;
        else input.current?.focus();
    };
    return (
        <input
            ref={input}
            className="note-tree-rename"
            aria-label={node.kind === 'group' ? 'Group name' : 'Note name'}
            value={name}
            onChange={(event) => setName(event.target.value)}
            onClick={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === 'Enter') {
                    event.preventDefault();
                    void submit();
                } else if (event.key === 'Escape') {
                    event.preventDefault();
                    cancel();
                }
            }}
            onBlur={() => void submit()}
        />
    );
}

function TreeRow({
    item,
    entry,
    store,
    groupId,
    actions,
    searching,
    style,
}: Props & {
    item: ItemInstance<Entry>;
    entry: Entry;
    searching: boolean;
    style: CSSProperties;
}) {
    const { node, parent } = entry;
    const file = node.kind === 'file' ? node.file : null;
    const dragAndDropEnabled = !Platform?.isMobile;
    const [dragOver, setDragOver] = useState<'move' | 'add' | null>(null);
    const itemProps = item.getProps();
    const expanded = item.isExpanded();
    const selected =
        file !== null &&
        (file.path === store.selectedPath ||
            store.selectedNotes.some((entry) => entry.key === node.key));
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
        } else toggle();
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
            if (searching) store.searchCollapsed.delete(node.key);
            else store.expanded.add(node.key);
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
            style={style}
            onClick={onClick}
            onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.stopPropagation();
                event.preventDefault();
                if (file) {
                    store.selectNote(node.key, { file, parent, groupId });
                    actions.onOpen(file);
                } else toggle();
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
            onDragStart={dragAndDropEnabled ? startDrag : undefined}
            onDragEnd={
                dragAndDropEnabled
                    ? (event) => {
                          event.stopPropagation();
                          store.dragging = null;
                      }
                    : undefined
            }
            onDragOver={dragAndDropEnabled ? over : undefined}
            onDragLeave={
                dragAndDropEnabled
                    ? (event) => {
                          event.stopPropagation();
                          if (
                              !event.currentTarget.contains(
                                  event.relatedTarget as Node | null,
                              )
                          )
                              setDragOver(null);
                      }
                    : undefined
            }
            onDrop={
                dragAndDropEnabled
                    ? (event) => {
                          void drop(event);
                      }
                    : undefined
            }
        >
            <div
                className={`note-tree-row${selected ? ' is-selected' : ''}${searching && file && !entry.matched ? ' is-search-context' : ''}${node.key === store.selectedKey ? ' is-reveal-target' : ''}${dragOver === 'move' ? ' note-tree-drop-target' : ''}${dragOver === 'add' ? ' note-tree-drop-target-add' : ''}`}
                style={
                    { '--level': level, pointerEvents: 'auto' } as CSSProperties
                }
                draggable={
                    store.renamingKey !== node.key &&
                    file !== null &&
                    file.extension === 'md' &&
                    dragAndDropEnabled
                }
            >
                {item.isFolder() ? (
                    <span
                        onClick={(event) => {
                            event.stopPropagation();
                            toggle();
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
                {store.renamingKey === node.key ? (
                    <RenameInput node={node} store={store} actions={actions} />
                ) : (
                    <span
                        className={`note-tree-name${level === 0 ? ' is-bold' : ''}`}
                    >
                        {nodeLabel(node)}
                    </span>
                )}
                {node.kind === 'file' && node.pinned && (
                    <span title="Pinned" aria-label="Pinned">
                        <Icon name="pin" className="note-tree-icon" />
                    </span>
                )}
                <span className="note-tree-count" aria-hidden="true">
                    {entry.children.length || ''}
                </span>
            </div>
        </div>
    );
}
