import { getLinkpath, type App, type TFile } from 'obsidian';

export type ExportSelectionSnapshot = {
    hierarchy: TFile[];
    linked: TFile[];
    attachments: TFile[];
    selectedNotes: TFile[];
    selectedAttachments: TFile[];
};

function sorted(files: Iterable<TFile>): TFile[] {
    return [...files].sort((a, b) => a.path.localeCompare(b.path));
}

export class ExportSelection {
    private readonly hierarchy: TFile[];
    private readonly hierarchyPaths: Set<string>;
    private readonly rootPaths: Set<string>;
    private readonly selectedHierarchy: Set<string>;
    private readonly selectedLinked = new Set<string>();
    private readonly excludedAttachments = new Set<string>();
    private readonly references = new Map<string, TFile[]>();

    constructor(
        private readonly app: App,
        hierarchy: TFile[],
        roots: TFile[],
    ) {
        this.hierarchy = sorted(
            new Map(hierarchy.map((file) => [file.path, file])).values(),
        );
        this.hierarchyPaths = new Set(this.hierarchy.map((file) => file.path));
        this.rootPaths = new Set(roots.map((file) => file.path));
        this.selectedHierarchy = new Set(this.hierarchyPaths);
    }

    isRoot(file: TFile): boolean {
        return this.rootPaths.has(file.path);
    }

    isSelected(file: TFile): boolean {
        return (
            this.selectedHierarchy.has(file.path) ||
            this.selectedLinked.has(file.path)
        );
    }

    isAttachmentSelected(file: TFile): boolean {
        return !this.excludedAttachments.has(file.path);
    }

    setHierarchy(file: TFile, selected: boolean): void {
        if (!this.hierarchyPaths.has(file.path) || this.isRoot(file)) return;
        if (selected) this.selectedHierarchy.add(file.path);
        else this.selectedHierarchy.delete(file.path);
    }

    setLinked(file: TFile, selected: boolean): void {
        if (selected) this.selectedLinked.add(file.path);
        else this.selectedLinked.delete(file.path);
    }

    setAttachment(file: TFile, selected: boolean): void {
        if (selected) this.excludedAttachments.delete(file.path);
        else this.excludedAttachments.add(file.path);
    }

    getLinkedNotes(file: TFile): TFile[] {
        return this.getReferences(file).filter(
            (destination) =>
                destination.extension.toLowerCase() === 'md' &&
                !this.hierarchyPaths.has(destination.path),
        );
    }

    getAttachments(file: TFile): TFile[] {
        return this.getReferences(file).filter(
            (destination) => destination.extension.toLowerCase() !== 'md',
        );
    }

    snapshot(): ExportSelectionSnapshot {
        const selectedHierarchy = this.hierarchy.filter((file) =>
            this.selectedHierarchy.has(file.path),
        );
        const linked = new Map<string, TFile>();
        const reachableSelected = new Set<string>();
        const pending = [...selectedHierarchy];
        for (let index = 0; index < pending.length; index++) {
            const file = pending[index]!;
            for (const destination of this.getLinkedNotes(file)) {
                linked.set(destination.path, destination);
                if (
                    this.selectedLinked.has(destination.path) &&
                    !reachableSelected.has(destination.path)
                ) {
                    reachableSelected.add(destination.path);
                    pending.push(destination);
                }
            }
        }
        for (const path of this.selectedLinked) {
            if (!reachableSelected.has(path)) this.selectedLinked.delete(path);
        }
        const selectedNotes = [
            ...selectedHierarchy,
            ...sorted(linked.values()).filter((file) =>
                this.selectedLinked.has(file.path),
            ),
        ];
        const attachments = new Map<string, TFile>();
        for (const file of selectedNotes) {
            for (const destination of this.getAttachments(file))
                attachments.set(destination.path, destination);
        }
        const attachmentFiles = sorted(attachments.values());
        const selectedAttachments = attachmentFiles.filter((file) =>
            this.isAttachmentSelected(file),
        );
        return {
            hierarchy: this.hierarchy,
            linked: sorted(linked.values()),
            attachments: attachmentFiles,
            selectedNotes,
            selectedAttachments,
        };
    }

    private getReferences(file: TFile): TFile[] {
        const existing = this.references.get(file.path);
        if (existing) return existing;
        const cache = this.app.metadataCache.getFileCache(file);
        const references = new Map<string, TFile>();
        for (const reference of [
            ...(cache?.links ?? []),
            ...(cache?.embeds ?? []),
            ...(cache?.frontmatterLinks ?? []),
        ]) {
            const link = reference.link;
            if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(link)) continue;
            const path = getLinkpath(link);
            const destination = path
                ? this.app.metadataCache.getFirstLinkpathDest(path, file.path)
                : file;
            if (destination) references.set(destination.path, destination);
        }
        const files = sorted(references.values());
        this.references.set(file.path, files);
        return files;
    }
}
