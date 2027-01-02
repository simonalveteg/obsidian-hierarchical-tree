import { TFile, type App } from 'obsidian';
import type { Change } from '../core/history';
import { linkToFile, resolveLink } from '../core/links';

export type PrepareParentChange = (note: TFile, parent: TFile) => () => void;

function folderOf(path: string): string {
    return path.slice(0, Math.max(path.lastIndexOf('/'), 0));
}

function folderLabel(folder: string): string {
    return folder || 'Vault root';
}

function requireFile(app: App, path: string): TFile {
    const file = app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error(`${path} no longer exists`);
    return file;
}

async function ensureFolder(app: App, folder: string): Promise<void> {
    const parts = folder.split('/').filter(Boolean);
    for (let depth = 1; depth <= parts.length; depth++) {
        const path = parts.slice(0, depth).join('/');
        if (!app.vault.getAbstractFileByPath(path))
            await app.vault.createFolder(path);
    }
}

export function moveChange(app: App, path: string, oldFolder: string): Change {
    return {
        paths: [path, oldFolder, folderOf(path)],
        describe: ([, from = '', to = '']) => [
            'Moved from ',
            { value: folderLabel(from), old: true },
            ' to ',
            { value: folderLabel(to) },
        ],
        async revert([current = '', from = '', to = '']) {
            const file = requireFile(app, current);
            if (folderOf(file.path) !== to)
                throw new Error('It has been moved since');
            const destination = from ? `${from}/${file.name}` : file.name;
            if (app.vault.getAbstractFileByPath(destination))
                throw new Error(`A note already exists at ${destination}`);
            await ensureFolder(app, from);
            await app.fileManager.renameFile(file, destination);
        },
    };
}

export function parentChange(
    app: App,
    options: {
        parentKey: string;
        note: TFile;
        added?: TFile;
        removed?: { parent: TFile; entries: unknown[] };
        hadProperty: boolean;
        prepare?: PrepareParentChange;
    },
): Change {
    const { parentKey, note, added, removed, hadProperty, prepare } = options;
    const name = (path: string) =>
        path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '');
    return {
        paths: [note.path, added?.path ?? '', removed?.parent.path ?? ''],
        describe([, addedPath = '', removedPath = '']) {
            const oldParent = { value: name(removedPath), old: true };
            const newParent = { value: name(addedPath) };
            if (added && removed)
                return ['Parent changed from ', oldParent, ' to ', newParent];
            return added
                ? ['Added parent ', newParent]
                : ['Removed parent ', oldParent];
        },
        async revert([current = '', addedPath = '', removedPath = '']) {
            const file = requireFile(app, current);
            const addedFile = added && requireFile(app, addedPath);
            const removedFile = removed && requireFile(app, removedPath);
            const rollback = removedFile && prepare?.(file, removedFile);
            const resolvesTo = (entry: unknown, parent: TFile) =>
                resolveLink(app, entry, file.path)?.path === parent.path;
            try {
                await app.fileManager.processFrontMatter(
                    file,
                    (frontmatter: Record<string, unknown>) => {
                        const raw: unknown = frontmatter[parentKey];
                        let entries: unknown[] =
                            raw === undefined || raw === null
                                ? []
                                : Array.isArray(raw)
                                  ? [...(raw as unknown[])]
                                  : [raw];
                        if (addedFile) {
                            const remaining = entries.filter(
                                (entry) => !resolvesTo(entry, addedFile),
                            );
                            if (remaining.length === entries.length)
                                throw new Error('Its parent has changed since');
                            entries = remaining;
                        }
                        if (
                            removedFile &&
                            !entries.some((entry) =>
                                resolvesTo(entry, removedFile),
                            )
                        ) {
                            const original = removed.entries.find((entry) =>
                                resolvesTo(entry, removedFile),
                            );
                            entries.push(
                                original ??
                                    linkToFile(app, removedFile, file.path),
                            );
                        }
                        if (entries.length === 0 && !hadProperty)
                            delete frontmatter[parentKey];
                        else frontmatter[parentKey] = entries;
                    },
                );
            } catch (error) {
                rollback?.();
                throw error;
            }
        },
    };
}

export function iconChange(
    app: App,
    path: string,
    property: string,
    previous: unknown,
    icon: string | null,
): Change {
    return {
        paths: [path],
        describe: () =>
            icon === null
                ? ['Removed icon']
                : ['Set icon to ', { value: icon, icon: true }],
        async revert([current = '']) {
            await app.fileManager.processFrontMatter(
                requireFile(app, current),
                (frontmatter: Record<string, unknown>) => {
                    if ((frontmatter[property] ?? null) !== icon)
                        throw new Error('Its icon has changed since');
                    if (previous === undefined) delete frontmatter[property];
                    else frontmatter[property] = previous;
                },
            );
        },
    };
}

export function deleteChange(
    app: App,
    path: string,
    data: ArrayBuffer,
    times: { ctime: number; mtime: number },
): Change {
    return {
        paths: [path],
        describe: () => ['Deleted'],
        async revert([current = '']) {
            if (app.vault.getAbstractFileByPath(current))
                throw new Error('A note already exists at this path');
            await ensureFolder(app, folderOf(current));
            await app.vault.createBinary(current, data, times);
        },
    };
}
