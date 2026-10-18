import {
    FuzzySuggestModal,
    getAllTags,
    Plugin,
    PluginSettingTab,
    Setting,
    TFolder,
    type App,
    setIcon,
} from 'obsidian';
import type { NoteHierarchySettings } from '../settings';
import { NoteTreeView, VIEW_TYPE_NOTE_TREE } from './view';

class ValuePickerModal extends FuzzySuggestModal<string> {
    constructor(
        app: App,
        placeholder: string,
        values: string[],
        private readonly onChoose: (value: string) => void,
    ) {
        super(app);
        this.values = values;
        this.setPlaceholder(placeholder);
    }

    private readonly values: string[];

    getItems(): string[] {
        return this.values;
    }

    getItemText(value: string): string {
        return value;
    }

    onChooseItem(value: string): void {
        this.onChoose(value);
    }
}

export class NoteHierarchySettingTab extends PluginSettingTab {
    constructor(
        app: App,
        private readonly plugin: Plugin & {
            settings: NoteHierarchySettings;
        },
    ) {
        super(app, plugin);
    }

    display(): void {
        const { containerEl } = this;
        containerEl.empty();

        new Setting(containerEl)
            .setName('Parent property')
            .setDesc('Frontmatter property used to link a note to its parent.')
            .addText((text) =>
                text
                    .setPlaceholder('Up')
                    .setValue(this.plugin.settings.parentKey)
                    .onChange((value) => {
                        this.plugin.settings.parentKey = value.trim() || 'up';
                        void this.saveAndRefresh();
                    }),
            );

        this.renderExclusionSetting(
            containerEl,
            'Excluded folders',
            'Notes in these folders and their subfolders are hidden.',
            'excludedFolders',
            'Add folder',
            () => this.addFolder(),
        );

        this.renderExclusionSetting(
            containerEl,
            'Excluded tags',
            'Notes with these tags or nested tags are hidden from every group.',
            'excludedTags',
            'Add tag',
            () => this.addTag(),
        );
    }

    private renderExclusionSetting(
        container: HTMLElement,
        title: string,
        description: string,
        key: 'excludedFolders' | 'excludedTags',
        addLabel: string,
        add: () => void,
    ): void {
        const setting = new Setting(container)
            .setName(title)
            .setDesc(description)
            .addButton((button) =>
                button.setButtonText(addLabel).onClick(add),
            );
        setting.settingEl.addClass('note-hierarchy-exclusion-setting');

        const values = this.plugin.settings[key];
        if (values.length === 0) return;

        const list = setting.descEl.createDiv({
            cls: 'note-hierarchy-exclusion-list',
            attr: { 'aria-label': `${title} selected` },
        });
        for (const value of values) {
            const item = list.createDiv({ cls: 'note-hierarchy-exclusion-item' });
            item.createSpan({
                cls: 'note-hierarchy-exclusion-value',
                text: value,
            });
            const remove = item.createEl('button', {
                cls: 'clickable-icon note-hierarchy-exclusion-remove',
                attr: {
                    type: 'button',
                    'aria-label': `Remove ${value} from ${title.toLocaleLowerCase()}`,
                    title: `Remove ${value}`,
                },
            });
            setIcon(remove, 'x');
            remove.addEventListener('click', () =>
                void this.removeValue(key, value),
            );
        }
    }

    private addFolder(): void {
        const folders = this.app.vault
            .getAllLoadedFiles()
            .filter((file): file is TFolder => file instanceof TFolder)
            .map((folder) => folder.path)
            .filter(Boolean)
            .filter(
                (folder) =>
                    !this.plugin.settings.excludedFolders.includes(folder),
            )
            .sort((left, right) => left.localeCompare(right));
        new ValuePickerModal(
            this.app,
            'Choose a folder to exclude',
            folders,
            (folder) => {
                this.plugin.settings.excludedFolders.push(folder);
                void this.saveAndRefresh().then(() => this.display());
            },
        ).open();
    }

    private addTag(): void {
        const tags = new Set<string>();
        for (const file of this.app.vault.getMarkdownFiles()) {
            const cache = this.app.metadataCache.getFileCache(file);
            for (const tag of cache ? getAllTags(cache) ?? [] : [])
                tags.add(tag);
        }
        const values = [...tags]
            .filter((tag) => !this.plugin.settings.excludedTags.includes(tag))
            .sort((left, right) => left.localeCompare(right));
        new ValuePickerModal(
            this.app,
            'Choose a tag to exclude',
            values,
            (tag) => {
                this.plugin.settings.excludedTags.push(tag);
                void this.saveAndRefresh().then(() => this.display());
            },
        ).open();
    }

    private async removeValue(
        key: 'excludedFolders' | 'excludedTags',
        value: string,
    ): Promise<void> {
        this.plugin.settings[key] = this.plugin.settings[key].filter(
            (item) => item !== value,
        );
        await this.saveAndRefresh();
        this.display();
    }

    private async saveAndRefresh(): Promise<void> {
        await this.plugin.saveData(this.plugin.settings);
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_NOTE_TREE))
            if (leaf.view instanceof NoteTreeView)
                leaf.view.refreshFromSettings();
    }
}