import type { App, FileManager, TFile, TFolder } from 'obsidian';
import { linkToFile } from '../core/links';
import { UiTarget, UiSection, type ActionDef } from './actionTypes';
import { noteActionNotice } from './notices';

export const createNoteAction: ActionDef = {
    title: 'New note',
    icon: 'plus',
    section: UiSection.Create,

    applies(selection) {
        return (
            (selection.kind === UiTarget.Group &&
                selection.groupId === 'vault') ||
            (selection.kind === UiTarget.Note &&
                selection.note.file.extension === 'md')
        );
    },

    async run(selection, env) {
        const parent =
            selection.kind === UiTarget.Note ? selection.note.file : null;

        const parentKey =
            selection.kind === UiTarget.Note ? env.parentKey : 'up';

        const file = await createNote(env.app, parent, parentKey);
        env.ui.notice(noteActionNotice('Created', [file.path]));
        await openNewNote(env.app, file);
    },
};

// Obsidian's own note creation methods, which its type definitions omit.
type NativeFileManager = FileManager & {
    createNewNote?(options: {
        parent?: TFolder;
        sourcePath?: string;
    }): Promise<TFile>;
    createNewMarkdownFile(folder: TFolder, name: string): Promise<TFile>;
};

export async function createNote(
    app: App,
    parent: TFile | null = null,
    parentKey = 'up',
): Promise<TFile> {
    const fileManager = app.fileManager as NativeFileManager;
    const folder = parent?.parent ?? undefined;
    const sourcePath = app.workspace.getActiveFile()?.path ?? '';
    // Older app versions lack createNewNote, which also applies the new note template.
    const file = fileManager.createNewNote
        ? await fileManager.createNewNote({ parent: folder, sourcePath })
        : await fileManager.createNewMarkdownFile(
              folder ?? fileManager.getNewFileParent(sourcePath),
              '',
          );

    if (parent) {
        await fileManager.processFrontMatter(
            file,
            (frontmatter: Record<string, unknown>) => {
                const existing = [frontmatter[parentKey] ?? []].flat();
                frontmatter[parentKey] = [
                    ...existing.filter((entry) => entry !== ''),
                    linkToFile(app, parent, file.path),
                ];
            },
        );
    }
    return file;
}

export async function openNewNote(app: App, file: TFile): Promise<void> {
    await app.workspace.getLeaf(false).openFile(file, {
        active: true,
        state: { mode: 'source' },
        eState: { rename: 'all' },
    });
}
