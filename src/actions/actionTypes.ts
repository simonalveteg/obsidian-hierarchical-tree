import type { App, TFile } from 'obsidian';
import type { NoteRef, ParentIndex } from '../core/notes';
import type { FolderMovePreview } from '../core/folderMovePreview';

export enum MenuAction {
    CreateNote = 'create-note',
    Move = 'move',
    AssignFolder = 'assign-folder',
    ManageIcon = 'manage-icon',
    Rename = 'rename',
    ChangeSort = 'change-sort',
    SearchGroup = 'search-group',
    ToggleShortcut = 'toggle-shortcut',
    TogglePin = 'toggle-pin',
    DeleteNote = 'delete-note',
    ShareNote = 'share-note',
    CopyPath = 'copy-path',
    ShowInSystemExplorer = 'show-in-system-explorer',
}

export enum ActionSource {
    Tree,
    CommandPalette,
    Toolbar,
}

export enum UiTarget {
    Group,
    Note,
    Notes,
}

export enum UiSection {
    Create,
    Edit,
    Shortcut,
    Share,
    Copy,
    Danger,
}

export type Selection =
    | { kind: UiTarget.Group; groupId: string }
    | { kind: UiTarget.Note; note: NoteRef }
    | { kind: UiTarget.Notes; notes: NoteRef[] };

export type CopyPathFormat = 'vault' | 'system' | 'obsidian-url';

export type UiEnv = {
    confirm?(
        title: string,
        message: string,
        folderPreview?: FolderMovePreview,
    ): Promise<boolean | ReadonlySet<string>>;
    copyPath?(file: TFile, format: CopyPathFormat): Promise<void>;
    showInSystemExplorer?(file: TFile): void;
    rename?(selection: Selection): void;
    sortMenuItems?(groupId: string): ActionMenuItem[];
    shortcuts?: {
        has(file: TFile): boolean;
        set(files: TFile[], add: boolean): Promise<void>;
    };
    pins?: {
        has(file: TFile): boolean;
        set(files: TFile[], add: boolean): Promise<void>;
    };
    pickFiles(options?: { multi?: boolean }): Promise<TFile[]>;
    notice(message: string): void;
    onReparented?(notes: NoteRef[], target: TFile): void;
    prepareParentChange?(note: TFile, parent: TFile): () => void;
    manageIcon(
        files: TFile[],
        adjustSelection?: (
            current: TFile[],
            update: (files: TFile[]) => void,
        ) => void,
    ): void;
    showSortMenu(groupId: string): void;
    searchGroup?(groupId: string): void;
    openGroupSettings?(groupId: string): void;
};

export type Env = {
    app: App;
    ui: UiEnv;
    source:
        ActionSource.Tree | ActionSource.CommandPalette | ActionSource.Toolbar;
    parentKey: string;
    parentIndex: ParentIndex;
};

export type ActionDef = {
    title: string | ((selection: Selection, env: Env) => string);
    icon: string;
    section:
        | UiSection.Create
        | UiSection.Edit
        | UiSection.Shortcut
        | UiSection.Share
        | UiSection.Copy
        | UiSection.Danger;
    submenu?: (selection: Selection, env: Env) => ActionMenuItem[];
    warning?: boolean;
    applies: (selection: Selection, env: Env) => boolean;
    run: (selection: Selection, env: Env) => Promise<void> | void;
};

export type ActionMenuItem = {
    title?: string;
    icon?: string;
    checked?: boolean;
    separator?: boolean;
    run: () => Promise<void> | void;
};
