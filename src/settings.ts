import { SortType, type SortId } from './core/sorting';

export interface BuiltinGroupSettings {
    sort?: SortId;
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
    includedFolders: string[];
    includedTags: string[];
    excludedFolders: string[];
    excludedTags: string[];
    defaultSort: SortId;
    createdDateProperty: string;
    modifiedDateProperty: string;
    builtinGroups: {
        vault: BuiltinGroupSettings;
        shortcuts: BuiltinGroupSettings;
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
    includedFolders: [],
    includedTags: [],
    excludedFolders: [],
    excludedTags: [],
    defaultSort: SortType.ModifiedDesc,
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
        {
            id: 'fleeting',
            label: 'Fleeting',
            icon: 'leaf',
            enabled: true,
            base: 'filters: \'file.hasTag("note/fleeting")\'\n',
        },
    ],
    iconRules: [],
};
