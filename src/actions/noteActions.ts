import { FileSystemAdapter, Platform, type TFile } from 'obsidian';
import { UiSection, UiTarget, type ActionDef, type Env, type Selection } from './actionTypes';
import { getSelectedSubtreeFiles } from './selectedNotes';
import { describeNotes, noteActionNotice } from './notices';
import { deleteChange } from './changes';
import type { Change } from '../core/history';
import { recordAction } from '../ui/actionNotice';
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
        new NoteActionModal(
            env.app,
            candidates,
            roots,
            env.parentIndex,
            SelectionOperation.Delete,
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

export const showInSystemExplorerAction: ActionDef = {
    title: 'Show in system explorer',
    icon: 'folder-open',
    section: UiSection.Copy,
    applies: (selection) =>
        Platform.isDesktopApp && selection.kind === UiTarget.Note,
    run(selection, env) {
        if (selection.kind === UiTarget.Note)
            env.ui.showInSystemExplorer?.(selection.note.file);
    },
};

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
            path = adapter.getFullPath(file.path);
        }
        await navigator.clipboard.writeText(path);
        notice(noteActionNotice('Path copied for', [file.path]));
    } catch (error) {
        console.error('Copying note path failed', error);
        notice('Could not copy path');
    }
}

export function showInSystemExplorer(
    file: TFile,
    app: import('obsidian').App,
    notice: (message: string) => void,
): void {
    if (!Platform.isDesktopApp) {
        notice('System explorer is unavailable');
        return;
    }

    const adapter = app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) {
        notice('System explorer is unavailable for this vault');
        return;
    }

    try {
        const electronWindow = window as Window & {
            require?: (moduleName: string) => {
                shell?: {
                    showItemInFolder(path: string): void;
                };
            };
        };
        const shell = electronWindow.require?.('electron')?.shell;
        if (!shell) {
            notice('System explorer is unavailable');
            return;
        }

        shell.showItemInFolder(adapter.getFullPath(file.path));
    } catch (error) {
        console.error('Showing note in system explorer failed', error);
        notice('Could not show note in system explorer');
    }
}

async function deleteFiles(files: TFile[], env: Env): Promise<void> {
    const changes: Change[] = [];
    try {
        for (const file of [...files].sort(
            (a, b) => b.path.length - a.path.length,
        )) {
            const path = file.path;
            const { ctime, mtime } = file.stat;
            const data = await env.app.vault.readBinary(file);
            await env.app.fileManager.trashFile(file);
            changes.push(deleteChange(env.app, path, data, { ctime, mtime }));
        }
    } catch (error) {
        console.error('Deleting selected notes failed', error);
        env.ui.notice('Could not delete all selected notes');
    }
    recordAction(
        env.app,
        `Deleted ${describeNotes(changes.map((change) => change.paths[0]!))}`,
        changes,
    );
}

