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

        this.renderFilterSetting(
            containerEl,
            'Included files',
            'When set, only notes matching the selected folders and tags are shown.',
            'includedFolders',
            'includedTags',
            () => this.addFolder('includedFolders'),
            () => this.addTag('includedTags'),
        );

        this.renderFilterSetting(
            containerEl,
            'Excluded files',
            'Notes matching these folders and tags are hidden.',
            'excludedFolders',
            'excludedTags',
            () => this.addFolder('excludedFolders'),
            () => this.addTag('excludedTags'),
        );
    }

    private renderFilterSetting(
        container: HTMLElement,
        title: string,
        description: string,
        folderKey: 'includedFolders' | 'excludedFolders',
        tagKey: 'includedTags' | 'excludedTags',
        addFolder: () => void,
        addTag: () => void,
    ): void {
        const setting = new Setting(container)
            .setName(title)
            .setDesc(description)
            .addButton((button) =>
                button.setButtonText('Add folder').onClick(addFolder),
            )
            .addButton((button) =>
                button.setButtonText('Add tag').onClick(addTag),
            );
        setting.settingEl.addClass('note-hierarchy-exclusion-setting');

        const values = [
            ...this.plugin.settings[folderKey].map((value) => ({
                value,
                key: folderKey,
                icon: 'folder',
            })),
            ...this.plugin.settings[tagKey].map((value) => ({
                value,
                key: tagKey,
                icon: 'tag',
            })),
        ];
        if (values.length === 0) return;

        const list = setting.descEl.createDiv({
            cls: 'note-hierarchy-exclusion-list',
            attr: { 'aria-label': `${title} selected` },
        });
        for (const { value, key, icon } of values) {
            const item = list.createDiv({ cls: 'note-hierarchy-exclusion-item' });
            const typeIcon = item.createSpan({
                cls: 'note-hierarchy-exclusion-icon',
                attr: { 'aria-hidden': 'true' },
            });
            setIcon(typeIcon, icon);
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

    private addFolder(key: 'includedFolders' | 'excludedFolders'): void {
        const folders = this.app.vault
            .getAllLoadedFiles()
            .filter((file): file is TFolder => file instanceof TFolder)
            .map((folder) => folder.path)
            .filter(Boolean)
            .filter(
                (folder) =>
                        !this.plugin.settings[key].includes(folder),
            )
            .sort((left, right) => left.localeCompare(right));
        new ValuePickerModal(
            this.app,
            key === 'includedFolders'
                ? 'Choose a folder to include'
                : 'Choose a folder to exclude',
            folders,
            (folder) => {
                this.plugin.settings[key].push(folder);
                void this.saveAndRefresh().then(() => this.display());
            },
        ).open();
    }

    private addTag(key: 'includedTags' | 'excludedTags'): void {
        const tags = new Set<string>();
        for (const file of this.app.vault.getMarkdownFiles()) {
            const cache = this.app.metadataCache.getFileCache(file);
            for (const tag of cache ? getAllTags(cache) ?? [] : [])
                tags.add(tag);
        }
        const values = [...tags]
            .filter((tag) => !this.plugin.settings[key].includes(tag))
            .sort((left, right) => left.localeCompare(right));
        new ValuePickerModal(
            this.app,
            key === 'includedTags'
                ? 'Choose a tag to include'
                : 'Choose a tag to exclude',
            values,
            (tag) => {
                this.plugin.settings[key].push(tag);
                void this.saveAndRefresh().then(() => this.display());
            },
        ).open();
    }

    private async removeValue(
        key: 'includedFolders' | 'includedTags' | 'excludedFolders' | 'excludedTags',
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