import { App, ButtonComponent, Modal, setIcon, type TFile } from 'obsidian';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import type { ParentIndex } from '../core/notes';
import ExportSummary from './ExportSummary';
import { createModalButtonRow } from './ModalButtonRow';
import { SelectionOperation } from './selectionOperation';

type PickerNode = { file: TFile; children: PickerNode[] };

export class DescendantSelectionModal extends Modal {
    private readonly selected: Set<string>;
    private readonly initialSelection: Set<string>;
    private confirmButton!: ButtonComponent;
    private countEl!: HTMLElement;
    private listEl!: HTMLElement;
    private summaryRoot: Root | null = null;
    private searchQuery = '';
    private readonly tree: PickerNode[];
    private readonly expanded = new Set<string>();
    private readonly parentIndex: ParentIndex;
    private readonly filesByPath: Map<string, TFile>;
    private readonly childrenByPath = new Map<string, TFile[]>();
    private includeDescendants = false;
    private confirmed = false;
    private readonly handleModalKeydown = (event: KeyboardEvent) => {
        if (event.key === 'Tab')
            this.contentEl.addClass('note-tree-selection-keyboard-navigation');
    };
    private readonly handleModalPointerdown = () =>
        this.contentEl.removeClass('note-tree-selection-keyboard-navigation');

    constructor(
        app: App,
        private readonly files: TFile[],
        initiallySelected: TFile[],
        parentIndex: ParentIndex,
        private readonly operation: SelectionOperation,
        private readonly onConfirm: (files: TFile[]) => Promise<void> | void,
        private readonly onCancel?: () => void,
    ) {
        super(app);
        this.initialSelection = new Set(
            initiallySelected.map((file) => file.path),
        );
        this.selected = new Set(this.initialSelection);
        this.parentIndex = parentIndex;
        this.filesByPath = new Map(files.map((file) => [file.path, file]));
        for (const file of files) {
            const parentPaths = new Set(
                (parentIndex.get(file.path) ?? []).map((parent) => parent.path),
            );
            for (const parentPath of parentPaths) {
                if (!this.filesByPath.has(parentPath)) continue;
                const children = this.childrenByPath.get(parentPath) ?? [];
                children.push(file);
                this.childrenByPath.set(parentPath, children);
            }
        }
        this.tree = buildPickerTree(files, parentIndex);
        for (const root of this.tree) {
            if (root.children.length > 0) this.expanded.add(root.file.path);
        }
        this.applyInitialSelection();
    }

    onOpen() {
        this.modalEl.addClass('note-tree-selection-dialog');
        this.contentEl.addClass('note-tree-selection-modal');
        this.contentEl.addEventListener('keydown', this.handleModalKeydown);
        this.contentEl.addEventListener(
            'pointerdown',
            this.handleModalPointerdown,
        );
        this.setTitle('Select notes');
        if (this.operation === SelectionOperation.Export) {
            this.summaryRoot = createRoot(this.contentEl.createDiv());
            this.renderActionSummary();
        }

        const search = this.contentEl.createEl('input', {
            type: 'search',
            placeholder: 'Find a note...',
            cls: 'note-tree-selection-search',
            attr: { 'aria-label': 'Find a note' },
        });
        search.addEventListener('input', () => {
            this.searchQuery = search.value.trim().toLowerCase();
            if (this.searchQuery) this.expandSearchMatches(this.tree);
            this.renderList();
        });

        const descendantsOption = this.contentEl.createEl('label', {
            cls: 'note-tree-include-descendants',
        });
        const descendantsCheckbox = descendantsOption.createEl('input', {
            type: 'checkbox',
            attr: { 'aria-label': 'Include descendants' },
        });
        descendantsCheckbox.checked = false;
        descendantsCheckbox.addEventListener('change', () => {
            this.includeDescendants = descendantsCheckbox.checked;
            this.applyInitialSelection();
            this.syncCheckboxes();
            this.updateConfirmLabel();
            this.renderActionSummary();
        });
        descendantsOption.createSpan({ text: 'Include descendants' });

        this.listEl = this.contentEl.createDiv({
            cls: 'note-tree-selection-list',
            attr: { role: 'tree', 'aria-label': 'Notes' },
        });
        this.renderList();

        const footer = this.contentEl.createDiv({
            cls: 'modal-button-container',
        });
        this.countEl = footer.createDiv({
            cls: 'note-tree-selection-count',
        });
        const footerButtons = createModalButtonRow(footer, {
            renderLeft: (left) => left.appendChild(this.countEl),
            right: [
                {
                    id: 'cancel',
                    label: 'Cancel',
                    onClick: () => this.close(),
                },
                {
                    id: 'confirm',
                    label: 'Select notes',
                    cta: true,
                    warning: this.operation === SelectionOperation.Delete,
                    onClick: () => void this.confirm(),
                },
            ],
        });
        this.confirmButton = footerButtons.get('confirm')!;
        this.updateConfirmLabel();
        search.focus();
    }

