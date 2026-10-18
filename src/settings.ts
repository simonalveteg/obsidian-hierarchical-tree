import { SortType, type SortId } from './core/sorting';

export interface BuiltinGroupSettings {
    sort?: SortId;
}

export type GroupFilter = GroupFilterGroup | GroupFilterCondition;

export interface GroupFilterGroup {
    type: 'group';
    operator: 'and' | 'or';
    conditions: GroupFilter[];
}

export type GroupFilterCondition =
    | { type: 'folder'; path: string }
    | { type: 'tag'; tag: string }
    | {
          type: 'property';
          key: string;
          operator: 'exists' | 'missing' | 'equals' | 'not-equals' | 'contains';
          value?: string;
      };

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
    includedFolders: string[];
    includedTags: string[];
    excludedFolders: string[];
    excludedTags: string[];
    defaultSort: SortId;
    builtinGroups: {
        vault: BuiltinGroupSettings;
        orphans: BuiltinGroupSettings;
    };
    customGroups: CustomGroupSettings[];
    iconRules: IconRule[];
}

export const DEFAULT_SETTINGS: NoteHierarchySettings = {
    parentKey: 'up',
    includedFolders: [],
    includedTags: [],
    excludedFolders: [],
    excludedTags: [],
    defaultSort: SortType.ModifiedDesc,
    builtinGroups: {
        vault: {},
        orphans: {},
    },
    customGroups: [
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
