import type { TFile } from 'obsidian';
import {
    UiSection,
    UiTarget,
    type ActionDef,
    type Env,
    type Selection,
} from './actionTypes';

function selectedFiles(selection: Selection): TFile[] {
    if (selection.kind === UiTarget.Note) return [selection.note.file];
    if (selection.kind === UiTarget.Notes)
        return selection.notes.map((note) => note.file);
    return [];
}

function removing(selection: Selection, env: Env): boolean {
    const files = selectedFiles(selection);
    return (
        files.length > 0 &&
        files.every((file) => env.ui.pins?.has(file) === true)
    );
}

export const togglePinAction: ActionDef = {
    title: (selection, env) =>
        removing(selection, env) ? 'Unpin note' : 'Pin note',
    icon: 'pin',
    section: UiSection.Shortcut,
    applies: (selection, env) =>
        selection.kind !== UiTarget.Group && env.ui.pins !== undefined,
    async run(selection, env) {
        await env.ui.pins?.set(
            selectedFiles(selection),
            !removing(selection, env),
        );
    },
};
