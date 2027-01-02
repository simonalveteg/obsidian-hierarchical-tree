import { UiSection, UiTarget, type ActionDef } from './actionTypes';
import { getSelectedSubtreeFiles } from './selectedNotes';
import { DescendantSelectionModal } from '../ui/DescendantSelectionModal';
import { SelectionOperation } from '../ui/selectionOperation';

export const manageIconAction: ActionDef = {
    title: 'Manage icon',
    icon: 'image',
    section: UiSection.Edit,
    applies: (selection) =>
        selection.kind === UiTarget.Note
            ? selection.note.file.extension === 'md'
            : selection.kind === UiTarget.Notes &&
              selection.notes.length > 0 &&
              selection.notes.every((note) => note.file.extension === 'md'),
    run: (selection, env) => {
        const roots =
            selection.kind === UiTarget.Note
                ? [selection.note.file]
                : selection.kind === UiTarget.Notes
                  ? selection.notes.map((note) => note.file)
                  : [];
        if (roots.length === 0) return;
        const candidates = getSelectedSubtreeFiles(roots, env);
        const openIconModal = (files: typeof roots) =>
            env.ui.manageIcon(files, (current, update) =>
                new DescendantSelectionModal(
                    env.app,
                    candidates,
                    current,
                    env.parentIndex,
                    SelectionOperation.ManageIcon,
                    update,
                ).open(),
            );
        if (roots.length === 1) openIconModal(roots);
        else
            new DescendantSelectionModal(
                env.app,
                candidates,
                roots,
                env.parentIndex,
                SelectionOperation.ManageIcon,
                openIconModal,
            ).open();
    },
};
