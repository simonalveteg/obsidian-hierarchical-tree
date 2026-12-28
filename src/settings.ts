import { SortType, type SortId } from './core/sorting';

export interface BuiltinGroupSettings {
    sort?: SortId;
}

export type GroupFilter = GroupFilterGroup | GroupFilterCondition;

export interface GroupFilterGroup {
    type: 'group';
    operator: 'and' | 'or';
    conditions: GroupFilter[];
    exclude?: boolean;
}

export type GroupFilterCondition = (
    | { type: 'folder'; path: string }
    | { type: 'tag'; tag: string }
    | { type: 'orphan' }
    | {
          type: 'property';
          key: string;
          operator: 'exists' | 'missing' | 'equals' | 'not-equals' | 'contains';
          value?: string;
      }
) & { exclude?: boolean };

export interface CustomGroupSettings {
    id: string;
    label: string;
    icon: string | null;
    enabled: boolean;
    tag?: string;
    filter?: GroupFilterGroup;
    ignoreGlobalFilters?: boolean;
    includeDescendants?: boolean;
    sort?: SortId;
}

export interface IconRule {
    id: string;
    icon: string | null;
    enabled: boolean;
    filter: GroupFilterGroup;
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
    groupSchemaVersion: 1,
    customGroups: [
        {
            id: 'orphans',
            label: 'Orphans',
            icon: 'circle-dot-dashed',
            enabled: true,
            filter: {
                type: 'group',
                operator: 'and',
                conditions: [{ type: 'orphan' }],
            },
        },
        {
            id: 'fleeting',
            label: 'Fleeting',
            icon: 'leaf',
            enabled: true,
            tag: '#note/fleeting',
            filter: {
                type: 'group',
                operator: 'and',
                conditions: [{ type: 'tag', tag: '#note/fleeting' }],
            },
        },
    ],
    iconRules: [],
};
