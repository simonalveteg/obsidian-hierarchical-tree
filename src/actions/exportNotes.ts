import { zipSync, strToU8 } from 'fflate';
import type { ReferenceCache, TFile } from 'obsidian';
import { UiSection, UiTarget, type ActionDef, type Env, type Selection } from './actionTypes';
import { getSelectedSubtreeFiles } from './selectedNotes';
import { DescendantSelectionModal } from '../ui/DescendantSelectionModal';
import { NoteActionModal } from '../ui/NoteActionModal';
import { SelectionOperation } from '../ui/selectionOperation';

type ExportFile = { path: string; content: string | Uint8Array };

export const downloadZipAction: ActionDef = {
    title: 'Export as ZIP',
    icon: 'folder-archive',
    section: UiSection.Share,
    applies: (selection) => selection.kind !== UiTarget.Group,
    run(selection, env) {
        const roots = getSelectionFiles(selection);
        if (roots.length === 0) return;
        const onConfirm = (files: TFile[]) => downloadZip(files, env);
        openExportSelection(roots, env, onConfirm);
    },
};

function getSelectionFiles(selection: Selection): TFile[] {
    if (selection.kind === UiTarget.Note) return [selection.note.file];
    if (selection.kind === UiTarget.Notes)
        return selection.notes.map((note) => note.file);
    return [];
}

function openExportSelection(
    roots: TFile[],
    env: Env,
    onConfirm: (files: TFile[]) => Promise<void>,
): void {
    const candidates = getSelectedSubtreeFiles(roots, env);
    if (roots.length === 1) {
        new NoteActionModal(
            env.app,
            candidates,
            roots,
            env.parentIndex,
            SelectionOperation.Export,
            onConfirm,
            () => env.ui.notice('Export cancelled'),
        ).open();
        return;
    }
    new DescendantSelectionModal(
        env.app,
        candidates,
        roots,
        env.parentIndex,
        SelectionOperation.Export,
        onConfirm,
        () => env.ui.notice('Export cancelled'),
    ).open();
}

async function buildExportFiles(files: TFile[], env: Env): Promise<ExportFile[]> {
    const selected = new Map(files.map((file) => [file.path, file]));
    const attachments = new Map<string, TFile>();
    const contents = new Map<string, string>();
    const rewrites = new Map<string, Array<{
        start: number;
        end: number;
        original: string;
        text: string;
    }>>();

    for (const file of files) {
        const source = await env.app.vault.read(file);
        contents.set(file.path, source);
        const cache = env.app.metadataCache.getFileCache(file);
        const references: ReferenceCache[] = [
            ...(cache?.links ?? []),
            ...(cache?.embeds ?? []),
        ];
        const fileRewrites: Array<{
            start: number;
            end: number;
            original: string;
            text: string;
        }> = [];

        for (const reference of references) {
            const destination = env.app.metadataCache.getFirstLinkpathDest(
                reference.link.split(/[#^]/, 1)[0] ?? reference.link,
                file.path,
            );
            if (!destination) continue;
            if (destination.extension.toLowerCase() !== 'md') {
                attachments.set(destination.path, destination);
            }
            if (
                !selected.has(destination.path) &&
                destination.extension.toLowerCase() === 'md'
            ) continue;

            const replacement = rewrittenReference(
                file.path,
                destination.path,
                reference,
                source,
            );
            if (replacement) fileRewrites.push(replacement);
        }

        rewrites.set(file.path, fileRewrites);
    }

    const exported: ExportFile[] = [];
    for (const file of files) {
        const source = contents.get(file.path) ?? '';
        exported.push({
            path: file.path,
            content: applyRewrites(source, rewrites.get(file.path) ?? []),
        });
    }
    for (const attachment of attachments.values()) {
        exported.push({
            path: attachment.path,
            content: new Uint8Array(await env.app.vault.readBinary(attachment)),
        });
    }
    return normalizeExportFiles(exported);
}

function rewrittenReference(
    sourcePath: string,
    destinationPath: string,
    reference: ReferenceCache,
    source: string,
): { start: number; end: number; original: string; text: string } | null {
    const start = reference.position.start.offset;
    const end = reference.position.end.offset;
    const original = reference.original;
    if (!original || start < 0 || end <= start || source.slice(start, end) !== original)
        return null;
    const destination = relativePath(sourcePath, destinationPath);
    const fragment = reference.link.match(/([#^].*)$/)?.[1] ?? '';
    const encodedDestination = encodeURI(destination) + fragment;
    const targetIndex = original.indexOf(reference.link);
    if (targetIndex < 0) return null;
    return {
        start,
        end,
        original,
        text:
            original.slice(0, targetIndex) +
            encodedDestination +
            original.slice(targetIndex + reference.link.length),
    };
}

function applyRewrites(
    source: string,
    rewrites: Array<{ start: number; end: number; original: string; text: string }>,
): string {
    const ordered = [...rewrites].sort((a, b) => b.start - a.start);
    let result = source;
    for (const rewrite of ordered) {
        if (result.slice(rewrite.start, rewrite.end) !== rewrite.original) continue;
        result =
            result.slice(0, rewrite.start) +
            rewrite.text +
            result.slice(rewrite.end);
    }
    return result;
}

function relativePath(sourcePath: string, destinationPath: string): string {
    const sourceParts = sourcePath.split('/').slice(0, -1);
    const destinationParts = destinationPath.split('/');
    while (
        sourceParts.length > 0 &&
        destinationParts.length > 0 &&
        sourceParts[0] === destinationParts[0]
    ) {
        sourceParts.shift();
        destinationParts.shift();
    }
    const parts = [
        ...sourceParts.map(() => '..'),
        ...destinationParts,
    ];
    const path = parts.join('/');
    return path.startsWith('.') ? path : `./${path}`;
}

function normalizeExportFiles(files: ExportFile[]): ExportFile[] {
    const byPath = new Map<string, ExportFile>();
    const caseFolded = new Map<string, string>();
    for (const file of files) {
        const path = file.path.replace(/\\/g, '/').replace(/^\/+/, '');
        if (!path || path.split('/').some((part) => part === '..' || part === '.'))
            throw new Error(`Unsafe export path: ${file.path}`);
        const folded = path.toLocaleLowerCase();
        const conflictingPath = caseFolded.get(folded);
        if (conflictingPath && conflictingPath !== path)
            throw new Error(`Export paths collide: ${conflictingPath} and ${path}`);
        caseFolded.set(folded, path);
        byPath.set(path, { ...file, path });
    }
    return [...byPath.values()];
}

async function downloadZip(files: TFile[], env: Env): Promise<void> {
    try {
        const exportFiles = await buildExportFiles(files, env);
        const archive: Record<string, Uint8Array> = {};
        for (const file of exportFiles)
            archive[file.path] = typeof file.content === 'string'
                ? strToU8(file.content)
                : file.content;
        const blob = new Blob([zipSync(archive)], { type: 'application/zip' });
        const url = URL.createObjectURL(blob);
        const anchor = document.body.createEl('a');
        anchor.href = url;
        anchor.download = 'note-hierarchy-export.zip';
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        env.ui.notice(`Prepared ${files.length} ${files.length === 1 ? 'note' : 'notes'} for download`);
    } catch (error) {
        console.error('ZIP export failed', error);
        env.ui.notice(error instanceof Error ? error.message : 'Could not create ZIP export');
    }
}


