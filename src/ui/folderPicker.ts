import {
    App,
    ButtonComponent,
    Menu,
    Modal,
    Notice,
    setIcon,
    TFile,
    TFolder,
} from 'obsidian';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import type { ParentIndex } from '../core/notes';
import ActionModalLayout from './ActionModalLayout';
import { createModalButtonRow } from './ModalButtonRow';
import type { ActionSummaryProps } from './ActionSummary';
import { DescendantSelectionModal } from './DescendantSelectionModal';
import { SelectionOperation } from './selectionOperation';

type FolderNode = {
    path: string;
    name: string;
    children: FolderNode[];
};

type FolderSelection = { folder: string; files: TFile[] } | null;

class CreateFolderModal extends Modal {
    private input!: HTMLInputElement;
    private createButton!: ButtonComponent;

    constructor(
        app: App,
        private readonly parentPath: string,
        private readonly createFolder: (name: string) => Promise<boolean>,
    ) {
        super(app);
    }

    onOpen() {
        this.setTitle('Create folder');
        this.contentEl.createEl('p', {
            text: `Create inside ${this.parentPath || 'Vault root'}`,
        });
        this.input = this.contentEl.createEl('input', {
            type: 'text',
            placeholder: 'Folder name',
            attr: { 'aria-label': 'Folder name' },
        });
        this.input.addEventListener('input', () => this.updateCreateButton());
        this.input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && !this.createButton.buttonEl.disabled)
                void this.submit();
        });

        const footer = this.contentEl.createDiv({
            cls: 'modal-button-container',
        });
        new ButtonComponent(footer)
            .setButtonText('Cancel')
            .onClick(() => this.close());
        this.createButton = new ButtonComponent(footer)
            .setButtonText('Create folder')
            .setCta()
            .setDisabled(true)
            .onClick(() => void this.submit());
        this.input.focus();
    }

    private updateCreateButton() {
        const name = normalizeFolderPath(this.input.value);
        const path = this.parentPath ? `${this.parentPath}/${name}` : name;
        this.createButton.setDisabled(
            !name ||
                name.includes('/') ||
                this.app.vault.getAbstractFileByPath(path) !== null,
        );
    }

    private async submit() {
        const name = normalizeFolderPath(this.input.value);
        if (!name || name.includes('/')) return;
        if (await this.createFolder(name)) this.close();
        else this.updateCreateButton();
    }
}

class FolderPickerModal extends Modal {
    private settled = false;
    private layoutRoot: Root | null = null;
    private modalContent!: HTMLElement;
    private modalFooter!: HTMLElement;
    private search!: HTMLInputElement;
    private list!: HTMLElement;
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
        this.layoutRoot = createRoot(this.contentEl);
        this.renderActionLayout();

        this.search = this.modalContent.createEl('input', {
            type: 'search',
            placeholder: 'Find a folder...',
            cls: 'note-tree-folder-search',
            attr: { 'aria-label': 'Find or create a folder' },
        });
        this.search.addEventListener('input', () => this.renderFolders());
        this.list = this.modalContent.createDiv({
            cls: 'note-tree-folder-list',
            attr: { role: 'tree', 'aria-label': 'Folders' },
        });
        this.renderFolders();

