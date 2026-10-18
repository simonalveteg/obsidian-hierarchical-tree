import { Plugin, WorkspaceLeaf } from 'obsidian';
import { NoteTreeView, VIEW_TYPE_NOTE_TREE } from './ui/view';
import {
    DEFAULT_SETTINGS,
    type CustomGroupSettings,
    type GroupFilter,
    type GroupFilterGroup,
    type IconRule,
    type NoteHierarchySettings,
} from './settings';
import { NoteHierarchySettingTab } from './ui/settings';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeFilter(value: unknown, depth = 0): GroupFilter | null {
    if (!isRecord(value) || depth > 16) return null;
    if (value.type === 'group') {
        const operator = value.operator === 'or' ? 'or' : 'and';
        const conditions = Array.isArray(value.conditions)
            ? value.conditions
                  .map((condition) => normalizeFilter(condition, depth + 1))
                  .filter((condition): condition is GroupFilter => condition !== null)
            : [];
        return { type: 'group', operator, conditions };
    }
    if (value.type === 'folder' && typeof value.path === 'string')
        return { type: 'folder', path: value.path };
    if (value.type === 'tag' && typeof value.tag === 'string')
        return { type: 'tag', tag: value.tag };
    if (value.type === 'property' && typeof value.key === 'string') {
        const operators = ['exists', 'missing', 'equals', 'not-equals', 'contains'] as const;
        const operator = operators.includes(value.operator as (typeof operators)[number])
            ? (value.operator as (typeof operators)[number])
            : 'exists';
        return {
            type: 'property',
            key: value.key,
            operator,
            ...(operator !== 'exists' && operator !== 'missing'
                ? { value: typeof value.value === 'string' ? value.value : '' }
                : {}),
        };
    }
    return null;
}

function normalizeFilterGroup(value: unknown): GroupFilterGroup | null {
    const filter = normalizeFilter(value);
    return filter?.type === 'group' ? filter : null;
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
        this.settings = {
            ...DEFAULT_SETTINGS,
            ...saved,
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
                orphans: {
                    ...DEFAULT_SETTINGS.builtinGroups.orphans,
                    ...saved?.builtinGroups?.orphans,
                },
            },
            customGroups: normalizeCustomGroups(saved?.customGroups),
            iconRules: normalizeIconRules(saved?.iconRules),
        };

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
