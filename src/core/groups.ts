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
        public readonly filter: (file: TFile, app: App) => boolean = () => true,
        public readonly compare: (a: TFile, b: TFile) => number = SORT_OPTIONS[
            SortType.ModifiedDesc
        ].compare,
        public readonly ignoreGlobalFilters = false,
        public readonly includeDescendants = false,
    ) {}
}

export interface GroupSet {
    vault: TreeGroup;
    orphans: TreeGroup;
    custom: TreeGroup[];
}


function createTagGroup(
    s: CustomGroupSettings,
    defaultSort: NoteHierarchySettings['defaultSort'],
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
        (file: TFile, app) => matchesGroupFilter(file, app, filter),
        getComparator(s.sort ?? defaultSort),
        s.ignoreGlobalFilters ?? false,
        s.includeDescendants ?? false,
    );
}

export function createGroups(
    app: App,
    settings: NoteHierarchySettings): GroupSet {
    const { defaultSort, builtinGroups } = settings;
    return {
        vault: new TreeGroup(
            'vault',
            app.vault.getName(),
            'vault',
            undefined,
            getComparator(builtinGroups.vault.sort ?? defaultSort),
        ),
        orphans: new TreeGroup(
            'orphans',
            'Orphans',
            'circle-dot-dashed',
            undefined,
            getComparator(builtinGroups.orphans.sort ?? defaultSort),
        ),
        custom: settings.customGroups
            .filter((g) => g.enabled)
            .map((g) => createTagGroup(g, defaultSort)),
    };
}
