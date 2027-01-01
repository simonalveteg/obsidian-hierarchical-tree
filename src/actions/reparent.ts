import { Notice, type App, type TFile } from 'obsidian';
import type { NoteRef, ParentIndex } from '../core/notes';
import { isDescendant } from '../core/notes';
import { resolveLink, linkToFile } from '../core/links';
import { noteActionNotice } from './notices';
import { folderMovePreview } from '../core/folderMovePreview';
import {
    UiSection,
    UiTarget,
    type ActionDef,
    type Selection,
    type Env,
} from './actionTypes';

export const reparentNotesAction: ActionDef = {
    title: 'Change parent',
    icon: 'arrow-right-left',
    section: UiSection.Edit,

    applies(selection: Selection) {
        return (
            selection.kind === UiTarget.Note ||
            (selection.kind === UiTarget.Notes && selection.notes.length > 0)
        );
    },

    async run(selection: Selection, env: Env) {
        const [target] = await env.ui.pickFiles({ multi: false });
        if (!target) return;

        const candidates =
            selection.kind === UiTarget.Notes
                ? selection.notes
                : selection.kind === UiTarget.Note
                  ? [selection.note]
                  : [];
        if (!canDrop(env.parentIndex, candidates, target, false)) {
            env.ui.notice('That move would create an invalid parent link');
            return;
        }

        const targetFolder = target.parent?.path ?? '';
        const shouldMoveFiles =
            candidates.some(
                (candidate) => (candidate.file.parent?.path ?? '') !== targetFolder,
            ) &&
            (await env.ui.confirm?.(
                'Move notes to parent folder?',
                'Also move the selected notes into the same folder as their new parent?',
                folderMovePreview(candidates.map((candidate) => candidate.file), target),
            ));

        const movedNotes =
            selection.kind === UiTarget.Notes
                ? selection.notes
                : selection.kind === UiTarget.Note
                  ? [selection.note]
                  : [];
        if (
            await tryDrop(
                env.app,
                movedNotes,
                target,
                false,
                env.parentKey,
                shouldMoveFiles,
                (note, parent) =>
                    env.ui.prepareParentChange?.(note, parent) ?? (() => {}),
            )
        ) {
            env.ui.onReparented?.(movedNotes, target);
            env.ui.notice(
                `${noteActionNotice(
                    'Parent changed',
                    movedNotes.map((note) => note.file.path),
                )} to ${target.path}`,
            );
            }
    },
};


export function canDrop(
    parentIndex: ParentIndex,
    candidates: NoteRef[],
    target: TFile,
    add: boolean,
): boolean {
    for (const candidate of candidates) {
        let note = candidate.file
        let parent = candidate.parent
        if (note.path === target.path) return false;
        if (isDescendant(parentIndex, target, note)) return false;
        if (add || parent === null) {
            let parents = (parentIndex.get(note.path) ?? [])
            if (parents.some((item) => item.path === target.path)) return false;
        }
        if (!add && parent !== null && target.path === parent.path) return false;
    }
    return true;
}

export function topLevelNotes(
    parentIndex: ParentIndex,
    candidates: NoteRef[],
): NoteRef[] {
    const uniqueCandidates = candidates.filter(
        (candidate, index) =>
            candidates.findIndex(
                (other) => other.file.path === candidate.file.path,
            ) === index,
    );
    const topLevelCandidates = uniqueCandidates.filter(
        (candidate) =>
            !uniqueCandidates.some(
                (other) =>
                    other.file.path !== candidate.file.path &&
                    isDescendant(
                        parentIndex,
                        candidate.file,
                        other.file,
                    ),
            ),
    );

    return topLevelCandidates.length > 0
        ? topLevelCandidates
        : uniqueCandidates.slice(0, 1);
}

async function processGroup(
    app: App,
    candidates: NoteRef[],
    target: TFile,
    add: boolean,
    parentKey = 'up',
    moveToTargetFolder: boolean | ReadonlySet<string> = false,
    prepareParentChange?: (note: TFile, parent: TFile) => () => void,
): Promise<boolean> {
    for (const candidate of candidates) {
        const note = candidate.file
        const parent = candidate.parent
        const sourcePath = note.path;
        let rollbackParentChange: (() => void) | undefined;
        try {
            const targetFolder = target.parent?.path ?? '';
            const shouldMoveToTargetFolder =
                moveToTargetFolder === true ||
                (moveToTargetFolder instanceof Set &&
                    moveToTargetFolder.has(note.path));
            if (
                shouldMoveToTargetFolder &&
                (note.parent?.path ?? '') !== targetFolder
            ) {
                const newPath = targetFolder
                    ? `${targetFolder}/${note.name}`
                    : note.name;
                await app.fileManager.renameFile(note, newPath);
            }
            const link = linkToFile(app, target, note.path);
            rollbackParentChange = prepareParentChange?.(note, target);
            await app.fileManager.processFrontMatter(
                note,
                (frontmatter: Record<string, unknown>) => {
                    const raw: unknown = frontmatter[parentKey];
                    let entries: unknown[];
                    if (raw === undefined || raw === null) entries = [];
                    else if (Array.isArray(raw)) entries = [...(raw as unknown[])];
                    else entries = [raw];

                    if (!add && parent !== null) {
                        entries = entries.filter(
                            (entry) => {
                                const currentParent = resolveLink(
                                    app,
                                    entry,
                                    note.path,
                                );
                                const originalParent = resolveLink(
                                    app,
                                    entry,
                                    sourcePath,
                                );
                                return (
                                    currentParent?.path !== parent.path &&
                                    originalParent?.path !== parent.path
                                );
                            },
                        );
                    }
                    if (
                        !entries.some(
                            (entry) =>
                                resolveLink(app, entry, note.path)?.path ===
                                target.path,
                        )
                    )
                        entries.push(link);
                    frontmatter[parentKey] = entries;
                },
            );
            rollbackParentChange = undefined;
        } catch (error) {
            rollbackParentChange?.();
            console.error('tryDrop failed', note.path, error);
            return false;
        }
    }
    return true;
}

export async function tryDrop(
    app: App,
    candidates: NoteRef[],
    target: TFile,
    add: boolean,
    parentKey = 'up',
    moveToTargetFolder: boolean | ReadonlySet<string> = false,
    prepareParentChange?: (note: TFile, parent: TFile) => () => void,
): Promise<boolean> {
    const candidatesByPath = new Map<string, NoteRef[]>();
    for (const candidate of candidates) {
        const group = candidatesByPath.get(candidate.file.path);
        if (group) group.push(candidate);
        else candidatesByPath.set(candidate.file.path, [candidate]);
    }

    const results = await Promise.all(
        [...candidatesByPath.values()].map((group) =>
            processGroup(
                app, group, target, add, parentKey, moveToTargetFolder,
                prepareParentChange,
            ),
        ),
    );
    if (results.some((success) => !success)) {
        new Notice(
            'Could not update parents for some notes; other notes may have been updated',
        );
        return false;
    }
    return true;
}
