import { Notice, Plugin, WorkspaceLeaf } from 'obsidian';
import { NoteTreeView, VIEW_TYPE_NOTE_TREE } from './ui/view';
import {
    DEFAULT_SETTINGS,
    type CustomGroupSettings,
    type IconRule,
    type NoteHierarchySettings,
} from './settings';
import { NoteHierarchySettingTab } from './ui/settings';
import { normalizeFilterGroup } from './core/groupFilters';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeCustomGroups(value: unknown): CustomGroupSettings[] {
    const groups = Array.isArray(value) ? value : DEFAULT_SETTINGS.customGroups;
    const ids = new Set<string>();
    return groups.flatMap((item): CustomGroupSettings[] => {
        if (!isRecord(item)) return [];
        let id = typeof item.id === 'string' && item.id.trim()
            ? item.id.trim()
            : `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        if (ids.has(id))
            id = `${id}-${Math.random().toString(36).slice(2, 8)}`;
        ids.add(id);

        const legacyTag = typeof item.tag === 'string' ? item.tag : undefined;
        const filter =
            normalizeFilterGroup(item.filter) ??
            (legacyTag
                ? { type: 'group' as const, operator: 'and' as const, conditions: [{ type: 'tag' as const, tag: legacyTag }] }
                : { type: 'group' as const, operator: 'and' as const, conditions: [] });

        return [{
            id,
            label: typeof item.label === 'string' && item.label.trim()
                ? item.label.trim()
                : 'Untitled group',
            icon: typeof item.icon === 'string' && item.icon.trim() ? item.icon.trim() : null,
            enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
            filter,
            ignoreGlobalFilters: item.ignoreGlobalFilters === true,
            includeDescendants: item.includeDescendants === true,
            ...(legacyTag ? { tag: legacyTag } : {}),
            ...(typeof item.sort === 'string' ? { sort: item.sort as CustomGroupSettings['sort'] } : {}),
        }];
    });
}

function normalizeIconRules(value: unknown): IconRule[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((item, index): IconRule[] => {
        if (!isRecord(item)) return [];
        return [{
            id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `icon-rule-${index}`,
            icon: typeof item.icon === 'string' && item.icon.trim() ? item.icon.trim() : null,
            enabled: item.enabled !== false,
            filter: normalizeFilterGroup(item.filter) ?? { type: 'group', operator: 'and', conditions: [] },
        }];
    });
}

export default class NoteHierarchy extends Plugin {
    settings: NoteHierarchySettings = DEFAULT_SETTINGS;

    async onload() {
        const saved =
            (await this.loadData()) as Partial<NoteHierarchySettings> | null;
        const isLegacy = saved?.groupSchemaVersion !== 1;
        const customGroups = normalizeCustomGroups(
            saved?.customGroups ??
                (isLegacy ? DEFAULT_SETTINGS.customGroups.slice(1) : DEFAULT_SETTINGS.customGroups),
        );
        if (isLegacy) {
            const builtin: unknown = saved?.builtinGroups;
            const legacy = isRecord(builtin) && isRecord(builtin.orphans) ? builtin.orphans : {};
            const filter = normalizeFilterGroup(legacy.filter);
            let id = 'orphans';
            let suffix = 1;
            while (customGroups.some((group) => group.id === id)) id = `orphans-${suffix++}`;
            customGroups.unshift({
                id,
                label: 'Orphans',
                icon: 'circle-dot-dashed',
                enabled: true,
                filter: {
                    type: 'group',
                    operator: 'and',
                    conditions: [
                        { type: 'orphan' },
                        ...(filter ? [filter] : []),
                    ],
                },
                ...(typeof legacy.sort === 'string'
                    ? { sort: legacy.sort as CustomGroupSettings['sort'] }
                    : {}),
            });
        }
        this.settings = {
            ...DEFAULT_SETTINGS,
            ...saved,
            shortcuts: Array.isArray(saved?.shortcuts)
                ? [...new Set(
                      saved.shortcuts.filter(
                          (path): path is string =>
                              typeof path === 'string' && path.length > 0,
                      ),
                  )]
                : DEFAULT_SETTINGS.shortcuts,
            pinnedNotes: Array.isArray(saved?.pinnedNotes)
                ? [...new Set(
                      saved.pinnedNotes.filter(
                          (path): path is string =>
                              typeof path === 'string' && path.length > 0,
                      ),
                  )]
                : DEFAULT_SETTINGS.pinnedNotes,
            showShortcuts: saved?.showShortcuts !== false,
            createdDateProperty: typeof saved?.createdDateProperty === 'string'
                ? saved.createdDateProperty.trim()
                : '',
            modifiedDateProperty: typeof saved?.modifiedDateProperty === 'string'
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
            groupSchemaVersion: 1,
            customGroups,
            iconRules: normalizeIconRules(saved?.iconRules),
        };
        if (saved && isLegacy) await this.saveData(this.settings);

        this.registerEvent(
            this.app.vault.on('rename', (file, oldPath) => {
                const previous = this.settings.pinnedNotes;
                const next = previous.map((path) =>
                    path === oldPath || path.startsWith(`${oldPath}/`)
                        ? `${file.path}${path.slice(oldPath.length)}`
                        : path,
                );
                if (!next.some((path, index) => path !== previous[index])) return;
                this.settings.pinnedNotes = [...new Set(next)];
                void this.saveData(this.settings).catch((error: unknown) => {
                    console.error('Could not save hierarchical notes pins', error);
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
                ),
        );

        this.addCommand({
            id: 'open-note-tree-view',
            name: 'Open note tree view',
            callback: () => this.activateView(),
        });

        this.app.workspace.onLayoutReady(() => {
            void this.addStartupView().catch((error: unknown) => {
                console.error('Could not open hierarchical notes view', error);
                new Notice('Could not open hierarchical notes view');
            });
        });
    }

    async addStartupView() {
        if (this.app.workspace.getLeavesOfType(VIEW_TYPE_NOTE_TREE).length > 0) return;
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
