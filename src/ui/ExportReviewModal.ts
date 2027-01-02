import { App, Modal, setIcon, type TFile } from 'obsidian';
import { ExportSelection } from '../actions/exportSelection';
import type { ParentIndex } from '../core/notes';
import { createModalButtonRow } from './ModalButtonRow';

type ExportKind = 'hierarchy' | 'linked' | 'attachment';
type ExportNode = { file: TFile; kind: ExportKind };
type ExportRow = {
    item: HTMLLIElement;
    row: HTMLElement;
    label: HTMLLabelElement;
    checkbox: HTMLInputElement;
    branch: HTMLElement;
    childList: HTMLUListElement | null;
};

export class ExportReviewModal extends Modal {
    private readonly exportSelection: ExportSelection;
    private readonly roots: TFile[];
    private readonly children = new Map<string, TFile[]>();
    private readonly collapsed = new Set<string>();
    private readonly rows = new Map<string, ExportRow>();
    private content!: HTMLElement;
    private summary!: HTMLElement;
    private tree!: HTMLUListElement;
    private readonly handleKeydown = (event: KeyboardEvent) => {
        if (event.key === 'Tab')
            this.content.addClass('note-tree-selection-keyboard-navigation');
    };
    private readonly handlePointerdown = () =>
        this.content.removeClass('note-tree-selection-keyboard-navigation');

    constructor(
        app: App,
        hierarchy: TFile[],
        roots: TFile[],
        parentIndex: ParentIndex,
        private readonly onConfirm: (
            notes: TFile[],
            attachments: TFile[],
        ) => Promise<void> | void,
    ) {
        super(app);
        this.exportSelection = new ExportSelection(app, hierarchy, roots);
        const byPath = new Map(hierarchy.map((file) => [file.path, file]));
        this.roots = [
            ...new Map(roots.map((file) => [file.path, file])).values(),
        ].sort((a, b) => a.path.localeCompare(b.path));
        for (const file of byPath.values()) {
            const parents = new Set(
                (parentIndex.get(file.path) ?? []).map((parent) => parent.path),
            );
            for (const parent of parents) {
                if (!byPath.has(parent)) continue;
                const children = this.children.get(parent) ?? [];
                children.push(file);
                this.children.set(parent, children);
            }
        }
        for (const children of this.children.values())
            children.sort((a, b) => a.path.localeCompare(b.path));
    }

    onOpen(): void {
        this.setTitle('Export as zip');
        this.modalEl.addClass('note-tree-selection-dialog');
        this.content = this.contentEl.createDiv({
            cls: 'note-tree-export-review note-tree-selection-modal',
        });
        this.content.addEventListener('keydown', this.handleKeydown);
        this.content.addEventListener('pointerdown', this.handlePointerdown);
        this.summary = this.content.createEl('p', {
            cls: 'note-tree-selection-count',
        });
        this.tree = this.content.ownerDocument.createElement('ul');
        this.tree.className = 'note-tree-export-tree';
        this.tree.setAttribute('aria-label', 'Files to export');
        const footer = this.contentEl.createDiv({
            cls: 'modal-button-container',
        });
        createModalButtonRow(footer, {
            right: [
                { id: 'cancel', label: 'Cancel', onClick: () => this.close() },
                {
                    id: 'export',
                    label: 'Export',
                    cta: true,
                    onClick: () => void this.confirm(),
                },
            ],
        });
        this.render();
        this.content.appendChild(this.tree);
    }

    onClose(): void {
        this.content.removeEventListener('keydown', this.handleKeydown);
        this.content.removeEventListener('pointerdown', this.handlePointerdown);
        this.rows.clear();
        this.contentEl.empty();
        this.modalEl.removeClass('note-tree-selection-dialog');
    }

