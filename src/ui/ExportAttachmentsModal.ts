import { App, ButtonComponent, Modal, type TFile } from 'obsidian';

export class ExportAttachmentsModal extends Modal {
    private readonly selected: Set<string>;
    private countEl!: HTMLElement;
    private listEl!: HTMLElement;
    private confirmed = false;

    constructor(
        app: App,
        private readonly attachments: TFile[],
        private readonly onConfirm: (files: TFile[]) => Promise<void> | void,
        private readonly onCancel?: () => void,
    ) {
        super(app);
        this.selected = new Set(attachments.map((file) => file.path));
    }

    onOpen() {
        this.modalEl.addClass('note-tree-selection-dialog');
        this.contentEl.addClass('note-tree-selection-modal');
        this.setTitle('Include attachments');

        const header = this.contentEl.createDiv({
            cls: 'note-tree-attachment-header',
        });
        this.countEl = header.createSpan({ cls: 'note-tree-selection-count' });
        new ButtonComponent(header)
            .setButtonText('Select all')
            .onClick(() => this.setAll(true));
        new ButtonComponent(header)
            .setButtonText('Select none')
            .onClick(() => this.setAll(false));

        this.listEl = this.contentEl.createDiv({
            cls: 'note-tree-selection-list',
            attr: { role: 'group', 'aria-label': 'Attachments' },
        });
        for (const file of this.attachments) {
            const row = this.listEl.createDiv({ cls: 'note-tree-selection-row' });
            const label = row.createEl('label', {
                cls: 'note-tree-selection-label',
            });
            const checkbox = label.createEl('input', {
                type: 'checkbox',
                attr: { 'data-attachment-path': file.path },
            });
            checkbox.checked = true;
            checkbox.addEventListener('change', () => {
                if (checkbox.checked) this.selected.add(file.path);
                else this.selected.delete(file.path);
                this.updateCount();
            });
            const details = label.createDiv({ cls: 'note-tree-selection-details' });
            details.createSpan({
                cls: 'note-tree-selection-name',
                text: file.name,
            });
            details.createSpan({
                cls: 'note-tree-selection-path',
                text: file.parent?.path || 'Vault root',
            });
        }

        const footer = this.contentEl.createDiv({ cls: 'modal-button-container' });
        new ButtonComponent(footer)
            .setButtonText('Cancel')
            .onClick(() => this.close());
        new ButtonComponent(footer)
            .setButtonText('Export')
            .setCta()
            .onClick(() => void this.confirm());
        this.updateCount();
    }

    onClose() {
        this.contentEl.empty();
        this.modalEl.removeClass('note-tree-selection-dialog');
        if (!this.confirmed) this.onCancel?.();
    }

    private setAll(checked: boolean) {
        this.selected.clear();
        if (checked) for (const file of this.attachments) this.selected.add(file.path);
        for (const checkbox of Array.from(
            this.listEl.querySelectorAll<HTMLInputElement>('input[data-attachment-path]'),
        )) {
            checkbox.checked = checked;
        }
        this.updateCount();
    }

    private updateCount() {
        this.countEl.setText(
            `${this.selected.size} of ${this.attachments.length} selected`,
        );
    }

    private async confirm() {
        const files = this.attachments.filter((file) => this.selected.has(file.path));
        this.confirmed = true;
        this.close();
        await this.onConfirm(files);
    }
}
