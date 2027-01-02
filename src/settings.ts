import { SortType, type SortId } from './core/sorting';

export interface BuiltinGroupSettings {
    sort?: SortId;
}

export interface ShortcutsGroupSettings extends BuiltinGroupSettings {
    label?: string;
}

export interface CustomGroupSettings {
    id: string;
    label: string;
    icon: string | null;
    enabled: boolean;
    base: string;
    ignoreGlobalFilters?: boolean;
    includeDescendants?: boolean;
    sort?: SortId;
}

export interface IconRule {
    id: string;
    icon: string | null;
    enabled: boolean;
    base: string;
}

export interface NoteHierarchySettings {
    parentKey: string;
    shortcuts: string[];
    pinnedNotes: string[];
    showShortcuts: boolean;
    autoReveal: boolean;
    includedFolders: string[];
    includedTags: string[];
    excludedFolders: string[];
    excludedTags: string[];
    defaultSort: SortId;
    iconProperty: string;
    createdDateProperty: string;
    modifiedDateProperty: string;
    builtinGroups: {
        vault: BuiltinGroupSettings;
        shortcuts: ShortcutsGroupSettings;
    };
    groupSchemaVersion: number;
    customGroups: CustomGroupSettings[];
    iconRules: IconRule[];
}

export const DEFAULT_SETTINGS: NoteHierarchySettings = {
    parentKey: 'up',
    shortcuts: [],
    pinnedNotes: [],
    showShortcuts: true,
    autoReveal: true,
    includedFolders: [],
    includedTags: [],
    excludedFolders: [],
    excludedTags: [],
    defaultSort: SortType.ModifiedDesc,
    iconProperty: 'icon',
    createdDateProperty: '',
    modifiedDateProperty: '',
    builtinGroups: {
        vault: {},
        shortcuts: {},
    },
    groupSchemaVersion: 3,
    customGroups: [
        {
            id: 'orphans',
            label: 'Orphans',
            icon: 'circle-dot-dashed',
            enabled: true,
            base: `views:
  - type: table
    name: Filter
    filters:
      and:
        - file.backlinks.filter(list(file(value).properties.up).contains(file.asLink())).isEmpty()
        - up.isEmpty()
`,
        },
    ],
    iconRules: [],
};
