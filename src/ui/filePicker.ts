import { FuzzySuggestModal, type App, type TFile } from 'obsidian';

class NotePickerModal extends FuzzySuggestModal<TFile> {
    private settled = false;

    constructor(
        app: App,
        private readonly resolveSelection: (file: TFile | null) => void,
    ) {
        super(app);
        this.setPlaceholder('Choose a note to move to');
    }

    getItems(): TFile[] {
        return this.app.vault.getMarkdownFiles();
    }

    getItemText(file: TFile): string {
        return file.path;
    }

    onChooseItem(file: TFile): void {
        this.settled = true;
        this.resolveSelection(file);
    }

    onClose(): void {
        // Selection may be delivered immediately after the picker closes.
        queueMicrotask(() => {
            if (!this.settled) this.resolveSelection(null);
        });
    }
}

export function pickNote(app: App): Promise<TFile | null> {
    return new Promise((resolve) => new NotePickerModal(app, resolve).open());
}