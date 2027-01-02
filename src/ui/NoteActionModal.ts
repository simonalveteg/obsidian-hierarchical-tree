import { App, Modal, type TFile } from 'obsidian';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import type { ParentIndex } from '../core/notes';
import ActionSummary from './ActionSummary';
import ExportSummary from './ExportSummary';
import { DescendantSelectionModal } from './DescendantSelectionModal';
import { createModalButtonRow } from './ModalButtonRow';
import { SelectionOperation } from './selectionOperation';

export class NoteActionModal extends Modal {
    private selectedFiles: TFile[];
    private readonly roots: TFile[];
    private summaryEl!: HTMLElement;
    private summaryRoot: Root | null = null;
    private confirmed = false;

    constructor(
        app: App,
        private readonly candidates: TFile[],
        initiallySelected: TFile[],
        private readonly parentIndex: ParentIndex,
        private readonly operation: SelectionOperation,
        private readonly onConfirm: (files: TFile[]) => Promise<void> | void,
        private readonly onCancel?: () => void,
    ) {
        super(app);
        this.roots = [...initiallySelected];
        this.selectedFiles = [...initiallySelected];
    }

    onOpen() {
        const labels = {
            [SelectionOperation.Delete]: 'Delete',
            [SelectionOperation.Export]: 'Export',
            [SelectionOperation.ManageIcon]: 'Manage icons',
            [SelectionOperation.AssignFolder]: 'Assign folder',
        };
        const label = labels[this.operation];
        this.setTitle(`${label} notes`);
        this.summaryEl = this.contentEl.createDiv({
            cls: 'note-tree-action-selection',
        });
        if (
            this.operation === SelectionOperation.Export ||
            this.operation === SelectionOperation.Delete
        )
            this.summaryRoot = createRoot(this.summaryEl);
        this.renderSummary();

        const footer = this.contentEl.createDiv({
            cls: 'modal-button-container',
        });
        createModalButtonRow(footer, {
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
                    label,
                    cta: true,
                    warning: this.operation === SelectionOperation.Delete,
                    onClick: () => void this.confirm(),
                },
            ],
        });
    }

    onClose() {
        this.summaryRoot?.unmount();
        this.summaryRoot = null;
        this.contentEl.empty();
        if (!this.confirmed) this.onCancel?.();
    }

    private renderSummary() {
        if (
            this.operation === SelectionOperation.Export ||
            this.operation === SelectionOperation.Delete
        ) {
            const root = this.summaryRoot;
            if (!root) return;
            const count = this.selectedFiles.length;
            if (this.operation === SelectionOperation.Export) {
                flushSync(() =>
                    root.render(
                        createElement(ExportSummary, {
                            files: this.selectedFiles,
                        }),
                    ),
                );
            } else {
                flushSync(() =>
                    root.render(
                        createElement(ActionSummary, {
                            summary: `Deleting ${count} ${count === 1 ? 'note' : 'notes'}`,
                            files: this.selectedFiles,
                            targetLabel: 'Action:',
                            targetValue: 'Move to trash',
                            filesLabel: 'Notes being deleted',
                        }),
                    ),
                );
            }
            return;
        }

        this.summaryEl.empty();
        const selectedPaths = new Set(
            this.selectedFiles.map((file) => file.path),
        );
        const selectedRoots = this.roots.filter((file) =>
            selectedPaths.has(file.path),
        );
        if (selectedRoots.length > 0) {
            const list = this.summaryEl.createEl('ul');
            for (const file of selectedRoots)
                list.createEl('li', { text: file.path });
        }
        const others = this.selectedFiles.length - selectedRoots.length;
        const noun = others === 1 ? 'descendant' : 'descendants';
        this.summaryEl.createEl('p', {
            cls: 'note-tree-action-count',
            text:
                others > 0
                    ? `${selectedRoots.length > 0 ? '+ ' : ''}${others} ${noun} selected`
                    : selectedRoots.length > 0
                      ? 'No descendants selected'
                      : 'No notes selected',
        });
    }

    private adjustSelection() {
        new DescendantSelectionModal(
            this.app,
            this.candidates,
            this.selectedFiles,
            this.parentIndex,
            this.operation,
            (files) => {
                this.selectedFiles = files;
                this.renderSummary();
            },
        ).open();
    }

    private async confirm() {
        if (this.selectedFiles.length === 0) return;
        const files = this.selectedFiles;
        this.confirmed = true;
        this.close();
        await this.onConfirm(files);
    }
}
