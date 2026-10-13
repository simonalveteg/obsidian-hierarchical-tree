import {
    App,
    ButtonComponent,
    Modal,
    Notice,
    setIcon,
    TFile,
    TFolder,
} from 'obsidian';
import type { ParentIndex } from '../core/notes';
import { DescendantSelectionModal } from './DescendantSelectionModal';
import { SelectionOperation } from './selectionOperation';

type FolderNode = {
    path: string;
    name: string;
    children: FolderNode[];
};

type FolderSelection = { folder: string; files: TFile[] } | null;

class FolderPickerModal extends Modal {
    private settled = false;
    private search!: HTMLInputElement;
    private list!: HTMLElement;
    private createButton!: ButtonComponent;
    private confirmButton!: ButtonComponent;
    private selectedPath: string | null = null;
    private selectedFiles: TFile[];
    private tree: FolderNode[] = [];
    private readonly expanded = new Set<string>();
    private initialized = false;

    constructor(
        app: App,
        private readonly candidates: TFile[],
        initiallySelected: TFile[],
        private readonly parentIndex: ParentIndex,
        private readonly resolveFolder: (selection: FolderSelection) => void,
    ) {
        super(app);
        this.selectedFiles = [...initiallySelected];
    }

    onOpen() {
        this.setTitle('Move to folder');
        this.search = this.contentEl.createEl('input', {
            type: 'search',
            placeholder: 'Find or create a folder...',
            cls: 'note-tree-folder-search',
            attr: { 'aria-label': 'Find or create a folder' },
        });
        this.search.addEventListener('input', () => {
            this.renderFolders();
            this.updateCreateButton();
        });
        this.list = this.contentEl.createDiv({
            cls: 'note-tree-folder-list',
            attr: { role: 'tree', 'aria-label': 'Folders' },
        });
        this.renderFolders();

        const footer = this.contentEl.createDiv({
            cls: 'modal-button-container',
        });
        this.createButton = new ButtonComponent(footer).onClick(
            () => void this.createFolder(),
        );
        new ButtonComponent(footer)
            .setButtonText('Adjust selection')
            .onClick(() => this.adjustSelection());
        this.confirmButton = new ButtonComponent(footer)
            .setButtonText('Move to folder')
            .setCta()
            .setDisabled(true)
            .onClick(() => this.confirmSelection());
        new ButtonComponent(footer)
            .setButtonText('Cancel')
            .onClick(() => this.close());
        this.updateCreateButton();
        this.search.focus();
    }

    onClose() {
        this.contentEl.empty();
        if (!this.settled) this.resolveFolder(null);
    }

    private renderFolders() {
        this.list.empty();
        const query = this.search.value.trim().toLowerCase();
        const paths = this.app.vault
            .getAllLoadedFiles()
            .filter((file): file is TFolder => file instanceof TFolder)
            .map((folder) => folder.path)
            .filter(Boolean);
        this.tree = buildFolderTree(paths);
        if (!this.initialized) {
            for (const folder of this.tree)
                if (folder.children.length > 0)
                    this.expanded.add(folder.path);
            this.initialized = true;
        }

        const matching = new Set(
            paths
                .filter((path) => path.toLowerCase().includes(query))
                .map((path) => path),
        );
        if (query) this.expandMatchingFolders(this.tree, matching);
        const visible = new Set<string>();
        const includeVisible = (folders: FolderNode[]): boolean => {
            let containsVisible = false;
            for (const folder of folders) {
                const childVisible = includeVisible(folder.children);
                if (matching.has(folder.path) || childVisible) {
                    visible.add(folder.path);
                    containsVisible = true;
                }
            }
            return containsVisible;
        };
        includeVisible(this.tree);

        if (!query || 'vault root'.includes(query))
            this.addFolderOption('', 'Vault root', 0);
        this.renderFolderNodes(this.tree, visible, 0);

        if (visible.size === 0 && query && !'vault root'.includes(query)) {
            this.list.createDiv({
                cls: 'note-tree-folder-empty',
                text: 'No matching folders. Create one below.',
            });
        } else if (paths.length === 0 && !query) {
            this.list.createDiv({
                cls: 'note-tree-folder-empty',
                text: 'No folders in this vault yet.',
            });
        }
    }

    private addFolderOption(path: string, label: string, depth: number) {
        const row = this.list.createDiv({
            cls: 'note-tree-folder-row',
            attr: {
                role: 'treeitem',
                'aria-level': String(depth + 1),
            },
        });
        row.style.paddingInlineStart = `${8 + depth * 20}px`;
        row.createSpan({ cls: 'note-tree-folder-spacer' });
        const option = row.createEl('button', {
            cls: this.folderOptionClass(path),
            attr: {
                type: 'button',
                role: 'option',
                'aria-label': label,
                'aria-selected': String(this.selectedPath === path),
            },
            title: path || 'Vault root',
        });
        setIcon(option.createSpan({ cls: 'note-tree-folder-icon' }), 'folder');
        option.createSpan({ text: label });
        option.addEventListener('click', () => this.selectFolder(path));
    }

