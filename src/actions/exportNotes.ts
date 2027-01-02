import { AsyncZipDeflate, Zip } from 'fflate';
import type { TFile } from 'obsidian';
import {
    UiSection,
    UiTarget,
    type ActionDef,
    type Env,
    type Selection,
} from './actionTypes';
import { getSelectedSubtreeFiles } from './selectedNotes';
import { ExportReviewModal } from '../ui/ExportReviewModal';
import { ProgressNotice } from '../ui/ProgressNotice';

type ExportFile = { path: string; content: Uint8Array };

export const downloadZipAction: ActionDef = {
    title: 'Export as ZIP',
    icon: 'folder-archive',
    section: UiSection.Share,
    applies: (selection) => selection.kind !== UiTarget.Group,
    run(selection, env) {
        const roots = getSelectionFiles(selection);
        if (roots.length === 0) return;
        const candidates = getSelectedSubtreeFiles(roots, env);
        new ExportReviewModal(
            env.app,
            candidates,
            roots,
            env.parentIndex,
            (notes, attachments) => downloadZip(notes, attachments, env),
        ).open();
    },
};

function getSelectionFiles(selection: Selection): TFile[] {
    if (selection.kind === UiTarget.Note) return [selection.note.file];
    if (selection.kind === UiTarget.Notes)
        return selection.notes.map((note) => note.file);
    return [];
}

async function buildExportFiles(
    files: TFile[],
    env: Env,
    progress: ProgressNotice,
): Promise<ExportFile[]> {
    const exported: ExportFile[] = [];
    const seen = new Set<string>();
    const caseFolded = new Map<string, string>();
    for (const file of files) {
        const path = file.path.replace(/\\/g, '/').replace(/^\/+/, '');
        if (
            !path ||
            path.split('/').some((part) => part === '..' || part === '.')
        )
            throw new Error(`Unsafe export path: ${file.path}`);
        const folded = path.toLocaleLowerCase();
        const conflictingPath = caseFolded.get(folded);
        if (conflictingPath && conflictingPath !== path)
            throw new Error(
                `Export paths collide: ${conflictingPath} and ${path}`,
            );
        caseFolded.set(folded, path);
        if (seen.has(path)) continue;
        seen.add(path);
        exported.push({
            path,
            content: new Uint8Array(await env.app.vault.readBinary(file)),
        });
        await progress.advance('Reading files...');
    }
    return exported;
}

async function downloadZip(
    notes: TFile[],
    attachments: TFile[],
    env: Env,
): Promise<void> {
    const files = [...notes, ...attachments];
    const progress = new ProgressNotice('Preparing ZIP...', 2 * files.length);
    try {
        const exportFiles = await buildExportFiles(files, env, progress);
        const blob = await compressFiles(exportFiles, progress);
        const url = URL.createObjectURL(blob);
        const anchor = document.body.createEl('a');
        anchor.href = url;
        anchor.download = 'note-hierarchy-export.zip';
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        const noteCount = `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`;
        const extras = attachments.length
            ? ` and ${attachments.length} ${attachments.length === 1 ? 'attachment' : 'attachments'}`
            : '';
        env.ui.notice(`Prepared ${noteCount}${extras} for download`);
    } catch (error) {
        console.error('ZIP export failed', error);
        env.ui.notice(
            error instanceof Error
                ? error.message
                : 'Could not create ZIP export',
        );
    } finally {
        progress.hide();
    }
}

async function compressFiles(
    files: ExportFile[],
    progress: ProgressNotice,
): Promise<Blob> {
    const chunks: Uint8Array[] = [];
    let fail: (error: Error) => void = () => undefined;
    const failed = new Promise<never>((_, reject) => {
        fail = reject;
    });
    const zip = new Zip((error, chunk) => {
        if (error) fail(error);
        else chunks.push(chunk);
    });
    const compress = async () => {
        for (const file of files) {
            const entry = new AsyncZipDeflate(file.path);
            zip.add(entry);
            const entryDone = new Promise<void>((resolve) => {
                const handler = entry.ondata;
                entry.ondata = (error, chunk, final) => {
                    handler(error, chunk, final);
                    if (error) fail(error);
                    else if (final) resolve();
                };
            });
            entry.push(file.content, true);
            await entryDone;
            await progress.advance('Compressing...');
        }
        zip.end();
    };
    await Promise.race([compress(), failed]);
    return new Blob(chunks as BlobPart[], { type: 'application/zip' });
}
