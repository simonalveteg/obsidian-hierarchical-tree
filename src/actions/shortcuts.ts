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

// Selections where every note is already a shortcut offer removal instead.
function removing(selection: Selection, env: Env): boolean {
    const files = selectedFiles(selection);
    return (
        files.length > 0 &&
        files.every((file) => env.ui.shortcuts?.has(file) === true)
    );
}

export const toggleShortcutAction: ActionDef = {
    title: (selection, env) =>
        removing(selection, env) ? 'Remove from shortcuts' : 'Add to shortcuts',
    icon: 'bookmark',
    section: UiSection.Shortcut,
    applies: (selection, env) =>
        selection.kind !== UiTarget.Group && env.ui.shortcuts !== undefined,
    async run(selection, env) {
        await env.ui.shortcuts?.set(
            selectedFiles(selection),
            !removing(selection, env),
        );
    },
};
