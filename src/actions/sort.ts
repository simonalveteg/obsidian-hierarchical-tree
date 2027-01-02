import { UiSection, UiTarget, type ActionDef } from './actionTypes';

export const changeSortAction: ActionDef = {
    title: 'Change sort method',
    icon: 'arrow-up-down',
    section: UiSection.Edit,
    submenu: (selection, env) =>
        selection.kind === UiTarget.Group
            ? (env.ui.sortMenuItems?.(selection.groupId) ?? [])
            : [],
    applies: (selection) => selection.kind === UiTarget.Group,
    run: (selection, env) => {
        if (selection.kind === UiTarget.Group)
            env.ui.showSortMenu(selection.groupId);
    },
};