    private render(): void {
        const focused = this.content.ownerDocument.activeElement;
        const active =
            focused && this.content.contains(focused)
                ? {
                      occurrence: focused.getAttribute(
                          'data-export-occurrence',
                      ),
                      control: focused.getAttribute('data-export-control'),
                  }
                : null;
        const scrollTop = this.content.scrollTop;
        const snapshot = this.exportSelection.snapshot();
        const availableAttachments = new Set(
            snapshot.attachments.map((file) => file.path),
        );
        const noteCount = snapshot.selectedNotes.length;
        const attachmentCount = snapshot.selectedAttachments.length;
        this.summary.setText(
            `${noteCount} ${noteCount === 1 ? 'note' : 'notes'} and ${attachmentCount} ${attachmentCount === 1 ? 'attachment' : 'attachments'} selected`,
        );
        const visited = new Set<string>();
        let nextRoot = this.tree.firstElementChild;
        for (const root of this.roots) {
            const item = this.renderNode(
                this.tree,
                nextRoot,
                { file: root, kind: 'hierarchy' },
                [],
                new Set(),
                availableAttachments,
                visited,
            );
            nextRoot = item.nextElementSibling;
        }
        for (const [occurrence, row] of this.rows) {
            if (visited.has(occurrence)) continue;
            row.item.remove();
            this.rows.delete(occurrence);
        }
        if (this.content.scrollTop !== scrollTop)
            this.content.scrollTop = scrollTop;
        if (active?.occurrence && active.control) {
            const row = this.rows.get(active.occurrence);
            const element =
                active.control === 'toggle' ? row?.branch : row?.checkbox;
            if (
                element &&
                element !== this.content.ownerDocument.activeElement
            ) {
                element.focus({ preventScroll: true });
            }
        }
    }

    private renderNode(
        list: HTMLElement,
        before: Element | null,
        node: ExportNode,
        parentOccurrence: string[],
        ancestors: ReadonlySet<string>,
        availableAttachments: ReadonlySet<string>,
        visited: Set<string>,
    ): HTMLLIElement {
        const { file, kind } = node;
        const occurrenceParts = [...parentOccurrence, `${kind}:${file.path}`];
        const occurrence = JSON.stringify(occurrenceParts);
        const nextAncestors = new Set(ancestors);
        nextAncestors.add(file.path);
        const children = this.getChildren(node, nextAncestors);
        const expanded = !this.collapsed.has(occurrence);
        let record = this.rows.get(occurrence);
        if (!record) {
            record = this.createRow(node, occurrence);
            this.rows.set(occurrence, record);
        }
        visited.add(occurrence);
        const { item, row, checkbox } = record;
        if (before !== item) list.insertBefore(item, before);
        if (children.length > 0) {
            if (record.branch.tagName !== 'BUTTON') {
                const toggle = row.ownerDocument.createElement('button');
                toggle.className = 'note-tree-branch-toggle clickable-icon';
                toggle.type = 'button';
                toggle.dataset.exportOccurrence = occurrence;
                toggle.dataset.exportControl = 'toggle';
                toggle.addEventListener('click', () => {
                    if (this.collapsed.has(occurrence))
                        this.collapsed.delete(occurrence);
                    else this.collapsed.add(occurrence);
                    this.render();
                });
                record.branch.replaceWith(toggle);
                record.branch = toggle;
            }
            const expandedText = String(expanded);
            if (record.branch.getAttribute('aria-expanded') !== expandedText) {
                record.branch.setAttribute('aria-expanded', expandedText);
                record.branch.setAttribute(
                    'aria-label',
                    `${expanded ? 'Collapse' : 'Expand'} ${file.name}`,
                );
                setIcon(
                    record.branch,
                    expanded ? 'chevron-down' : 'chevron-right',
                );
            }
        } else if (record.branch.tagName === 'BUTTON') {
            const spacer = row.ownerDocument.createElement('span');
            spacer.className = 'note-tree-branch-spacer';
            record.branch.replaceWith(spacer);
            record.branch = spacer;
        }
        const attachmentAvailable = availableAttachments.has(file.path);
        checkbox.checked =
            kind === 'attachment'
                ? attachmentAvailable &&
                  this.exportSelection.isAttachmentSelected(file)
                : this.exportSelection.isSelected(file);
        checkbox.disabled =
            (kind === 'hierarchy' && this.exportSelection.isRoot(file)) ||
            (kind === 'attachment' && !attachmentAvailable);
        record.label.classList.toggle('is-disabled', checkbox.disabled);
        if (expanded && children.length > 0) {
            if (!record.childList)
                record.childList = item.createEl('ul', {
                    cls: 'note-tree-export-tree',
                });
            let nextChild = record.childList.firstElementChild;
            for (const child of children) {
                const childItem = this.renderNode(
                    record.childList,
                    nextChild,
                    child,
                    occurrenceParts,
                    nextAncestors,
                    availableAttachments,
                    visited,
                );
                nextChild = childItem.nextElementSibling;
            }
        } else if (record.childList) {
            record.childList.remove();
            record.childList = null;
        }
        return item;
    }

