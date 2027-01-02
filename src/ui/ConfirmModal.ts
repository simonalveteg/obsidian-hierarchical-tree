import { App, ButtonComponent, Modal, setIcon } from 'obsidian';
import type { FolderMovePreview } from '../core/folderMovePreview';

type FolderPreview = { from: string; to: string } | FolderMovePreview;
type ConfirmResult = boolean | ReadonlySet<string>;

class ConfirmModal extends Modal {
    private settled = false;
    private readonly moveFileCheckboxes = new Map<string, HTMLInputElement>();

    constructor(
        app: App,
        private readonly title: string,
        private readonly message: string,
        private readonly resolveResult: (result: ConfirmResult) => void,
        private readonly cancelText: string,
        private readonly confirmText: string,
        private readonly folderPreview?: FolderPreview,
    ) {
        super(app);
    }

    onOpen() {
        this.setTitle(this.title);
        this.contentEl.createEl('p', { text: this.message });
        if (this.folderPreview) {
            if (
                'files' in this.folderPreview &&
                this.folderPreview.files.length > 1
            ) {
                const list = this.contentEl.createDiv({
                    cls: 'note-tree-folder-move-files',
                });
                for (const file of this.folderPreview.files) {
                    const row = list.createDiv({
                        cls: 'note-tree-folder-move-file',
                    });
                    const label = row.createEl('label', {
                        cls: 'note-tree-folder-move-file-label',
                    });
                    const checkbox = label.createEl('input', {
                        attr: {
                            type: 'checkbox',
                            'aria-label': `Move ${file.name} to ${this.folderPreview.to}`,
                        },
                    });
                    checkbox.checked = true;
                    this.moveFileCheckboxes.set(file.path, checkbox);
                    label.createSpan({
                        cls: 'note-tree-folder-move-file-name',
                        text: file.name,
                    });
                    const preview = row.createDiv({
                        cls: 'note-tree-folder-move-preview',
                        attr: {
                            role: 'group',
                            'aria-label': `Move ${file.name} from ${file.from} to ${this.folderPreview.to}`,
                        },
                    });
                    this.createFolderLabel(preview, file.from);
                    preview.createSpan({
                        cls: 'note-tree-folder-move-arrow',
                        text: '→',
                        attr: { 'aria-hidden': 'true' },
                    });
                    this.createFolderLabel(preview, this.folderPreview.to);
                }
            } else {
                const from =
                    'files' in this.folderPreview
                        ? (this.folderPreview.files[0]?.from ?? '')
                        : this.folderPreview.from;
                const preview = this.contentEl.createDiv({
                    cls: 'note-tree-folder-move-preview',
                    attr: {
                        role: 'group',
                        'aria-label': `Move from ${from} to ${this.folderPreview.to}`,
                    },
                });
                this.createFolderLabel(preview, from);
                preview.createSpan({
                    cls: 'note-tree-folder-move-arrow',
                    text: '→',
                    attr: { 'aria-hidden': 'true' },
                });
                this.createFolderLabel(preview, this.folderPreview.to);
            }
        }
        const footer = this.contentEl.createDiv({
            cls: 'modal-button-container',
        });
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
        const result =
            confirmed &&
            this.folderPreview &&
            'files' in this.folderPreview &&
            this.moveFileCheckboxes.size > 0
                ? new Set(
                      [...this.moveFileCheckboxes]
                          .filter(([, checkbox]) => checkbox.checked)
                          .map(([path]) => path),
                  )
                : confirmed;
        this.resolveResult(result);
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
    cancelText = 'No thanks',
    confirmText = 'Move selected',
    folderPreview?: FolderPreview,
): Promise<ConfirmResult> {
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
