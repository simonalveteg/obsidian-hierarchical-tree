import { UiSection, UiTarget, type ActionDef } from './actionTypes';

export const renameAction: ActionDef = {
    title: 'Rename',
    icon: 'pencil',
    section: UiSection.Edit,
    applies: (selection, env) =>
        !!env.ui.rename &&
        (selection.kind === UiTarget.Note ||
            (selection.kind === UiTarget.Group &&
                selection.groupId !== 'vault')),
    run: (selection, env) => env.ui.rename?.(selection),
};
