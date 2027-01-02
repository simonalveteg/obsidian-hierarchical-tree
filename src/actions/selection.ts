import { createNoteAction } from './createNote';
import { assignFolderAction } from './assignFolder';
import { manageIconAction } from './manageIcon';
import { reparentNotesAction } from './reparent';
import { changeSortAction } from './sort';
import { searchGroupAction } from './searchGroup';
import { toggleShortcutAction } from './shortcuts';
import { togglePinAction } from './pins';
import {
    copyPathAction,
    deleteNoteAction,
    showInSystemExplorerAction,
} from './noteActions';
import { downloadZipAction } from './exportNotes';
import { renameAction } from './rename';

import type { ActionDef, Env, Selection } from './actionTypes';
import { MenuAction } from './actionTypes';

export {
    ActionSource,
    MenuAction,
    UiSection,
    UiTarget,
    type ActionDef,
    type Env,
    type Selection,
    type UiEnv,
} from './actionTypes';

export type RegisteredAction = {
    id: MenuAction;
    definition: ActionDef;
};

const ACTIONS: RegisteredAction[] = [
    { id: MenuAction.CreateNote, definition: createNoteAction },
    { id: MenuAction.Move, definition: reparentNotesAction },
    { id: MenuAction.AssignFolder, definition: assignFolderAction },
    { id: MenuAction.Rename, definition: renameAction },
    { id: MenuAction.ManageIcon, definition: manageIconAction },
    { id: MenuAction.ChangeSort, definition: changeSortAction },
    { id: MenuAction.SearchGroup, definition: searchGroupAction },
    { id: MenuAction.ToggleShortcut, definition: toggleShortcutAction },
    { id: MenuAction.TogglePin, definition: togglePinAction },
    { id: MenuAction.ShareNote, definition: downloadZipAction },
    { id: MenuAction.CopyPath, definition: copyPathAction },
    {
        id: MenuAction.ShowInSystemExplorer,
        definition: showInSystemExplorerAction,
    },
    { id: MenuAction.DeleteNote, definition: deleteNoteAction },
];

export function getAvailableActions(
    selection: Selection,
    env: Env,
): RegisteredAction[] {
    return ACTIONS.filter(({ definition }) =>
        definition.applies(selection, env),
    );
}

export async function performMenuAction(
    action: MenuAction,
    selection: Selection,
    env: Env,
): Promise<void> {
    const availableAction = getAvailableActions(selection, env).find(
        (registeredAction) => registeredAction.id === action,
    );

    if (!availableAction) return;

    await availableAction.definition.run(selection, env);
}