    private createRow(node: ExportNode, occurrence: string): ExportRow {
        const { file, kind } = node;
        const item = this.content.ownerDocument.createElement('li');
        const row = item.createDiv({ cls: 'note-tree-selection-row' });
        const branch = row.createSpan({ cls: 'note-tree-branch-spacer' });
        const label = row.createEl('label', {
            cls: 'note-tree-selection-label',
        });
        const checkbox = label.createEl('input', {
            type: 'checkbox',
            attr: {
                'data-export-kind': kind,
                'data-export-path': file.path,
                'data-export-occurrence': occurrence,
                'data-export-control': 'checkbox',
            },
        });
        checkbox.addEventListener('change', () => {
            if (kind === 'hierarchy')
                this.exportSelection.setHierarchy(file, checkbox.checked);
            else if (kind === 'linked') {
                this.exportSelection.setLinked(file, checkbox.checked);
                if (checkbox.checked) this.collapsed.delete(occurrence);
            } else this.exportSelection.setAttachment(file, checkbox.checked);
            this.render();
        });
        const details = label.createDiv({
            cls: 'note-tree-selection-details',
        });
        details.createSpan({
            cls: 'note-tree-selection-name',
            text: file.name,
        });
        details.createSpan({
            cls: 'note-tree-selection-path',
            text:
                kind === 'linked'
                    ? `Linked note: ${file.path}`
                    : kind === 'attachment'
                      ? `Attachment: ${file.path}`
                      : file.path,
        });
        if (kind === 'attachment') {
            const icon = label.createSpan({
                cls: 'note-tree-export-attachment-icon',
                attr: { 'aria-hidden': 'true' },
            });
            setIcon(icon, 'paperclip');
        }
        return { item, row, label, checkbox, branch, childList: null };
    }

    private getChildren(
        node: ExportNode,
        ancestors: ReadonlySet<string>,
    ): ExportNode[] {
        if (node.kind === 'attachment') return [];
        const children: ExportNode[] = [];
        if (node.kind === 'hierarchy') {
            for (const file of this.children.get(node.file.path) ?? []) {
                if (!ancestors.has(file.path))
                    children.push({ file, kind: 'hierarchy' });
            }
        }
        if (this.exportSelection.isSelected(node.file)) {
            for (const file of this.exportSelection.getLinkedNotes(node.file)) {
                if (!ancestors.has(file.path))
                    children.push({ file, kind: 'linked' });
            }
        }
        for (const file of this.exportSelection.getAttachments(node.file))
            children.push({ file, kind: 'attachment' });
        return children;
    }

    private async confirm(): Promise<void> {
        const { selectedNotes, selectedAttachments } =
            this.exportSelection.snapshot();
        this.close();
        await this.onConfirm(selectedNotes, selectedAttachments);
    }
}
