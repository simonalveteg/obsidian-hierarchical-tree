import { FileSystemAdapter, type TFile } from 'obsidian';
import { UiSection, UiTarget, type ActionDef, type Env, type Selection } from './actionTypes';
import { getSelectedSubtreeFiles } from './selectedNotes';
import { noteActionNotice } from './notices';
import { DescendantSelectionModal } from '../ui/DescendantSelectionModal';
import { NoteActionModal } from '../ui/NoteActionModal';
import { SelectionOperation } from '../ui/selectionOperation';

export const deleteNoteAction: ActionDef = {
    title: 'Delete note',
    icon: 'trash',
    section: UiSection.Danger,
    warning: true,
    applies: (selection) => selection.kind !== UiTarget.Group,
    run(selection, env) {
        const roots = getSelectionFiles(selection);
        if (roots.length === 0) return;
        const candidates = getSelectedSubtreeFiles(roots, env);
        const onConfirm = (files: TFile[]) => deleteFiles(files, env);
        if (roots.length === 1) {
            new NoteActionModal(
                env.app,
                candidates,
                roots,
                env.parentIndex,
                SelectionOperation.Delete,
                onConfirm,
            ).open();
            return;
        }
        new DescendantSelectionModal(
            env.app, candidates, roots, env.parentIndex, SelectionOperation.Delete, onConfirm,
        ).open();
    },
};

export const shareNoteAction: ActionDef = {
    title: 'Share note',
    icon: 'share-2',
    section: UiSection.Share,
    applies: (selection) => selection.kind !== UiTarget.Group,
    run(selection, env) {
        const roots = getSelectionFiles(selection);
        if (roots.length === 0) return;
        const candidates = getSelectedSubtreeFiles(roots, env);
        const onConfirm = (files: TFile[]) => shareFiles(files, env);
        if (roots.length === 1) {
            new NoteActionModal(
                env.app,
                candidates,
                roots,
                env.parentIndex,
                SelectionOperation.Share,
                onConfirm,
            ).open();
            return;
        }
        new DescendantSelectionModal(
            env.app,
            candidates,
            roots,
            env.parentIndex,
            SelectionOperation.Share,
            onConfirm,
        ).open();
    },
};

function getSelectionFiles(selection: Selection): TFile[] {
    if (selection.kind === UiTarget.Note) return [selection.note.file];
    if (selection.kind === UiTarget.Notes)
        return selection.notes.map((note) => note.file);
    return [];
}

export const copyPathAction: ActionDef = {
    title: 'Copy',
    icon: 'clipboard',
    section: UiSection.Copy,
    submenu: (selection, env) => {
        if (selection.kind !== UiTarget.Note) return [];
        return [
            {
                title: 'path from vault folder',
                icon: 'vault',
                run: () => env.ui.copyPath?.(selection.note.file, false),
            },
            {
                title: 'path from system root',
                icon: 'hard-drive',
                run: () => env.ui.copyPath?.(selection.note.file, true),
            },
        ];
    },
    applies: (selection) => selection.kind === UiTarget.Note,
    async run(selection, env) {
        if (selection.kind === UiTarget.Note)
            await env.ui.copyPath?.(selection.note.file, false);
    },
};

async function shareText(
    title: string,
    text: string,
    notice: (message: string) => void,
    successMessage: string,
): Promise<void> {
    try {
        if (typeof navigator.share === 'function') {
            await navigator.share({ title, text });
            notice(successMessage);
            return;
        }
        await navigator.clipboard.writeText(text);
        notice(successMessage.replace(/^Shared:/, 'Copied to clipboard:'));
    } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        console.error('Sharing note failed', error);
        notice('Could not share note');
    }
}

export async function copyNotePath(
    file: TFile,
    absolute: boolean,
    app: import('obsidian').App,
    notice: (message: string) => void,
): Promise<void> {
    try {
        let path = file.path;
        if (absolute) {
            const adapter = app.vault.adapter;
            if (!(adapter instanceof FileSystemAdapter)) {
                notice('System paths are unavailable for this vault');
                return;
            }
            const basePath = adapter.getBasePath().replace(/[\\/]+$/, '');
            const separator = basePath.includes('\\') ? '\\' : '/';
            path = `${basePath}${separator}${file.path.replace(/[\\/]/g, separator)}`;
        }
        await navigator.clipboard.writeText(path);
        notice(noteActionNotice('Path copied for', [file.path]));
    } catch (error) {
        console.error('Copying note path failed', error);
        notice('Could not copy path');
    }
}

async function deleteFiles(files: TFile[], env: Env): Promise<void> {
    try {
        for (const file of [...files].sort(
            (a, b) => b.path.length - a.path.length,
        )) {
            await env.app.fileManager.trashFile(file);
        }
        env.ui.notice(
            noteActionNotice('Deleted', files.map((file) => file.path)),
        );
    } catch (error) {
        console.error('Deleting selected notes failed', error);
        env.ui.notice('Could not delete all selected notes');
    }
}

async function shareFiles(files: TFile[], env: Env): Promise<void> {
    const sections = await Promise.all(
        files.map(async (file) =>
            `# ${file.basename}\n\n${await env.app.vault.read(file)}`,
        ),
    );
    await shareText(
        files.length === 1 ? files[0]!.basename : `${files.length} notes`,
        sections.join('\n\n---\n\n'),
        (message) => env.ui.notice(message),
        noteActionNotice('Shared', files.map((file) => file.path)),
    );
}