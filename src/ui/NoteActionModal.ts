import { App, ButtonComponent, Modal, type TFile } from 'obsidian';
import type { ParentIndex } from '../core/notes';
import { DescendantSelectionModal } from './DescendantSelectionModal';
import { SelectionOperation } from './selectionOperation';

export class NoteActionModal extends Modal {
    private selectedFiles: TFile[];
    private summaryEl!: HTMLElement;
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
        this.renderSummary();

        const footer = this.contentEl.createDiv({ cls: 'modal-button-container' });
        new ButtonComponent(footer)
            .setButtonText('Adjust selection')
            .onClick(() => this.adjustSelection());
        new ButtonComponent(footer)
            .setButtonText('Cancel')
            .onClick(() => this.close());
        const confirm = new ButtonComponent(footer)
            .setButtonText(label)
            .setCta()
            .onClick(() => void this.confirm());
        if (this.operation === SelectionOperation.Delete) confirm.setWarning();
    }

    onClose() {
        this.contentEl.empty();
        if (!this.confirmed) this.onCancel?.();
    }

    private renderSummary() {
        this.summaryEl.empty();
        this.summaryEl.createEl('p', {
            text: `${this.selectedFiles.length} ${this.selectedFiles.length === 1 ? 'note' : 'notes'} selected`,
        });
        const list = this.summaryEl.createEl('ul');
        for (const file of this.selectedFiles) {
            list.createEl('li', { text: file.path });
        }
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