import {
    ItemView,
    WorkspaceLeaf,
    TFile,
    Notice,
    debounce,
    getAllTags,
    getLinkpath,
} from 'obsidian';
import { mount, unmount } from 'svelte';
import { buildParentIndex, type NoteRef, type ParentIndex } from '../core/notes';
import { buildRoots, type TreeNode } from '../core/tree';
import { canDrop, topLevelNotes, tryDrop } from '../actions/reparent';
import { ActionSource, type Env } from '../actions/selection';
import type { NoteHierarchySettings } from '../settings';
import { createGroups, type GroupSet } from '../core/groups';
import { TreeStore } from './store.svelte';
import {
    showGroupSortMenu,
    showMenu,
    targetSortMenuItems,
    type SortControls,
} from './menu';
import { IconModal } from './IconModal';
import { pickNote } from './filePicker';
import { confirmModal } from './ConfirmModal';
import { copyNotePath } from '../actions/noteActions';
import { noteActionNotice } from '../actions/notices';
import { frontmatterIcon } from './icons';
import { createTreeToolbar } from './toolbar.svelte';
import { type SortId } from '../core/sorting';
import Tree from './Tree.svelte';

export const VIEW_TYPE_NOTE_TREE = 'note-tree-view';

type MountedTree = ReturnType<typeof mount>;

export class NoteTreeView extends ItemView {
    private readonly store = new TreeStore();
    private groups: GroupSet;
    private components: MountedTree[] = [];
    private parentIndex: ParentIndex = new Map();
    private signatures = new Map<string, string>();
    private activeFile: TFile | null = null;
    private activeParentPaths: string[] = [];
    private activeParentSnapshotReady = false;
    private rebuild = debounce(() => this.refreshTrees(), 300, true);