        const footerButtons = createModalButtonRow(this.modalFooter, {
            left: [
                {
                    id: 'adjust-selection',
                    label: 'Adjust selection',
                    onClick: () => this.adjustSelection(),
                },
            ],
            right: [
                {
                    id: 'cancel',
                    label: 'Cancel',
                    onClick: () => this.close(),
                },
                {
                    id: 'confirm',
                    label: 'Move to folder',
                    cta: true,
                    disabled: true,
                    onClick: () => this.confirmSelection(),
                },
            ],
        });
        this.confirmButton = footerButtons.get('confirm')!;
        this.search.focus();
    }

    onClose() {
        this.layoutRoot?.unmount();
        this.layoutRoot = null;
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
            .filter((path) =>
                path.replace(/\\/g, '/').split('/').some(Boolean),
            );
        this.tree = buildFolderTree(paths);
        if (!this.initialized) {
            for (const folder of this.tree)
                if (folder.children.length > 0) this.expanded.add(folder.path);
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
                text: 'No matching folders.',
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
            cls: `note-tree-folder-row${this.selectedPath === path ? ' is-selected' : ''}`,
            attr: {
                role: 'treeitem',
                'aria-level': String(depth + 1),
                'data-depth': String(depth),
            },
        });
        row.style.setProperty('--folder-depth', String(depth));
        this.addFolderContextMenu(row, path);
        row.addEventListener('click', () => this.activateFolder(path, false));
        setIcon(
            row.createSpan({ cls: 'note-tree-folder-icon' }),
            'folder-closed',
        );
        const option = row.createEl('button', {
            cls: this.folderOptionClass(path),
            attr: {
                type: 'button',
                role: 'option',
                'aria-label': label,
                'aria-selected': String(this.selectedPath === path),
            },
        });
        option.createSpan({ cls: 'note-tree-folder-name', text: label });
    }

    private renderFolderNodes(
        folders: FolderNode[],
        visible: Set<string>,
        depth: number,
    ) {
        for (const folder of folders) {
            if (visible.has(folder.path)) {
                const row = this.list.createDiv({
                    cls: `note-tree-folder-row${this.selectedPath === folder.path ? ' is-selected' : ''}`,
                    attr: {
                        role: 'treeitem',
                        'aria-level': String(depth + 1),
                        'data-depth': String(depth),
                    },
                });
                row.style.setProperty('--folder-depth', String(depth));
                this.addFolderContextMenu(row, folder.path);
                row.addEventListener('click', () =>
                    this.activateFolder(
                        folder.path,
                        folder.children.length > 0,
                    ),
                );
                if (folder.children.length > 0) {
                    const isExpanded = this.expanded.has(folder.path);
                    const toggle = row.createEl('button', {
                        cls: 'note-tree-folder-toggle clickable-icon',
                        attr: {
                            type: 'button',
                            'aria-label': `${isExpanded ? 'Collapse' : 'Expand'} ${folder.name}`,
                            'aria-expanded': String(isExpanded),
                        },
                    });
                    setIcon(
                        toggle,
                        isExpanded ? 'folder-open' : 'folder-closed',
                    );
                } else {
                    setIcon(
                        row.createSpan({ cls: 'note-tree-folder-icon' }),
                        'folder-closed',
                    );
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
                });
                option.createSpan({
                    cls: 'note-tree-folder-name',
                    text: folder.name,
                });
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

    private folderOptionClass(path: string): string {
        return `note-tree-folder-option${this.selectedPath === path ? ' is-selected' : ''}`;
    }

    private renderActionLayout() {
        const root = this.layoutRoot;
        if (!root) return;
        const fileCount = this.selectedFiles.length;
        const hasDestination = this.selectedPath !== null;
        const summary: ActionSummaryProps = {
            summary: `Moving ${fileCount} ${fileCount === 1 ? 'file' : 'files'}`,
            files: this.selectedFiles,
            targetLabel: 'Destination:',
            targetValue: hasDestination
                ? this.selectedPath || 'Vault root'
                : 'Choose a folder',
            targetValueClassName: hasDestination
                ? 'note-tree-folder-move-summary-path'
                : 'note-tree-folder-move-summary-empty',
            filesLabel: 'Files being moved',
        };
        flushSync(() =>
            root.render(
                createElement(ActionModalLayout, {
                    summary,
                    contentClassName: 'note-tree-folder-picker-content',
                    footerClassName: 'modal-button-container',
                    onContentReady: (element) => {
                        if (element) this.modalContent = element;
                    },
                    onFooterReady: (element) => {
                        if (element) this.modalFooter = element;
                    },
                }),
            ),
        );
    }

    private activateFolder(path: string, expandable: boolean) {
        if (expandable) {
            if (this.expanded.has(path)) this.expanded.delete(path);
            else this.expanded.add(path);
        }
        this.selectedPath = path;
        this.renderFolders();
        this.renderActionLayout();
        this.updateConfirmButton();
    }

    private updateConfirmButton() {
        this.confirmButton.setDisabled(this.selectedPath === null);
    }

    private addFolderContextMenu(row: HTMLElement, path: string) {
        row.addEventListener('contextmenu', (event) => {
            event.preventDefault();
            const menu = new Menu();
            menu.addItem((item) =>
                item
                    .setTitle('Create folder')
                    .onClick(() => this.promptCreateFolder(path)),
            );
            menu.showAtMouseEvent(event);
        });
    }

    private promptCreateFolder(parentPath: string) {
        new CreateFolderModal(this.app, parentPath, (name) =>
            this.createFolder(parentPath, name),
        ).open();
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
                this.renderActionLayout();
            },
        ).open();
    }

    private async createFolder(parentPath: string, name: string) {
        const path = parentPath ? `${parentPath}/${name}` : name;
        try {
            await this.app.vault.createFolder(path);
            this.selectedPath = path;
            this.search.value = '';
            let current = '';
            for (const segment of parentPath.split('/').filter(Boolean)) {
                current = current ? `${current}/${segment}` : segment;
                this.expanded.add(current);
            }
            this.renderFolders();
            this.renderActionLayout();
            this.updateConfirmButton();
            return true;
        } catch (error) {
            console.error('Creating folder failed', error);
            new Notice('Could not create folder. It may already exist.');
            return false;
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
        (a, b) =>
            a.split('/').length - b.split('/').length || a.localeCompare(b),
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
