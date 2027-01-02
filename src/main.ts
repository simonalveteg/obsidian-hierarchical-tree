import { Notice, Plugin, WorkspaceLeaf } from 'obsidian';
import { NoteTreeView, VIEW_TYPE_NOTE_TREE } from './ui/view';
import {
    DEFAULT_SETTINGS,
    type CustomGroupSettings,
    type IconRule,
    type NoteHierarchySettings,
} from './settings';
import { NoteHierarchySettingTab } from './ui/settings';
import {
    BasesQueries,
    EMPTY_BASE,
    registerNotesBasesView,
    removeLegacyFalseFilters,
} from './core/basesQueries';
import { connectBasesEditor } from './ui/basesEditor';
import { actionHistory } from './core/history';
import { ActionHistoryModal } from './ui/ActionHistoryModal';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeCustomGroups(value: unknown): CustomGroupSettings[] {
    const groups = Array.isArray(value) ? value : DEFAULT_SETTINGS.customGroups;
    const ids = new Set<string>();
    return groups.flatMap((item): CustomGroupSettings[] => {
        if (!isRecord(item)) return [];
        if (typeof item.id === 'string' && item.id.trim() === 'fleeting')
            return [];
        let id =
            typeof item.id === 'string' && item.id.trim()
                ? item.id.trim()
                : `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        if (ids.has(id)) id = `${id}-${Math.random().toString(36).slice(2, 8)}`;
        ids.add(id);

        return [
            {
                id,
                label:
                    typeof item.label === 'string' && item.label.trim()
                        ? item.label.trim()
                        : 'Untitled group',
                icon:
                    typeof item.icon === 'string' && item.icon.trim()
                        ? item.icon.trim()
                        : null,
                enabled:
                    typeof item.enabled === 'boolean' ? item.enabled : true,
                base: typeof item.base === 'string' ? item.base : EMPTY_BASE,
                ignoreGlobalFilters: item.ignoreGlobalFilters === true,
                includeDescendants: item.includeDescendants === true,
                ...(typeof item.sort === 'string'
                    ? { sort: item.sort as CustomGroupSettings['sort'] }
                    : {}),
            },
        ];
    });
}

function normalizeIconRules(value: unknown): IconRule[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((item, index): IconRule[] => {
        if (!isRecord(item)) return [];
        return [
            {
                id:
                    typeof item.id === 'string' && item.id.trim()
                        ? item.id.trim()
                        : `icon-rule-${index}`,
                icon:
                    typeof item.icon === 'string' && item.icon.trim()
                        ? item.icon.trim()
                        : null,
                enabled: item.enabled !== false,
                base: typeof item.base === 'string' ? item.base : EMPTY_BASE,
            },
        ];
    });
}

export default class NoteHierarchy extends Plugin {
    settings: NoteHierarchySettings = DEFAULT_SETTINGS;
    queries!: BasesQueries;
    private queriesReady = false;

    async onload() {
        const saved =
            (await this.loadData()) as Partial<NoteHierarchySettings> | null;
        const customGroups = normalizeCustomGroups(
            saved?.customGroups ?? DEFAULT_SETTINGS.customGroups,
        );
        this.settings = {
            ...DEFAULT_SETTINGS,
            ...saved,
            shortcuts: Array.isArray(saved?.shortcuts)
                ? [
                      ...new Set(
                          saved.shortcuts.filter(
                              (path): path is string =>
                                  typeof path === 'string' && path.length > 0,
                          ),
                      ),
                  ]
                : DEFAULT_SETTINGS.shortcuts,
            pinnedNotes: Array.isArray(saved?.pinnedNotes)
                ? [
                      ...new Set(
                          saved.pinnedNotes.filter(
                              (path): path is string =>
                                  typeof path === 'string' && path.length > 0,
                          ),
                      ),
                  ]
                : DEFAULT_SETTINGS.pinnedNotes,
            showShortcuts: saved?.showShortcuts !== false,
            autoReveal:
                typeof saved?.autoReveal === 'boolean'
                    ? saved.autoReveal
                    : DEFAULT_SETTINGS.autoReveal,
            parentKey:
                typeof saved?.parentKey === 'string'
                    ? saved.parentKey.trim() || DEFAULT_SETTINGS.parentKey
                    : DEFAULT_SETTINGS.parentKey,
            iconProperty:
                typeof saved?.iconProperty === 'string'
                    ? saved.iconProperty.trim() || DEFAULT_SETTINGS.iconProperty
                    : DEFAULT_SETTINGS.iconProperty,
            createdDateProperty:
                typeof saved?.createdDateProperty === 'string'
                    ? saved.createdDateProperty.trim()
                    : '',
            modifiedDateProperty:
                typeof saved?.modifiedDateProperty === 'string'
                    ? saved.modifiedDateProperty.trim()
                    : '',
            includedFolders: Array.isArray(saved?.includedFolders)
                ? saved.includedFolders.filter(
                      (folder): folder is string => typeof folder === 'string',
                  )
                : DEFAULT_SETTINGS.includedFolders,
            includedTags: Array.isArray(saved?.includedTags)
                ? saved.includedTags.filter(
                      (tag): tag is string => typeof tag === 'string',
                  )
                : DEFAULT_SETTINGS.includedTags,
            excludedFolders: Array.isArray(saved?.excludedFolders)
                ? saved.excludedFolders.filter(
                      (folder): folder is string => typeof folder === 'string',
                  )
                : DEFAULT_SETTINGS.excludedFolders,
            excludedTags: Array.isArray(saved?.excludedTags)
                ? saved.excludedTags.filter(
                      (tag): tag is string => typeof tag === 'string',
                  )
                : DEFAULT_SETTINGS.excludedTags,
            builtinGroups: {
                vault: {
                    ...DEFAULT_SETTINGS.builtinGroups.vault,
                    ...saved?.builtinGroups?.vault,
                },
                shortcuts: {
                    ...DEFAULT_SETTINGS.builtinGroups.shortcuts,
                    ...saved?.builtinGroups?.shortcuts,
                },
            },
            groupSchemaVersion: 3,
            customGroups,
            iconRules: normalizeIconRules(saved?.iconRules),
        };
        if (
            Array.isArray(saved?.customGroups) &&
            saved.customGroups.some(
                (group) =>
                    isRecord(group) &&
                    typeof group.id === 'string' &&
                    group.id.trim() === 'fleeting',
            )
        ) {
            await this.saveData(this.settings);
        }
        if (saved && saved.groupSchemaVersion !== 3) {
            if (saved.groupSchemaVersion === 2) {
                for (const item of [
                    ...this.settings.customGroups,
                    ...this.settings.iconRules,
                ]) {
                    try {
                        item.base = removeLegacyFalseFilters(item.base);
                    } catch (error) {
                        console.error(
                            'Could not update a Bases filter',
                            item.id,
                            error,
                        );
                        new Notice(
                            'A filter could not be updated and was left unchanged.',
                        );
                    }
                }
            } else {
                new Notice(
                    'Group and icon filters must be rewritten using bases syntax.',
                );
            }
            await this.saveData(this.settings);
        }

        this.queries = this.addChild(
            new BasesQueries(this.app, registerNotesBasesView(this)),
        );
        this.registerMarkdownPostProcessor(connectBasesEditor, -1000);
        let active = true;
        let resolved = false;
        this.register(() => {
            active = false;
            this.queriesReady = false;
            actionHistory.clear();
        });
        this.registerEvent(
            this.app.metadataCache.on('resolved', () => {
                if (resolved) return;
                resolved = true;
                if (this.queriesReady) this.queries.refresh();
            }),
        );

        this.registerEvent(
            this.app.vault.on('rename', (file, oldPath) => {
                actionHistory.rename(oldPath, file.path);
                const previous = this.settings.pinnedNotes;
                const next = previous.map((path) =>
                    path === oldPath || path.startsWith(`${oldPath}/`)
                        ? `${file.path}${path.slice(oldPath.length)}`
                        : path,
                );
                if (!next.some((path, index) => path !== previous[index]))
                    return;
                this.settings.pinnedNotes = [...new Set(next)];
                void this.saveData(this.settings).catch((error: unknown) => {
                    console.error(
                        'Could not save hierarchical notes pins',
                        error,
                    );
                    new Notice('Could not save hierarchical notes pins');
                });
            }),
        );

        const settingsTab = new NoteHierarchySettingTab(
            this.app,
            this,
            this.manifest.id,
        );
        this.addSettingTab(settingsTab);

        this.registerView(
            VIEW_TYPE_NOTE_TREE,
            (leaf) =>
                new NoteTreeView(
                    leaf,
                    this.settings,
                    () => this.saveData(this.settings),
                    (groupId) => settingsTab.openGroup(groupId),
                    this.queries,
                ),
        );

        this.addCommand({
            id: 'open-note-tree-view',
            name: 'Open note tree view',
            callback: () => this.activateView(),
        });

        this.addCommand({
            id: 'open-action-history',
            name: 'Open action history',
            callback: () => new ActionHistoryModal(this.app).open(),
        });

        this.app.workspace.onLayoutReady(() => {
            if (!active) return;
            this.queriesReady = true;
            this.syncQueries();
            void this.addStartupView().catch((error: unknown) => {
                console.error('Could not open hierarchical notes view', error);
                new Notice('Could not open hierarchical notes view');
            });
        });
    }

    syncQueries(): void {
        if (!this.queriesReady) return;
        this.queries.sync([
            ...this.settings.customGroups
                .filter((group) => group.enabled)
                .map((group) => ({
                    id: `group:${group.id}`,
                    base: group.base,
                })),
            ...this.settings.iconRules
                .filter((rule) => rule.enabled && rule.icon)
                .map((rule) => ({
                    id: `icon:${rule.id}`,
                    base: rule.base,
                })),
        ]);
    }

    async addStartupView() {
        if (this.app.workspace.getLeavesOfType(VIEW_TYPE_NOTE_TREE).length > 0)
            return;
        const leaf = this.app.workspace.getLeftLeaf(false);
        if (!leaf) throw new Error('Could not create a left sidebar leaf');
        await leaf.setViewState({
            type: VIEW_TYPE_NOTE_TREE,
            active: true,
        });
    }

    async activateView() {
        const { workspace } = this.app;

        let leaf: WorkspaceLeaf | null =
            workspace.getLeavesOfType(VIEW_TYPE_NOTE_TREE)[0] ?? null;

        if (!leaf) {
            leaf = workspace.getLeftLeaf(false);
            if (!leaf) return;
            await leaf.setViewState({
                type: VIEW_TYPE_NOTE_TREE,
                active: true,
            });
        }

        await workspace.revealLeaf(leaf);
    }
}
