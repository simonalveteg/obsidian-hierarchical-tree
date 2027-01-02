import { UiSection, UiTarget, type ActionDef } from './actionTypes';

export const searchGroupAction: ActionDef = {
    title: 'Search in group',
    icon: 'search',
    section: UiSection.Edit,
    applies: (selection, env) =>
        selection.kind === UiTarget.Group && !!env.ui.searchGroup,
    run: (selection, env) => {
        if (selection.kind === UiTarget.Group)
            env.ui.searchGroup?.(selection.groupId);
    },
};