    onClose() {
        this.summaryRoot?.unmount();
        this.summaryRoot = null;
        this.contentEl.removeEventListener('keydown', this.handleModalKeydown);
        this.contentEl.removeEventListener(
            'pointerdown',
            this.handleModalPointerdown,
        );
        this.contentEl.empty();
        this.modalEl.removeClass('note-tree-selection-dialog');
        if (!this.confirmed) this.onCancel?.();
    }

    private renderList() {
        const scrollTop = this.listEl.scrollTop;
        this.listEl.empty();
        const matching = new Set(
            this.files
                .filter((file) => {
                    if (!this.searchQuery) return true;
                    const text = `${file.basename} ${file.path}`.toLowerCase();
                    return text.includes(this.searchQuery);
                })
                .map((file) => file.path),
        );
        const visible = new Set<string>();
        const includeVisible = (nodes: PickerNode[]): boolean => {
            let hasVisible = false;
            for (const node of nodes) {
                const childVisible = includeVisible(node.children);
                if (matching.has(node.file.path) || childVisible) {
                    visible.add(node.file.path);
                    hasVisible = true;
                }
            }
            return hasVisible;
        };
        includeVisible(this.tree);

        if (visible.size === 0) {
            this.listEl.createDiv({
                cls: 'note-tree-selection-empty',
                text: this.files.length
                    ? 'No notes match your search.'
                    : 'There are no notes to select.',
            });
        }

        const renderNodes = (nodes: PickerNode[], depth: number) => {
            for (const node of nodes) {
                const { file } = node;
                if (visible.has(file.path)) {
                    const row = this.listEl.createDiv({
                        cls: 'note-tree-selection-row',
                        attr: {
                            role: 'treeitem',
                            'aria-level': String(depth + 1),
                        },
                    });
                    row.style.paddingInlineStart = `${12 + depth * 20}px`;
                    if (node.children.length > 0) {
                        const expanded = this.expanded.has(file.path);
                        const toggle = row.createEl('button', {
                            cls: 'note-tree-branch-toggle clickable-icon',
                            attr: {
                                type: 'button',
                                'aria-label': `${expanded ? 'Collapse' : 'Expand'} ${file.basename}`,
                                'aria-expanded': String(expanded),
                            },
                        });
                        setIcon(
                            toggle,
                            expanded ? 'chevron-down' : 'chevron-right',
                        );
                        toggle.addEventListener('click', () => {
                            if (this.expanded.has(file.path))
                                this.expanded.delete(file.path);
                            else this.expanded.add(file.path);
                            this.renderList();
                        });
                    } else {
                        row.createSpan({ cls: 'note-tree-branch-spacer' });
                    }
                    const label = row.createEl('label', {
                        cls: 'note-tree-selection-label',
                    });
                    const checkbox = label.createEl('input', {
                        type: 'checkbox',
                        attr: {
                            'aria-label': file.basename,
                            'data-note-path': file.path,
                        },
                    });
                    checkbox.checked = this.selected.has(file.path);
                    let shiftClick = false;
                    checkbox.addEventListener('click', (event) => {
                        shiftClick = event.shiftKey;
                    });
                    checkbox.addEventListener('change', () => {
                        this.setNoteSelected(
                            file,
                            checkbox.checked,
                            shiftClick,
                        );
                        shiftClick = false;
                        this.syncCheckboxes();
                        this.updateConfirmLabel();
                        this.renderActionSummary();
                    });
                    const details = label.createDiv({
                        cls: 'note-tree-selection-details',
                    });
                    details.createSpan({
                        cls: 'note-tree-selection-name',
                        text: file.basename,
                    });
                    details.createSpan({
                        cls: 'note-tree-selection-path',
                        text: file.parent?.path || 'Vault root',
                    });
                }
                if (this.expanded.has(file.path))
                    renderNodes(node.children, depth + 1);
            }
        };
        renderNodes(this.tree, 0);
        this.listEl.scrollTop = scrollTop;
    }

