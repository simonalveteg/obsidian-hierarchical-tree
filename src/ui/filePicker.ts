import {
    FuzzySuggestModal,
    prepareFuzzySearch,
    renderMatches,
    sortSearchResults,
    type App,
    type FuzzyMatch,
    type SearchMatches,
    type TFile,
} from 'obsidian';

class NotePickerModal extends FuzzySuggestModal<TFile> {
    private settled = false;

    constructor(
        app: App,
        private readonly resolveSelection: (file: TFile | null) => void,
    ) {
        super(app);
        this.setPlaceholder('Choose a note to set as parent');
    }

    getItems(): TFile[] {
        return this.app.vault.getMarkdownFiles();
    }

    getItemText(file: TFile): string {
        return file.path.slice(0, -file.name.length) + file.basename;
    }

    getSuggestions(query: string): FuzzyMatch<TFile>[] {
        if (!query.trim())
            return this.getItems().map((item) => ({
                item,
                match: { score: 0, matches: [] },
            }));

        const search = prepareFuzzySearch(query);
        const nameMatches: FuzzyMatch<TFile>[] = [];
        const pathMatches: FuzzyMatch<TFile>[] = [];

        for (const file of this.getItems()) {
            const prefixLength = file.path.length - file.name.length;
            const nameMatch = search(file.basename);
            if (nameMatch) {
                nameMatches.push({
                    item: file,
                    match: {
                        score: nameMatch.score,
                        matches: nameMatch.matches.map(([start, end]) => [
                            start + prefixLength,
                            end + prefixLength,
                        ]),
                    },
                });
            } else {
                const pathMatch = search(this.getItemText(file));
                if (pathMatch)
                    pathMatches.push({ item: file, match: pathMatch });
            }
        }

        sortSearchResults(nameMatches);
        sortSearchResults(pathMatches);
        return [...nameMatches, ...pathMatches];
    }

    renderSuggestion(
        { item, match }: FuzzyMatch<TFile>,
        el: HTMLElement,
    ): void {
        const prefix = item.path.slice(0, -item.name.length);
        const folder = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
        const nameEl = el.createDiv({ cls: 'note-tree-picker-name' });
        const pathEl = el.createDiv({ cls: 'note-tree-picker-path' });
        const ranges = (start: number, end: number): SearchMatches =>
            match.matches
                .filter(([from, to]) => from < end && to > start)
                .map(([from, to]) => [
                    Math.max(from, start) - start,
                    Math.min(to, end) - start,
                ]);

        renderMatches(
            nameEl,
            item.basename,
            ranges(prefix.length, prefix.length + item.basename.length),
        );
        renderMatches(pathEl, folder || 'Vault root', ranges(0, folder.length));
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
