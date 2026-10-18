import { App, ButtonComponent, Modal, setIcon } from 'obsidian';

class ConfirmModal extends Modal {
    private settled = false;

    constructor(
        app: App,
        private readonly title: string,
        private readonly message: string,
        private readonly resolveResult: (confirmed: boolean) => void,
        private readonly cancelText: string,
        private readonly confirmText: string,
        private readonly folderPreview?: { from: string; to: string },
    ) {
        super(app);
    }

    onOpen() {
        this.setTitle(this.title);
        this.contentEl.createEl('p', { text: this.message });
        if (this.folderPreview) {
            const preview = this.contentEl.createDiv({
                cls: 'note-tree-folder-move-preview',
                attr: {
                    role: 'group',
                    'aria-label': `Move from ${this.folderPreview.from} to ${this.folderPreview.to}`,
                },
            });
            this.createFolderLabel(preview, this.folderPreview.from);
            preview.createSpan({
                cls: 'note-tree-folder-move-arrow',
                text: '→',
                attr: { 'aria-hidden': 'true' },
            });
            this.createFolderLabel(preview, this.folderPreview.to);
        }
        const footer = this.contentEl.createDiv({ cls: 'modal-button-container' });
        new ButtonComponent(footer)
            .setButtonText(this.cancelText)
            .onClick(() => this.finish(false));
        new ButtonComponent(footer)
            .setButtonText(this.confirmText)
            .setCta()
            .onClick(() => this.finish(true));
    }

    onClose() {
        this.contentEl.empty();
        if (!this.settled) this.finish(false);
    }

    private finish(confirmed: boolean) {
        if (this.settled) return;
        this.settled = true;
        this.resolveResult(confirmed);
        this.close();
    }

    private createFolderLabel(parent: HTMLElement, path: string) {
        const label = parent.createSpan({
            cls: 'note-tree-folder-move-path',
            attr: { 'aria-label': path },
        });
        setIcon(
            label.createSpan({
                cls: 'note-tree-folder-move-icon',
                attr: { 'aria-hidden': 'true' },
            }),
            'folder',
        );
        label.createSpan({
            cls: 'note-tree-folder-move-name',
            text: path,
        });
    }
}

export function confirmModal(
    app: App,
    title: string,
    message: string,
    cancelText = 'Just change parent',
    confirmText = 'Change parent and move',
    folderPreview?: { from: string; to: string },
): Promise<boolean> {
    return new Promise((resolve) =>
        new ConfirmModal(
            app,
            title,
            message,
            resolve,
            cancelText,
            confirmText,
            folderPreview,
        ).open(),
    );
}