import type { TFile } from 'obsidian';
import { getSelectedSubtreeFiles } from './selectedNotes';
import { noteActionNotice } from './notices';
import { UiSection, UiTarget, type ActionDef, type Selection } from './actionTypes';
import { DescendantSelectionModal } from '../ui/DescendantSelectionModal';
import { SelectionOperation } from '../ui/selectionOperation';
import { pickFolder } from '../ui/folderPicker';

export const assignFolderAction: ActionDef = {
    title: 'Move to folder',
    icon: 'folder',
    section: UiSection.Edit,
    applies: (selection) => selection.kind !== UiTarget.Group,
    run(selection, env) {
        const roots = getSelectionFiles(selection);
        if (roots.length === 0) return;
        const candidates = getSelectedSubtreeFiles(roots, env);
        const assignFolder = async (files: TFile[]) => {
            const selection = await pickFolder(
                env.app,
                candidates,
                files,
                env.parentIndex,
            );
            if (selection === null) return;

            const destinations = selection.files.map((file) => ({
                file,
                path: selection.folder
                    ? `${selection.folder}/${file.name}`
                    : file.name,
            }));
            const destinationPaths = new Set<string>();
            for (const destination of destinations) {
                if (destinationPaths.has(destination.path)) {
                    env.ui.notice('Multiple notes have the same name');
                    return;
                }
                destinationPaths.add(destination.path);
                const existing = env.app.vault.getAbstractFileByPath(
                    destination.path,
                );
                if (existing && existing.path !== destination.file.path) {
                    env.ui.notice(`A note already exists at ${destination.path}`);
                    return;
                }
            }

            try {
                for (const { file, path } of destinations) {
                    if (file.path !== path)
                        await env.app.fileManager.renameFile(file, path);
                }
                env.ui.notice(
                    noteActionNotice(
                        'Moved to folder',
                        destinations.map((destination) => destination.path),
                    ),
                );
            } catch (error) {
                console.error('Assigning folder failed', error);
                env.ui.notice('Could not move all selected notes');
            }
        };
        if (roots.length === 1) {
            void assignFolder(roots);
            return;
        }
        new DescendantSelectionModal(
            env.app,
            candidates,
            roots,
            env.parentIndex,
            SelectionOperation.AssignFolder,
            assignFolder,
        ).open();
    },
};

function getSelectionFiles(selection: Selection): TFile[] {
    if (selection.kind === UiTarget.Note) return [selection.note.file];
    if (selection.kind === UiTarget.Notes)
        return selection.notes.map((note) => note.file);
    return [];
}