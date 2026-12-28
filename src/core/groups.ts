import { App, type TFile } from 'obsidian';
import { getComparator } from './sorting';
import type { CustomGroupSettings, NoteHierarchySettings } from '../settings';
import { SortType, SORT_OPTIONS } from './sorting';
import { matchesGroupFilter } from './groupFilters';

export class TreeGroup {
    constructor(
        public readonly id: string,
        public readonly label: string,
        public readonly icon: string | null = null,
        public readonly filter: (file: TFile, app: App, orphanPaths: ReadonlySet<string>) => boolean = () => true,
        public readonly compare: (a: TFile, b: TFile) => number = SORT_OPTIONS[
            SortType.ModifiedDesc
        ].compare,
        public readonly ignoreGlobalFilters = false,
        public readonly includeDescendants = false,
    ) {}
}

export interface GroupSet {
    shortcuts: TreeGroup | null;
    shortcutPaths: string[];
    pinnedPaths: string[];
    vault: TreeGroup;
    custom: TreeGroup[];
}


function createTagGroup(
    s: CustomGroupSettings,
    app: App,
    settings: NoteHierarchySettings,
): TreeGroup {
    const filter =
        s.filter ??
        (s.tag
            ? {
                  type: 'group' as const,
                  operator: 'and' as const,
                  conditions: [{ type: 'tag' as const, tag: s.tag }],
              }
            : { type: 'group' as const, operator: 'and' as const, conditions: [] });
    return new TreeGroup(
        s.id,
        s.label,
        s.icon,
        (file, app, orphanPaths) => matchesGroupFilter(file, app, filter, orphanPaths),
        getComparator(s.sort ?? settings.defaultSort, app, settings),
        s.ignoreGlobalFilters ?? false,
        s.includeDescendants ?? false,
    );
}

export function createGroups(
    app: App,
    settings: NoteHierarchySettings): GroupSet {
    const { defaultSort, builtinGroups } = settings;
    return {
        shortcuts: settings.showShortcuts
            ? new TreeGroup(
                  'shortcuts',
                  'Shortcuts',
                  'bookmark',
                  undefined,
                  getComparator(
                      builtinGroups.shortcuts.sort ?? defaultSort,
                      app,
                      settings,
                  ),
              )
            : null,
        get shortcutPaths() {
            return settings.shortcuts;
        },
        get pinnedPaths() {
            return settings.pinnedNotes;
        },
        vault: new TreeGroup(
            'vault',
            app.vault.getName(),
            'vault',
            undefined,
            getComparator(builtinGroups.vault.sort ?? defaultSort, app, settings),
        ),
        custom: settings.customGroups
            .filter((g) => g.enabled)
            .map((g) => createTagGroup(g, app, settings)),
    };
}
