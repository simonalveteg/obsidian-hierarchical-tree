import {
    ItemView,
    WorkspaceLeaf,
    TFile,
    Notice,
    debounce,
    getAllTags,
    getLinkpath,
} from 'obsidian';
import { createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
    buildParentIndex,
    findOrphanPaths,
    type NoteRef,
    type ParentIndex,
} from '../core/notes';
import { buildRoots, collectFiles, type TreeNode } from '../core/tree';
import { folderMovePreview } from '../core/folderMovePreview';
import { isNoteHidden } from '../core/exclusions';
import { canDrop, topLevelNotes, tryDrop } from '../actions/reparent';
import { ActionSource, type Env } from '../actions/selection';
import type { NoteHierarchySettings } from '../settings';
import { createGroups, type GroupSet, type TreeGroup } from '../core/groups';
import { TreeStore } from './store';
import {
    showGroupSortMenu,
    showMenu,
    targetSortMenuItems,
    type SortControls,
} from './menu';
import { IconModal } from './IconModal';
import { pickNote } from './filePicker';
import { confirmModal } from './ConfirmModal';
import { copyNotePath, showInSystemExplorer } from '../actions/noteActions';
import { describeNotes } from '../actions/notices';
import type { Change } from '../core/history';
import { recordAction } from './actionNotice';
import { frontmatterIcon } from './icons';
import { resolveRuleIcon } from '../core/iconRules';
import { createTreeToolbar } from './toolbar';
import { type SortId } from '../core/sorting';
import Tree from './Tree';
import { observeStickyHeaders } from './stickyHeaders';
import type { BasesQueries } from '../core/basesQueries';
import {
    matchesSearchQuery,
    matchesSearchGroup,
    groupSearchValue,
    parseSearchQuery,
    searchQueryNeedsContent,
} from '../core/search';
import { buildSearchTree, type SearchTreeRow } from '../core/searchTree';

export const VIEW_TYPE_NOTE_TREE = 'note-tree-view';

function sameSearchResults(
    previous: Map<string, SearchTreeRow[]> | null,
    current: Map<string, SearchTreeRow[]>,
): boolean {
    if (!previous || previous.size !== current.size) return false;
    for (const [groupId, rows] of current) {
        const oldRows = previous.get(groupId);
        if (!oldRows || oldRows.length !== rows.length) return false;
        for (let index = 0; index < rows.length; index++) {
            const oldRow = oldRows[index]!;
            const row = rows[index]!;
            if (
                oldRow.node !== row.node ||
                oldRow.parent !== row.parent ||
                oldRow.matched !== row.matched
            )
                return false;
        }
    }
    return true;
}

export class NoteTreeView extends ItemView {
    private readonly store = new TreeStore();
    private groups: GroupSet;
    private reactRoot: Root | null = null;
    private parentIndex: ParentIndex = new Map();
    private signatures = new Map<string, string>();
    private activeFile: TFile | null = null;
    private activeParentPaths: string[] = [];
    private activeParentSnapshotReady = false;
    private searchQuery = '';
    private searchRequestId = 0;
    private searchTimer: number | null = null;
    private searchCache = new Map<string, string>();
    private toolbarDestroy: (() => void) | null = null;
    private stickyHeadersDestroy: (() => void) | null = null;
    private searchStatus: HTMLElement | null = null;
    private mountedGroupIds: string[] = [];
    private remountTrees: (() => Promise<void>) | null = null;
    private autoRevealSave: Promise<void> = Promise.resolve();
    private rebuild = debounce(
        () => {
            this.refreshTrees();
            this.scheduleSearch();
        },
        300,
        true,
    );

    constructor(
        leaf: WorkspaceLeaf,
        private readonly settings: NoteHierarchySettings,
        private readonly saveSettings: () => Promise<void>,
        private readonly openGroupSettings: (groupId: string) => void,
        private readonly queries: BasesQueries,
    ) {
        super(leaf);
        this.groups = createGroups(this.app, this.settings, this.queries);
        this.store.autoReveal = this.settings.autoReveal;
    }

    getViewType() {
        return VIEW_TYPE_NOTE_TREE;
    }

    getDisplayText() {
        return 'Note tree';
    }

    getIcon() {
        return 'list-tree';
    }