    private renderFolderNodes(
        folders: FolderNode[],
        visible: Set<string>,
        depth: number,
    ) {
        for (const folder of folders) {
            if (visible.has(folder.path)) {
                const row = this.list.createDiv({
                    cls: 'note-tree-folder-row',
                    attr: {
                        role: 'treeitem',
                        'aria-level': String(depth + 1),
                    },
                });
                row.style.paddingInlineStart = `${8 + depth * 20}px`;
                if (folder.children.length > 0) {
                    const isExpanded = this.expanded.has(folder.path);
                    const toggle = row.createEl('button', {
                        cls: 'note-tree-folder-toggle clickable-icon',
                        attr: {
                            type: 'button',
                            'aria-label': `${isExpanded ? 'Collapse' : 'Expand'} ${folder.name}`,
                            'aria-expanded': String(isExpanded),
                            title: `${isExpanded ? 'Collapse' : 'Expand'} ${folder.name}`,
                        },
                    });
                    setIcon(toggle, isExpanded ? 'chevron-down' : 'chevron-right');
                    toggle.addEventListener('click', () => {
                        if (this.expanded.has(folder.path))
                            this.expanded.delete(folder.path);
                        else this.expanded.add(folder.path);
                        this.renderFolders();
                    });
                } else {
                    row.createSpan({ cls: 'note-tree-folder-spacer' });
                }

                const option = row.createEl('button', {
                    cls: this.folderOptionClass(folder.path),
                    attr: {
                        type: 'button',
                        role: 'option',
                        'aria-label': folder.path,
                        'aria-selected': String(
                            this.selectedPath === folder.path,
                        ),
                    },
                    title: folder.path,
                });
                setIcon(
                    option.createSpan({ cls: 'note-tree-folder-icon' }),
                    'folder',
                );
                option.createSpan({ text: folder.name });
                option.addEventListener('click', () =>
                    this.selectFolder(folder.path),
                );
            }
            if (this.expanded.has(folder.path))
                this.renderFolderNodes(folder.children, visible, depth + 1);
        }
    }

    private expandMatchingFolders(
        folders: FolderNode[],
        matching: Set<string>,
    ): boolean {
        let containsMatch = false;
        for (const folder of folders) {
            const childMatches = this.expandMatchingFolders(
                folder.children,
                matching,
            );
            if (childMatches) this.expanded.add(folder.path);
            containsMatch ||= matching.has(folder.path) || childMatches;
        }
        return containsMatch;
    }

    private updateCreateButton() {
        const path = normalizeFolderPath(this.search.value);
        this.createButton
            .setButtonText(path ? `Create "${path}"` : 'Create folder')
            .setDisabled(!path || this.app.vault.getAbstractFileByPath(path) !== null);
    }

    private folderOptionClass(path: string): string {
        return `note-tree-folder-option${this.selectedPath === path ? ' is-selected' : ''}`;
    }

    private selectFolder(path: string) {
        this.selectedPath = path;
        this.renderFolders();
        this.updateConfirmButton();
    }

    private updateConfirmButton() {
        this.confirmButton.setDisabled(this.selectedPath === null);
    }

    private confirmSelection() {
        if (this.selectedPath !== null) this.finish(this.selectedPath);
    }

    private adjustSelection() {
        new DescendantSelectionModal(
            this.app,
            this.candidates,
            this.selectedFiles,
            this.parentIndex,
            SelectionOperation.AssignFolder,
            (files) => {
                this.selectedFiles = files;
            },
        ).open();
    }

    private async createFolder() {
        const path = normalizeFolderPath(this.search.value);
        if (!path) return;

        try {
            let current = '';
            for (const segment of path.split('/')) {
                current = current ? `${current}/${segment}` : segment;
                const existing = this.app.vault.getAbstractFileByPath(current);
                if (existing instanceof TFolder) continue;
                if (existing) throw new Error(`A file already exists at ${current}`);
                await this.app.vault.createFolder(current);
            }
            this.selectedPath = path;
            this.renderFolders();
            this.updateCreateButton();
            this.updateConfirmButton();
        } catch (error) {
            console.error('Creating folder failed', error);
            new Notice('Could not create folder');
        }
    }

    private finish(path: string) {
        this.settled = true;
        this.resolveFolder({ folder: path, files: this.selectedFiles });
        this.close();
    }
}

function normalizeFolderPath(path: string): string {
    const segments = path
        .replace(/\\/g, '/')
        .split('/')
        .map((segment) => segment.trim())
        .filter(Boolean);
    if (segments.some((segment) => segment === '.' || segment === '..'))
        return '';
    return segments.join('/');
}

export function pickFolder(
    app: App,
    candidates: TFile[],
    selectedFiles: TFile[],
    parentIndex: ParentIndex,
): Promise<FolderSelection> {
    return new Promise((resolve) =>
        new FolderPickerModal(
            app,
            candidates,
            selectedFiles,
            parentIndex,
            resolve,
        ).open(),
    );
}

function buildFolderTree(paths: string[]): FolderNode[] {
    const sorted = [...new Set(paths)].sort(
        (a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b),
    );
    const nodes = new Map<string, FolderNode>();
    const roots: FolderNode[] = [];
    for (const path of sorted) {
        const segments = path.split('/');
        const name = segments[segments.length - 1] ?? path;
        const node: FolderNode = { path, name, children: [] };
        nodes.set(path, node);
        const parentPath = path.includes('/')
            ? path.slice(0, path.lastIndexOf('/'))
            : '';
        const parent = nodes.get(parentPath);
        if (parent) parent.children.push(node);
        else roots.push(node);
    }
    return roots;
}