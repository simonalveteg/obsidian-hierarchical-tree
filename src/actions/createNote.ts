import { MarkdownView, type App, type TFile } from 'obsidian';
import { linkToFile } from '../core/links';
import { UiTarget, UiSection, type ActionDef } from './actionTypes';
import { noteActionNotice } from './notices';

export const createNoteAction: ActionDef = {
    title: 'New note',
    icon: 'plus',
    section: UiSection.Create,

    applies(selection) {
        return (
            (selection.kind === UiTarget.Group && selection.groupId === 'vault') ||
            selection.kind === UiTarget.Note
        );
    },

    async run(selection, env) {
        const parent = selection.kind === UiTarget.Note ? selection.note.file : null;

        const parentKey = selection.kind === UiTarget.Note ? env.parentKey : 'up';

        const file = await addChildNote(env.app, parent, parentKey);
        env.ui.notice(noteActionNotice('Created', [file.path]));
        await env.ui.openFile(file);
        await focusNoteName(env.app);
    },
};

export async function focusNoteName(app: App): Promise<void> {
    await new Promise<void>((resolve) =>
        window.requestAnimationFrame(() => resolve()),
    );

    const title = app.workspace
        .getActiveViewOfType(MarkdownView)
        ?.containerEl.querySelector<HTMLElement>('.inline-title');
    if (title) {
        title.focus();
        const selection = title.ownerDocument.getSelection();
        if (selection) {
            const range = title.ownerDocument.createRange();
            range.selectNodeContents(title);
            selection.removeAllRanges();
            selection.addRange(range);
        }
        return;
    }

    const commandManager = (
        app as App & {
            commands: {
                executeCommandById(commandId: string): boolean;
            };
        }
    ).commands;
    commandManager.executeCommandById('editor:rename-file');
}

export async function addChildNote(
    app: App,
    parent: TFile | null = null,
    parentKey = 'up',
): Promise<TFile> {
    const folder = parent?.parent?.path ?? '';
    let name = 'Untitled';
    let path = folder ? `${folder}/${name}.md` : `${name}.md`;
    let suffix = 1;
    while (app.vault.getAbstractFileByPath(path)) {
        name = `Untitled ${suffix++}`;
        path = folder ? `${folder}/${name}.md` : `${name}.md`;
    }
    const data = parent
        ? `---\n${parentKey}: [${JSON.stringify(linkToFile(app, parent, path))}]\n---\n`
        : '';
    return app.vault.create(path, data);
}