    refreshFromSettings() {
        this.groups = createGroups(this.app, this.settings, this.queries);
        const groupIds = this.treeGroups().map((group) => group.id);
        if (
            groupIds.length !== this.mountedGroupIds.length ||
            groupIds.some((id, index) => id !== this.mountedGroupIds[index])
        ) {
            this.mountedGroupIds = groupIds;
            void this.remountTrees?.();
        }
        this.refreshTrees();
        this.scheduleSearch();
    }

    private treeGroups(): TreeGroup[] {
        return [
            ...(this.groups.shortcuts ? [this.groups.shortcuts] : []),
            this.groups.vault,
            ...this.groups.custom,
        ];
    }

    private groupSettings(id: string): { sort?: SortId } | undefined {
        if (id === 'shortcuts') return this.settings.builtinGroups.shortcuts;
        if (id === 'vault') return this.settings.builtinGroups.vault;
        return this.settings.customGroups.find((g) => g.id === id);
    }

    private applySortChange() {
        this.groups = createGroups(this.app, this.settings, this.queries);
        void this.saveSettings();
        this.refreshTrees();
        new Notice('Sort order updated');
    }

    private readonly sortControls: SortControls = {
        getDefault: () => this.settings.defaultSort,
        targets: () =>
            this.treeGroups().map((g) => ({
                id: g.id,
                label: g.label,
                icon: g.icon,
                current: this.groupSettings(g.id)?.sort,
            })),
        setDefault: (id) => {
            this.settings.defaultSort = id;
            this.applySortChange();
        },
        setOverride: (groupId, id) => {
            const group = this.groupSettings(groupId);
            if (!group) {
                new Notice('Group is no longer available');
                return;
            }
            if (id === undefined) delete group.sort;
            else group.sort = id;
            this.applySortChange();
        },
    };