    private setNoteSelected(
        file: TFile,
        checked: boolean,
        forceDescendants = false,
    ) {
        const affected =
            this.includeDescendants || forceDescendants
                ? [file, ...this.getDescendants(file)]
                : [file];
        for (const affectedFile of affected) {
            if (checked) this.selected.add(affectedFile.path);
            else this.selected.delete(affectedFile.path);
        }
    }

    private getDescendants(file: TFile): TFile[] {
        const descendants: TFile[] = [];
        const visited = new Set([file.path]);
        const pending = [...(this.childrenByPath.get(file.path) ?? [])];
        while (pending.length > 0) {
            const descendant = pending.pop()!;
            if (visited.has(descendant.path)) continue;
            visited.add(descendant.path);
            descendants.push(descendant);
            pending.push(...(this.childrenByPath.get(descendant.path) ?? []));
        }
        return descendants;
    }

    private applyInitialSelection() {
        this.selected.clear();
        for (const path of this.initialSelection) this.selected.add(path);
        if (!this.includeDescendants) return;

        for (const path of this.initialSelection) {
            const file = this.filesByPath.get(path);
            if (!file) continue;
            for (const descendant of this.getDescendants(file)) {
                this.selected.add(descendant.path);
            }
        }
    }

    private syncCheckboxes() {
        for (const checkbox of Array.from(
            this.listEl.querySelectorAll<HTMLInputElement>(
                'input[data-note-path]',
            ),
        )) {
            checkbox.checked = this.selected.has(
                checkbox.getAttribute('data-note-path') ?? '',
            );
        }
    }

    private expandSearchMatches(nodes: PickerNode[]): boolean {
        let containsMatch = false;
        for (const node of nodes) {
            const text =
                `${node.file.basename} ${node.file.path}`.toLowerCase();
            const matches = text.includes(this.searchQuery);
            const childMatches = this.expandSearchMatches(node.children);
            if (childMatches) this.expanded.add(node.file.path);
            containsMatch ||= matches || childMatches;
        }
        return containsMatch;
    }

    private updateConfirmLabel() {
        const count = this.selected.size;
        const notes = `${count} ${count === 1 ? 'note' : 'notes'}`;
        const label = `Select ${notes}`;
        this.countEl?.setText(`${notes} selected`);
        this.confirmButton?.setButtonText(label);
        this.confirmButton?.setDisabled(count === 0);
    }

    private renderActionSummary() {
        const root = this.summaryRoot;
        if (!root) return;
        const selectedFiles = this.files.filter((file) =>
            this.selected.has(file.path),
        );
        flushSync(() =>
            root.render(
                createElement(ExportSummary, {
                    files: selectedFiles,
                }),
            ),
        );
    }

    private async confirm() {
        if (this.selected.size === 0) return;
        const files = this.files.filter((file) => this.selected.has(file.path));
        this.confirmed = true;
        this.close();
        await this.onConfirm(files);
    }
}

function buildPickerTree(
    files: TFile[],
    parentIndex: ParentIndex,
): PickerNode[] {
    const byPath = new Map(files.map((file) => [file.path, file]));
    const parentByPath = new Map<string, string>();

    for (const file of [...files].sort((a, b) =>
        a.path.localeCompare(b.path),
    )) {
        const parents = (parentIndex.get(file.path) ?? [])
            .filter((parent) => byPath.has(parent.path))
            .sort((a, b) => a.path.localeCompare(b.path));
        for (const parent of parents) {
            let path: string | undefined = parent.path;
            const visited = new Set<string>();
            let createsCycle = false;
            while (path && !visited.has(path)) {
                if (path === file.path) {
                    createsCycle = true;
                    break;
                }
                visited.add(path);
                path = parentByPath.get(path);
            }
            if (!createsCycle) {
                parentByPath.set(file.path, parent.path);
                break;
            }
        }
    }

    const nodes = new Map(
        files.map((file) => [
            file.path,
            { file, children: [] as PickerNode[] },
        ]),
    );
    const roots: PickerNode[] = [];
    for (const file of [...files].sort((a, b) =>
        a.path.localeCompare(b.path),
    )) {
        const node = nodes.get(file.path)!;
        const parentPath = parentByPath.get(file.path);
        const parent = parentPath ? nodes.get(parentPath) : undefined;
        if (parent) parent.children.push(node);
        else roots.push(node);
    }
    return roots;
}