    constructor(
        leaf: WorkspaceLeaf,
        private readonly settings: NoteHierarchySettings,
        private readonly saveSettings: () => Promise<void>,
    ) {
        super(leaf);
        this.groups = createGroups(this.app, this.settings);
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

    private groupSettings(id: string): { sort?: SortId } | undefined {
        if (id === 'vault' || id === 'orphans')
            return this.settings.builtinGroups[id];
        return this.settings.customGroups.find((g) => g.id === id);
    }

    private applySortChange() {
        this.groups = createGroups(this.app, this.settings);
        void this.saveSettings();
        this.refreshTrees();
        new Notice('Sort order updated');
    }

    private readonly sortControls: SortControls = {
        getDefault: () => this.settings.defaultSort,
        targets: () =>
            [this.groups.vault, this.groups.orphans, ...this.groups.custom].map(
                (g) => ({
                    id: g.id,
                    label: g.label,
                    icon: g.icon,
                    current: this.groupSettings(g.id)?.sort,
                }),
            ),
        setDefault: (id) => {
            this.settings.defaultSort = id;
            this.applySortChange();
        },
        setOverride: (groupId, id) => {
            const group = this.groupSettings(groupId);
            if (!group) return;
            if (id === undefined) delete group.sort;
            else group.sort = id;
            this.applySortChange();
        },
    };

    async onOpen() {
        this.contentEl.empty();
        this.trackActiveFile(this.app.workspace.getActiveFile());
        this.store.selectedPath =
            this.app.workspace.getActiveFile()?.path ?? null;
        createTreeToolbar(
            this.app,
            this.contentEl,
            this.store,
            this.sortControls,
        );
        const treeContainer = this.contentEl.createDiv({
            cls: 'note-tree-container',
        });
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
                            const target = this.sortControls.targets().find(
                                (candidate) => candidate.id === id,
                            );
                            return target
                                ? targetSortMenuItems(target, this.sortControls)
                                : [];
                        },
                        confirm: (title, message) =>
                            confirmModal(this.app, title, message),
                        copyPath: (file, absolute) =>
                            copyNotePath(file, absolute, this.app, (message) =>
                                new Notice(message),
                            ),
                        pickFiles: async () => {
                            const file = await pickNote(this.app);
                            return file ? [file] : [];
                        },
                        notice: (message) => new Notice(message),
                        openFile: (file) => {
                            void this.app.workspace.getLeaf(false).openFile(file);
                        },
                        manageIcon: (files, adjustSelection) =>
                            new IconModal(
                                this.app,
                                files,
                                adjustSelection,
                            ).open(),
                        showSortMenu: (id) =>
                            showGroupSortMenu(event, id, this.sortControls),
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
            prepareDrag: (candidates: NoteRef[]) =>
                topLevelNotes(this.parentIndex, candidates),
            canDrop: (
                candidates: NoteRef[],
                target: TFile,
                add: boolean,
            ) => canDrop(this.parentIndex, candidates, target, add),
            tryDrop: async (
                candidates: NoteRef[],
                target: TFile,
                add: boolean,
            ) => {
                const targetFolder = target.parent?.path ?? '';
                const moveCandidates = add
                    ? candidates.filter(
                          (candidate) =>
                              (this.parentIndex.get(candidate.file.path)?.length ??
                                  0) === 0,
                      )
                    : candidates;
                const hasNotesOutsideTargetFolder = moveCandidates.some(
                    (candidate) =>
                        (candidate.file.parent?.path ?? '') !== targetFolder,
                );
                const moveFiles =
                    (!add || moveCandidates.length > 0) &&
                    hasNotesOutsideTargetFolder &&
                    (await confirmModal(
                        this.app,
                        'Move notes to parent folder?',
                        'Also move the selected note files into the same folder as their new parent?',
                    ));
                return tryDrop(
                    this.app,
                    candidates,
                    target,
                    add,
                    this.settings.parentKey,
                    moveFiles
                        ? add
                            ? new Set(moveCandidates.map((note) => note.file.path))
                            : true
                        : false,
                ).then((success) => {
                    if (success)
                        new Notice(
                            `${noteActionNotice(
                                add ? 'Parent added for' : 'Parent changed for',
                                candidates.map((candidate) => candidate.file.path),
                            )} to ${target.path}`,
                        );
                    return success;
                });
            },
        };
        this.components = [
            this.groups.vault,
            this.groups.orphans,
            ...this.groups.custom,
        ].map((group) =>
            mount(Tree, {
                target: treeContainer,
                props: {
                    store: this.store,
                    groupId: group.id,
                    actions,
                },
            }),
        );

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
        this.registerEvent(this.app.vault.on('rename', () => this.rebuild()));
        this.registerEvent(this.app.vault.on('delete', () => this.rebuild()));
        this.registerEvent(
            this.app.workspace.on(
                'file-open',
                (file) => {
                    this.trackActiveFile(file);
                    if (this.store.autoReveal)
                        this.store.reveal(file?.path ?? '');
                },
            ),
        );
    }

    async onClose() {
        await Promise.all(
            this.components.map((component) => unmount(component)),
        );
        this.components = [];
    }

    private metadataSignature(file: TFile): string {
        const cache = this.app.metadataCache.getFileCache(file);
        return JSON.stringify([
            cache?.frontmatter?.[this.settings.parentKey],
            cache?.frontmatter?.icon,
            cache ? (getAllTags(cache) ?? []) : [],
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
            file !== null &&
            this.app.metadataCache.getFileCache(file) !== null;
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
                    .filter((parent): parent is TFile => parent instanceof TFile)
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
        this.parentIndex = buildParentIndex(
            this.app,
            files,
            this.settings.parentKey,
        );
        const icons = new Map(
            files.map((file) => [file.path, frontmatterIcon(this.app, file)]),
        );
        this.signatures = new Map(
            files.map((file) => [file.path, this.metadataSignature(file)]),
        );
        this.store.roots = buildRoots(
            this.app,
            files,
            this.parentIndex,
            icons,
            this.groups,
        );
        this.store.reveal(this.store.selectedPath ?? '');
    }
}