    async onOpen() {
        this.store.autoReveal = this.settings.autoReveal;
        this.contentEl.empty();
        this.register(
            this.queries.subscribe(() => {
                this.refreshTrees();
                this.scheduleSearch();
            }),
        );
        this.trackActiveFile(this.app.workspace.getActiveFile());
        this.store.selectedPath =
            this.app.workspace.getActiveFile()?.path ?? null;
        const toolbar = createTreeToolbar(
            this.app,
            this.contentEl,
            this.store,
            this.sortControls,
            (query, open) => this.handleSearchChange(query, open),
            (enabled) => this.setAutoReveal(enabled),
            () => this.searchableFiles(),
            () => this.treeGroups(),
        );
        this.toolbarDestroy = toolbar.destroy;
        this.searchStatus = this.contentEl.createDiv({
            cls: 'note-tree-search-status',
            attr: { 'aria-live': 'polite' },
        });
        const treeContainer = this.contentEl.createDiv({
            cls: 'note-tree-container',
        });
        this.stickyHeadersDestroy = observeStickyHeaders(treeContainer);
        const actions = {
            onOpen: (file: TFile, newTab = false) => {
                void this.app.workspace
                    .getLeaf(newTab ? 'tab' : false)
                    .openFile(file);
            },
            onContextMenu: (
                node: TreeNode,
                parent: TFile | null,
                event: MouseEvent,
                groupId: string,
            ) => {
                const env: Env = {
                    app: this.app,
                    source: ActionSource.Tree,
                    parentKey: this.settings.parentKey,
                    parentIndex: this.parentIndex,
                    ui: {
                        sortMenuItems: (id) => {
                            const target = this.sortControls
                                .targets()
                                .find((candidate) => candidate.id === id);
                            return target
                                ? targetSortMenuItems(target, this.sortControls)
                                : [];
                        },
                        confirm: (title, message, preview) =>
                            confirmModal(
                                this.app,
                                title,
                                message,
                                undefined,
                                undefined,
                                preview,
                            ),
                        copyPath: (file, format) =>
                            copyNotePath(
                                file,
                                format,
                                this.app,
                                (message) => new Notice(message),
                            ),
                        showInSystemExplorer: (file) =>
                            showInSystemExplorer(
                                file,
                                this.app,
                                (message) => new Notice(message),
                            ),
                        rename: () => {
                            this.store.renamingKey = node.key;
                        },
                        pickFiles: async () => {
                            const file = await pickNote(this.app);
                            return file ? [file] : [];
                        },
                        notice: (message) => new Notice(message),
                        prepareParentChange: (note, parent) =>
                            this.prepareParentChange(note, parent),
                        onReparented: (notes, target) => {
                            if (
                                node.kind !== 'file' ||
                                !notes.some((note) => note.file === node.file)
                            )
                                return;
                            if (
                                this.store.selectedKey !== node.key &&
                                this.store.selectedPath !== node.file.path
                            )
                                return;
                            this.store.selectReparentedNote(
                                node.file,
                                target,
                                groupId,
                                node.key,
                            );
                        },
                        manageIcon: (files, adjustSelection) =>
                            new IconModal(
                                this.app,
                                files,
                                adjustSelection,
                                undefined,
                                undefined,
                                this.settings.iconProperty,
                            ).open(),
                        showSortMenu: (id) =>
                            showGroupSortMenu(event, id, this.sortControls),
                        openGroupSettings: (id) => this.openGroupSettings(id),
                        searchGroup: (id) => {
                            const groups = this.treeGroups();
                            const group = groups.find(
                                (candidate) => candidate.id === id,
                            );
                            if (!group) return;
                            const value = groupSearchValue(group, groups);
                            const escaped = value
                                .replace(/\\/g, '\\\\')
                                .replace(/"/g, '\\"');
                            toolbar.openSearch(`group:"${escaped}" `);
                        },
                        pins: {
                            has: (file) =>
                                this.settings.pinnedNotes.includes(file.path),
                            set: (files, add) =>
                                this.setMembership('pinnedNotes', files, add),
                        },
                        ...(this.groups.shortcuts && {
                            shortcuts: {
                                has: (file: TFile) =>
                                    this.settings.shortcuts.includes(file.path),
                                set: (files: TFile[], add: boolean) =>
                                    this.setMembership('shortcuts', files, add),
                            },
                        }),
                    },
                };
                showMenu(
                    node,
                    parent,
                    event,
                    groupId,
                    env,
                    this.store.selectedNotes,
                );
            },
            onRename: async (node: TreeNode, name: string) => {
                try {
                    await this.renameNode(node, name);
                    return true;
                } catch (error) {
                    console.error('Renaming failed', error);
                    new Notice(
                        error instanceof Error
                            ? error.message
                            : 'Could not rename',
                    );
                    return false;
                }
            },
            prepareDrag: (candidates: NoteRef[]) =>
                topLevelNotes(this.parentIndex, candidates),
            canDrop: (candidates: NoteRef[], target: TFile, add: boolean) =>
                canDrop(this.parentIndex, candidates, target, add),
            tryDrop: async (
                candidates: NoteRef[],
                target: TFile,
                add: boolean,
            ) => {
                const targetFolder = target.parent?.path ?? '';
                const moveCandidates = add
                    ? candidates.filter(
                          (candidate) =>
                              (this.parentIndex.get(candidate.file.path)
                                  ?.length ?? 0) === 0,
                      )
                    : candidates;
                const hasNotesOutsideTargetFolder = moveCandidates.some(
                    (candidate) =>
                        (candidate.file.parent?.path ?? '') !== targetFolder,
                );
                const moveSelection =
                    (!add || moveCandidates.length > 0) &&
                    hasNotesOutsideTargetFolder &&
                    (await confirmModal(
                        this.app,
                        'Also move notes to parent folder?',
                        "The selected notes are currently in a different folder than their new parent. Do you want to move them to their parents' folder?",
                        undefined,
                        undefined,
                        folderMovePreview(
                            moveCandidates.map((candidate) => candidate.file),
                            target,
                        ),
                    ));
                const moveFiles =
                    moveSelection instanceof Set
                        ? moveSelection
                        : moveSelection
                          ? add
                              ? new Set(
                                    moveCandidates.map(
                                        (note) => note.file.path,
                                    ),
                                )
                              : true
                          : false;
                const changes: Change[] = [];
                return tryDrop(
                    this.app,
                    candidates,
                    target,
                    add,
                    this.settings.parentKey,
                    moveFiles,
                    (note, parent) => this.prepareParentChange(note, parent),
                    changes,
                ).then((success) => {
                    const notes = describeNotes(
                        candidates.map((candidate) => candidate.file.path),
                    );
                    const parent = describeNotes([target.path]);
                    recordAction(
                        this.app,
                        add
                            ? `Added parent ${parent} to ${notes}`
                            : `Changed parent of ${notes} to ${parent}`,
                        changes,
                    );
                    return success;
                });
            },
        };
        this.reactRoot = createRoot(treeContainer);
        const mountGroups = () => {
            this.reactRoot?.render(
                createElement(
                    Fragment,
                    null,
                    this.treeGroups().map((group) =>
                        createElement(Tree, {
                            key: group.id,
                            store: this.store,
                            groupId: group.id,
                            actions,
                        }),
                    ),
                ),
            );
        };
        this.mountedGroupIds = this.treeGroups().map((group) => group.id);
        this.remountTrees = async () => mountGroups();
        mountGroups();

        this.refreshTrees();
        this.registerEvent(
            this.app.metadataCache.on('changed', (file) =>
                this.handleMetadataChange(file),
            ),
        );
        this.registerEvent(
            this.app.metadataCache.on('resolved', () => this.rebuild()),
        );
        this.registerEvent(this.app.vault.on('create', () => this.rebuild()));
        this.registerEvent(
            this.app.vault.on('rename', (file, oldPath) => {
                const nextPaths = this.settings.shortcuts.map((path) =>
                    path === oldPath || path.startsWith(`${oldPath}/`)
                        ? `${file.path}${path.slice(oldPath.length)}`
                        : path,
                );
                if (
                    nextPaths.some(
                        (path, index) =>
                            path !== this.settings.shortcuts[index],
                    )
                ) {
                    this.settings.shortcuts = nextPaths;
                    void this.saveSettings().catch((error: unknown) => {
                        console.error(
                            'Could not save hierarchical notes shortcuts',
                            error,
                        );
                        new Notice(
                            'Could not save hierarchical notes shortcuts',
                        );
                    });
                }
                this.rebuild();
            }),
        );
        this.registerEvent(this.app.vault.on('delete', () => this.rebuild()));
        this.registerEvent(
            this.app.vault.on('modify', (file) => {
                if (!(file instanceof TFile)) return;
                if (file.extension !== 'md' && this.signatures.has(file.path))
                    this.rebuild();
                this.searchCache.delete(file.path);
                this.invalidateSearch();
                this.scheduleSearch();
            }),
        );
        this.registerEvent(
            this.app.workspace.on('file-open', (file) => {
                this.trackActiveFile(file);
                if (this.store.autoReveal) this.store.reveal(file?.path ?? '');
            }),
        );
    }

    private setAutoReveal(enabled: boolean): void {
        this.settings.autoReveal = enabled;
        this.autoRevealSave = this.autoRevealSave
            .then(() => this.saveSettings())
            .catch((error: unknown) => {
                console.error('Could not save auto-reveal setting', error);
                new Notice('Could not save auto-reveal setting');
            });
    }

    private async renameNode(node: TreeNode, name: string): Promise<void> {
        if (!name) throw new Error('Enter a name');
        if (node.kind === 'file') {
            const file = node.file;
            if (/[\\/]/.test(name) || name === '.' || name === '..')
                throw new Error('Enter a valid file name');
            const filename = file.extension === 'md' ? `${name}.md` : name;
            const folder = file.path.slice(0, file.path.lastIndexOf('/') + 1);
            const path = `${folder}${filename}`;
            const existing = this.app.vault.getAbstractFileByPath(path);
            if (existing && existing !== file)
                throw new Error(`A file already exists at ${path}`);
            await this.app.fileManager.renameFile(file, path);
            return;
        }
        const groupId = node.group.id;
        if (groupId === 'vault')
            throw new Error('The vault group cannot be renamed');
        const settings =
            groupId === 'shortcuts'
                ? this.settings.builtinGroups.shortcuts
                : this.settings.customGroups.find(
                      (candidate) => candidate.id === groupId,
                  );
        if (!settings) throw new Error('Group is no longer available');
        const previous = settings.label;
        settings.label = name;
        try {
            await this.saveSettings();
        } catch (error) {
            settings.label = previous;
            throw error;
        }
        const views = new Set<NoteTreeView>([this]);
        for (const leaf of this.app.workspace.getLeavesOfType(
            VIEW_TYPE_NOTE_TREE,
        ))
            if (leaf.view instanceof NoteTreeView) views.add(leaf.view);
        for (const view of views) view.refreshFromSettings();
    }

    async onClose() {
        this.searchRequestId++;
        if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
        this.searchTimer = null;
        this.searchCache.clear();
        this.toolbarDestroy?.();
        this.toolbarDestroy = null;
        this.stickyHeadersDestroy?.();
        this.stickyHeadersDestroy = null;
        this.searchStatus = null;
        this.remountTrees = null;
        this.reactRoot?.unmount();
        this.reactRoot = null;
        this.mountedGroupIds = [];
    }

    private metadataSignature(file: TFile): string {
        const cache = this.app.metadataCache.getFileCache(file);
        return JSON.stringify([
            cache?.frontmatter?.[this.settings.parentKey],
            cache?.frontmatter?.[this.settings.iconProperty],
            cache?.frontmatter,
            cache ? (getAllTags(cache) ?? []) : [],
            this.settings.createdDateProperty ? file.stat.ctime : null,
            this.settings.modifiedDateProperty ? file.stat.mtime : null,
        ]);
    }

    private refreshIfRelevant(file: TFile) {
        const signature = this.metadataSignature(file);
        if (this.signatures.get(file.path) !== signature) this.rebuild();
    }

    private trackActiveFile(file: TFile | null) {
        this.activeFile = file;
        this.activeParentPaths = file ? this.parentPaths(file) : [];
        this.activeParentSnapshotReady =
            file !== null && this.app.metadataCache.getFileCache(file) !== null;
    }

    private prepareParentChange(note: TFile, parent: TFile): () => void {
        if (
            this.activeFile?.path !== note.path ||
            !this.activeParentSnapshotReady
        )
            return () => {};

        const previousPaths = this.activeParentPaths;
        const expectedPaths = [
            ...new Set([...previousPaths, parent.path]),
        ].sort();
        this.activeParentPaths = expectedPaths;
        return () => {
            if (
                this.activeFile?.path === note.path &&
                this.activeParentPaths === expectedPaths
            )
                this.activeParentPaths = previousPaths;
        };
    }

    private parentPaths(file: TFile): string[] {
        const links =
            this.app.metadataCache.getFileCache(file)?.frontmatterLinks ?? [];
        return [
            ...new Set(
                links
                    .filter(
                        ({ key }) =>
                            key === this.settings.parentKey ||
                            key.startsWith(`${this.settings.parentKey}.`),
                    )
                    .map(({ link }) =>
                        this.app.metadataCache.getFirstLinkpathDest(
                            getLinkpath(link),
                            file.path,
                        ),
                    )
                    .filter(
                        (parent): parent is TFile => parent instanceof TFile,
                    )
                    .map((parent) => parent.path),
            ),
        ].sort();
    }

    private handleMetadataChange(file: TFile) {
        if (
            file === this.activeFile &&
            this.app.workspace.getActiveFile()?.path === file.path
        ) {
            const nextParentPaths = this.parentPaths(file);
            if (!this.activeParentSnapshotReady) {
                this.activeParentPaths = nextParentPaths;
                this.activeParentSnapshotReady = true;
            } else {
                const previousParentPaths = this.activeParentPaths;
                this.activeParentPaths = nextParentPaths;
                const addedParents = nextParentPaths.filter(
                    (path) => !previousParentPaths.includes(path),
                );
                if (addedParents.length === 1) {
                    const parent = this.app.vault.getAbstractFileByPath(
                        addedParents[0]!,
                    );
                    if (parent instanceof TFile)
                        void this.promptToMoveNote(file, parent);
                }
            }
        }
        this.refreshIfRelevant(file);
    }

    private async promptToMoveNote(file: TFile, parent: TFile) {
        const targetFolder = parent.parent?.path ?? '';
        const currentFolder = file.parent?.path ?? '';
        if (currentFolder === targetFolder) return;

        const newPath = targetFolder
            ? `${targetFolder}/${file.name}`
            : file.name;
        const currentFolderLabel = currentFolder || 'Vault root';
        const targetFolderLabel = targetFolder || 'Vault root';
        const confirmed = await confirmModal(
            this.app,
            'Move note to parent folder?',
            'Move this note to the folder containing its new parent?',
            'Keep current folder',
            'Move note',
            { from: currentFolderLabel, to: targetFolderLabel },
        );
        if (!confirmed) return;
        if (
            this.app.workspace.getActiveFile()?.path !== file.path ||
            !this.activeParentPaths.includes(parent.path)
        )
            return;

        const existing = this.app.vault.getAbstractFileByPath(newPath);
        if (existing && existing.path !== file.path) {
            new Notice(`A note already exists at ${newPath}`);
            return;
        }
        try {
            await this.app.fileManager.renameFile(file, newPath);
        } catch (error) {
            console.error('Moving note to parent folder failed', error);
            new Notice('Could not move note to the parent folder');
        }
    }

    private refreshTrees() {
        const files = this.app.vault.getMarkdownFiles();
        const additionalPaths = new Set(this.settings.shortcuts);
        for (const group of this.groups.custom) {
            for (const path of this.queries.get(`group:${group.id}`)?.paths ??
                [])
                additionalPaths.add(path);
        }
        const additionalFiles: TFile[] = [];
        for (const path of additionalPaths) {
            const file = this.app.vault.getAbstractFileByPath(path);
            if (file instanceof TFile && file.extension !== 'md')
                additionalFiles.push(file);
        }
        const allFiles = [...files, ...additionalFiles];
        this.parentIndex = buildParentIndex(
            this.app,
            files,
            this.settings.parentKey,
        );
        const orphanPaths = findOrphanPaths(files, this.parentIndex);
        const icons = new Map(
            allFiles.map((file) => [
                file.path,
                frontmatterIcon(this.app, file, this.settings.iconProperty) ??
                    resolveRuleIcon(
                        file,
                        this.settings.iconRules,
                        this.queries,
                    ),
            ]),
        );
        this.signatures = new Map(
            allFiles.map((file) => [file.path, this.metadataSignature(file)]),
        );
        const visible = (file: TFile) =>
            !isNoteHidden(
                this.app,
                file,
                this.settings.includedFolders,
                this.settings.includedTags,
                this.settings.excludedFolders,
                this.settings.excludedTags,
            );
        const visibleFiles = files.filter(visible);
        const visibleAdditionalFiles = additionalFiles.filter(visible);
        this.store.roots = buildRoots(
            this.app,
            visibleFiles,
            this.parentIndex,
            icons,
            this.groups,
            files,
            orphanPaths,
            { visible: visibleAdditionalFiles, all: additionalFiles },
        );
        const currentPaths = new Set(
            this.store.roots.flatMap(collectFiles).map((file) => file.path),
        );
        for (const path of this.searchCache.keys())
            if (!currentPaths.has(path)) this.searchCache.delete(path);
        this.store.reveal(
            this.store.selectedPath ?? '',
            undefined,
            this.store.autoReveal,
        );
    }

    private async setMembership(
        key: 'shortcuts' | 'pinnedNotes',
        files: TFile[],
        add: boolean,
    ): Promise<void> {
        const paths = [...new Set(files.map((file) => file.path))].filter(
            (path) => this.settings[key].includes(path) !== add,
        );
        if (paths.length === 0) return;
        try {
            await this.applyMembership(key, paths, add);
        } catch (error) {
            const label = key === 'shortcuts' ? 'shortcuts' : 'pins';
            console.error(`Could not save hierarchical notes ${label}`, error);
            new Notice(`Could not save hierarchical notes ${label}`);
            return;
        }
        const notes = describeNotes(paths);
        const [title, description] =
            key === 'shortcuts'
                ? add
                    ? [`Added ${notes} to shortcuts`, 'Added to shortcuts']
                    : [
                          `Removed ${notes} from shortcuts`,
                          'Removed from shortcuts',
                      ]
                : add
                  ? [`Pinned ${notes}`, 'Pinned']
                  : [`Unpinned ${notes}`, 'Unpinned'];
        recordAction(
            this.app,
            title,
            paths.map((path) => ({
                paths: [path],
                describe: () => [description],
                revert: async ([current = '']) => {
                    if (this.settings[key].includes(current) === add)
                        await this.applyMembership(key, [current], !add);
                },
            })),
        );
    }

    private async applyMembership(
        key: 'shortcuts' | 'pinnedNotes',
        paths: string[],
        add: boolean,
    ): Promise<void> {
        const previous = this.settings[key];
        this.settings[key] = add
            ? [...new Set([...previous, ...paths])]
            : previous.filter((path) => !paths.includes(path));
        this.refreshOpenViews();
        try {
            await this.saveSettings();
        } catch (error) {
            this.settings[key] = previous;
            this.refreshOpenViews();
            throw error;
        }
    }

    // A revert can outlive the view that performed the action.
    private refreshOpenViews() {
        const views = new Set<NoteTreeView>([this]);
        for (const leaf of this.app.workspace.getLeavesOfType(
            VIEW_TYPE_NOTE_TREE,
        ))
            if (leaf.view instanceof NoteTreeView) views.add(leaf.view);
        for (const view of views) {
            if (!view.reactRoot) continue;
            view.refreshTrees();
            view.scheduleSearch();
        }
    }

    private handleSearchChange(query: string, open: boolean) {
        const nextQuery = open ? query.trim() : '';
        if (nextQuery === this.searchQuery) return;
        this.searchQuery = nextQuery;
        this.invalidateSearch();
        if (!this.searchQuery) {
            this.store.searchResults = null;
            this.store.searchCollapsed.clear();
            this.setSearchStatus('');
            return;
        }
        this.scheduleSearch();
    }

    private invalidateSearch() {
        this.searchRequestId++;
        if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
        this.searchTimer = null;
    }

    private scheduleSearch() {
        if (!this.searchQuery) return;
        this.invalidateSearch();
        this.setSearchStatus('Searching notes...');
        this.searchTimer = window.setTimeout(() => {
            this.searchTimer = null;
            void this.runSearch(this.searchRequestId);
        }, 200);
    }

    private searchableFiles(): TFile[] {
        return [
            ...new Map(
                this.store.roots
                    .flatMap(collectFiles)
                    .map((file) => [file.path, file] as const),
            ).values(),
        ];
    }

    private async runSearch(requestId: number) {
        const rawQuery = this.searchQuery;
        const query = rawQuery.toLocaleLowerCase();
        if (!query) return;
        const parsedQuery = parseSearchQuery(rawQuery);

        const groupIds = new Set(
            this.store.roots.flatMap((root) =>
                root.kind === 'group'
                    ? [root.group.id.toLocaleLowerCase()]
                    : [],
            ),
        );
        const roots = parsedQuery
            ? this.store.roots.filter(
                  (root) =>
                      root.kind === 'group' &&
                      matchesSearchGroup(parsedQuery, root.group, groupIds),
              )
            : this.store.roots;
        const files = [
            ...new Map(
                roots
                    .flatMap(collectFiles)
                    .map((file) => [file.path, file] as const),
            ).values(),
        ];
        const matchingPaths = new Set<string>();
        let nextIndex = 0;
        const worker = async () => {
            while (requestId === this.searchRequestId) {
                const file = files[nextIndex++];
                if (!file) return;
                const basename = (
                    file.extension === 'md' ? file.basename : file.name
                ).toLocaleLowerCase();
                if (!parsedQuery) {
                    const titleIndex = basename.indexOf(query);
                    if (titleIndex >= 0) {
                        matchingPaths.add(file.path);
                        continue;
                    }
                }
                let content = this.searchCache.get(file.path);
                if (
                    content === undefined &&
                    file.extension === 'md' &&
                    (!parsedQuery || searchQueryNeedsContent(parsedQuery))
                ) {
                    try {
                        content = await this.app.vault.cachedRead(file);
                    } catch {
                        continue;
                    }
                    if (requestId !== this.searchRequestId) return;
                    this.searchCache.set(file.path, content);
                }
                if (parsedQuery) {
                    if (
                        matchesSearchQuery(
                            this.app,
                            file,
                            content ?? '',
                            parsedQuery,
                        )
                    )
                        matchingPaths.add(file.path);
                } else if (content?.toLocaleLowerCase().includes(query)) {
                    matchingPaths.add(file.path);
                }
            }
        };
        await Promise.all(
            Array.from({ length: Math.min(6, files.length) }, () => worker()),
        );
        if (requestId !== this.searchRequestId) return;

        const results = buildSearchTree(roots, matchingPaths);
        if (!sameSearchResults(this.store.searchResults, results)) {
            const previousResults = this.store.searchResults;
            this.store.searchResults = results;
            const rows = [...results.values()].flat();
            if (
                !previousResults ||
                !this.store.focusedKey ||
                (!rows.some(({ node }) => node.key === this.store.focusedKey) &&
                    !this.store.roots.some(
                        (root) => root.key === this.store.focusedKey,
                    ))
            )
                this.store.focusedKey =
                    rows.find((result) => result.matched)?.node.key ?? null;
        }
        const matchCount = matchingPaths.size;
        this.setSearchStatus(
            `${matchCount} matching ${matchCount === 1 ? 'note' : 'notes'}`,
        );
    }

    private setSearchStatus(message: string) {
        if (this.searchStatus) this.searchStatus.textContent = message;
    }
}
