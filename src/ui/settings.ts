import {
    FuzzySuggestModal,
    getAllTags,
    Notice,
    Plugin,
    PluginSettingTab,
    Setting,
    TFolder,
    type App,
    type TFile,
    setIcon,
} from 'obsidian';
import type {
    CustomGroupSettings,
    GroupFilterCondition,
    GroupFilterGroup,
    NoteHierarchySettings,
} from '../settings';
import { matchesGroupFilter } from '../core/groupFilters';
import { buildParentIndex, findOrphanPaths } from '../core/notes';
import { isNoteHidden } from '../core/exclusions';
import { IconModal } from './IconModal';
import { FilterEditor } from './filterEditor';
import { NoteTreeView, VIEW_TYPE_NOTE_TREE } from './view';

function describeFilter(filter: GroupFilterGroup | GroupFilterCondition): string {
    let description: string;
    if (filter.type === 'folder') description = `folder is ${filter.path || 'vault root'}`;
    else if (filter.type === 'tag') description = `tag ${filter.tag}`;
    else if (filter.type === 'orphan') description = 'orphaned note';
    else if (filter.type === 'property') {
        const base = `${filter.key || 'property'} ${filter.operator.replace('-', ' ')}`;
        description = filter.operator === 'exists' || filter.operator === 'missing'
            ? base
            : `${base} ${filter.value ?? ''}`.trim();
    } else {
        const parts = filter.conditions.map(describeFilter).filter(Boolean);
        const joined = parts.join(filter.operator === 'and' ? ' and ' : ' or ');
        description = parts.length > 1 ? `(${joined})` : joined;
    }
    return filter.exclude ? `not ${description || 'all notes'}` : description;
}

function usesOrphanCondition(filter: GroupFilterGroup): boolean {
    return filter.conditions.some((condition) =>
        condition.type === 'orphan' ||
        (condition.type === 'group' && usesOrphanCondition(condition)),
    );
}

class ValuePickerModal extends FuzzySuggestModal<string> {
    private chosen = false;

    constructor(
        app: App,
        placeholder: string,
        values: string[],
        private readonly onChoose: (value: string) => void,
        private readonly onCancel?: () => void,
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
        return value || 'Vault root';
    }

    onChooseItem(value: string): void {
        this.chosen = true;
        this.onChoose(value);
    }

    onClose(): void {
        super.onClose();
        if (!this.chosen) this.onCancel?.();
    }
}

export class NoteHierarchySettingTab extends PluginSettingTab {
    private customGroupsContainer: HTMLElement | null = null;
    private readonly collapsedGroups = new Set<string>();
    private readonly filterEditor: FilterEditor;
    private saveQueue: Promise<void> = Promise.resolve();
    private filterInputTimer: number | undefined;
    private readonly pendingFilterChanges = new Set<() => void>();

    constructor(
        app: App,
        private readonly plugin: Plugin & {
            settings: NoteHierarchySettings;
        },
        private readonly pluginId: string,
    ) {
        super(app, plugin);
        this.filterEditor = new FilterEditor(
            () => this.saveAndRefresh(),
            (onChange) => this.scheduleFilterInputSave(onChange),
            (onChoose, onCancel) => this.chooseGroupFolder(onChoose, onCancel),
            (onChoose, onCancel) => this.chooseGroupTag(onChoose, onCancel),
        );
    }

    display(): void {}

    openGroup(groupId?: string): void {
        const settingApp = this.app as App & {
            setting: { open(): void; openTabById(id: string): void };
        };
        settingApp.setting.open();
        settingApp.setting.openTabById(this.pluginId);
        window.setTimeout(() => {
            const container = this.customGroupsContainer;
            if (!container) return;
            const group = groupId
                ? Array.from(container.querySelectorAll<HTMLElement>('.note-hierarchy-custom-group'))
                      .find((candidate) => candidate.dataset.groupId === groupId)
                : null;
            const target = group ?? container;
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            target.classList.add('note-hierarchy-settings-highlight');
            window.setTimeout(
                () => target.classList.remove('note-hierarchy-settings-highlight'),
                1600,
            );
            (group?.querySelector('.note-hierarchy-group-name') as HTMLInputElement | null)?.focus();
        }, 100);
    }

    addGroup(): void {
        const group = {
            id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
            label: 'New group',
            icon: null,
            enabled: true,
            filter: { type: 'group' as const, operator: 'and' as const, conditions: [] },
        };
        this.plugin.settings.customGroups.push(group);
        void this.saveAndRefresh().then((saved) => {
            if (!saved) return;
            this.updateDefinitions();
            this.openGroup(group.id);
        });
    }

    getSettingDefinitions() {
        return [
            {
                name: 'Parent property',
                render: (setting: Setting) => {
                    setting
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
                },
            },
            {
                name: 'Created date property',
                render: (setting: Setting) => {
                    setting
                        .setName('Created date property')
                        .setDesc('Frontmatter date or date-time used for created sorting. Leave empty to use file creation time; missing or invalid dates also use file creation time.')
                        .addText((text) =>
                            text
                                .setPlaceholder('File creation time')
                                .setValue(this.plugin.settings.createdDateProperty)
                                .onChange((value) => {
                                    this.plugin.settings.createdDateProperty = value.trim();
                                    void this.saveAndRefresh();
                                }),
                        );
                },
            },
            {
                name: 'Modified date property',
                render: (setting: Setting) => {
                    setting
                        .setName('Modified date property')
                        .setDesc('Frontmatter date or date-time used for modified sorting. Leave empty to use file modification time; missing or invalid dates also use file modification time.')
                        .addText((text) =>
                            text
                                .setPlaceholder('File modification time')
                                .setValue(this.plugin.settings.modifiedDateProperty)
                                .onChange((value) => {
                                    this.plugin.settings.modifiedDateProperty = value.trim();
                                    void this.saveAndRefresh();
                                }),
                        );
                },
            },
            {
                name: 'Show shortcuts',
                render: (setting: Setting) => {
                    setting
                        .setName('Show shortcuts')
                        .setDesc('Show a tree of your pinned notes above the other trees. Pinned notes are kept while it is hidden.')
                        .addToggle((toggle) =>
                            toggle
                                .setValue(this.plugin.settings.showShortcuts)
                                .onChange((value) => {
                                    this.plugin.settings.showShortcuts = value;
                                    void this.saveAndRefresh();
                                }),
                        );
                },
            },
            {
                name: 'Included files',
                render: (setting: Setting) =>
                    this.renderFilterSetting(
                        setting,
                        'Included files',
                        'When set, only notes matching the selected folders and tags are shown.',
                        'includedFolders',
                        'includedTags',
                    ),
            },
            {
                name: 'Excluded files',
                render: (setting: Setting) =>
                    this.renderFilterSetting(
                        setting,
                        'Excluded files',
                        'Notes matching these folders and tags are hidden.',
                        'excludedFolders',
                        'excludedTags',
                    ),
            },
            {
                type: 'group',
                heading: '',
                cls: 'note-hierarchy-custom-groups',
                items: [
                    {
                        name: 'Groups content',
                        searchable: false,
                        render: (setting: Setting) => {
                            setting.settingEl.empty();
                            setting.settingEl.addClass('note-hierarchy-custom-groups-content');
                            this.renderGroups(setting.settingEl);
                        },
                    },
                ],
            },
            {
                type: 'group',
                heading: '',
                cls: 'note-hierarchy-custom-groups',
                items: [
                    {
                        name: 'Icon rules content',
                        searchable: false,
                        render: (setting: Setting) => {
                            setting.settingEl.empty();
                            setting.settingEl.addClass('note-hierarchy-custom-groups-content');
                            this.renderIconRules(setting.settingEl);
                        },
                    },
                ],
            },
        ];
    }

    private renderIconRules(container: HTMLElement): void {
        const rules = this.plugin.settings.iconRules;
        const files = this.app.vault.getMarkdownFiles();
        const orphanPaths = rules.length ? this.orphanPaths(files) : new Set<string>();
        const toolbar = container.createDiv({ cls: 'note-hierarchy-custom-groups-toolbar' });
        const heading = toolbar.createDiv({
            cls: 'setting-item-info note-hierarchy-custom-groups-heading',
        });
        heading.createDiv({ cls: 'setting-item-name', text: 'Icon rules' });
        heading.createDiv({
            cls: 'setting-item-description',
            text: 'Give matching notes an icon.',
        });
        toolbar
            .createEl('button', { cls: 'mod-cta', text: 'Add rule', attr: { type: 'button' } })
            .addEventListener('click', () => {
                rules.push({
                    id: `icon-rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
                    icon: null,
                    enabled: true,
                    filter: { type: 'group', operator: 'and', conditions: [] },
                });
                void this.saveAndUpdateDefinitions();
            });

        const list = container.createDiv({ cls: 'note-hierarchy-custom-groups-list' });
        if (rules.length === 0)
            list.createDiv({ cls: 'note-hierarchy-filter-empty', text: 'No icon rules yet.' });
        rules.forEach((rule, index) => {
            const row = list.createDiv({ cls: 'note-hierarchy-custom-group-row' });
            const mover = row.createDiv({ cls: 'note-hierarchy-group-mover' });
            for (const [direction, icon, label] of [
                [-1, 'arrow-up', 'Move rule up'],
                [1, 'arrow-down', 'Move rule down'],
            ] as const) {
                const button = mover.createEl('button', {
                    cls: 'clickable-icon note-hierarchy-group-move',
                    attr: { type: 'button', 'aria-label': label },
                });
                setIcon(button, icon);
                const target = index + direction;
                button.disabled = target < 0 || target >= rules.length;
                button.addEventListener('click', () => {
                    const [moved] = rules.splice(index, 1);
                    if (moved) rules.splice(target, 0, moved);
                    void this.saveAndUpdateDefinitions();
                });
            }

            const card = row.createDiv({ cls: 'note-hierarchy-custom-group' });
            const header = card.createDiv({ cls: 'note-hierarchy-group-header is-icon-rule' });
            const enabled = header.createEl('input', {
                type: 'checkbox',
                cls: 'note-hierarchy-group-checkbox',
                attr: { 'aria-label': 'Enable icon rule' },
            });
            enabled.checked = rule.enabled;
            enabled.addEventListener('change', () => {
                rule.enabled = enabled.checked;
                void this.saveAndRefresh();
            });

            const iconButton = header.createEl('button', {
                cls: 'clickable-icon note-hierarchy-group-icon-button',
                attr: { type: 'button', 'aria-label': 'Choose rule icon' },
            });
            setIcon(iconButton, rule.icon ?? 'plus');
            iconButton.addEventListener('click', () =>
                IconModal.choose(this.app, rule.icon, (icon) => {
                    rule.icon = icon;
                    void this.saveAndUpdateDefinitions();
                }),
            );

            const count = header.createSpan({ cls: 'note-hierarchy-icon-rule-count' });
            const updateCount = (candidateFiles: TFile[], orphans: ReadonlySet<string>) => {
                const matches = candidateFiles.filter((file) =>
                    matchesGroupFilter(file, this.app, rule.filter, orphans)).length;
                count.setText(`${matches} direct ${matches === 1 ? 'match' : 'matches'}`);
            };
            updateCount(files, orphanPaths);

            const deleteButton = header.createEl('button', {
                cls: 'clickable-icon note-hierarchy-group-delete',
                attr: { type: 'button', 'aria-label': 'Delete icon rule' },
            });
            setIcon(deleteButton, 'trash');
            deleteButton.addEventListener('click', () => {
                this.plugin.settings.iconRules = rules.filter((r) => r.id !== rule.id);
                void this.saveAndUpdateDefinitions();
            });

            const body = card.createDiv({ cls: 'note-hierarchy-group-body' });
            this.filterEditor.render(
                body.createDiv({ cls: 'note-hierarchy-group-filter' }),
                rule.filter,
                () => {
                    const currentFiles = this.app.vault.getMarkdownFiles();
                    updateCount(currentFiles, this.orphanPaths(currentFiles));
                },
            );
        });
    }

    private updateDefinitions(): void {
        const update = (this as PluginSettingTab & { update?: () => void }).update;
        update?.call(this);
    }

    private renderGroups(container: HTMLElement): void {
        this.customGroupsContainer = container;
        const toolbar = container.createDiv({ cls: 'note-hierarchy-custom-groups-toolbar' });
        const heading = toolbar.createDiv({
            cls: 'setting-item-info note-hierarchy-custom-groups-heading',
        });
        heading.createDiv({ cls: 'setting-item-name', text: 'Groups' });
        heading.createDiv({
            cls: 'setting-item-description',
            text: 'Configure the groups shown in the sidebar.',
        });
        const addButton = toolbar.createEl('button', {
            cls: 'mod-cta',
            text: 'Add group',
            attr: { type: 'button' },
        });
        addButton.addEventListener('click', () => {
            this.addGroup();
        });

        const list = container.createDiv({ cls: 'note-hierarchy-custom-groups-list' });
        if (this.plugin.settings.customGroups.length === 0) {
            list.createDiv({
                cls: 'note-hierarchy-filter-empty',
                text: 'No custom groups yet.',
            });
            return;
        }
        this.plugin.settings.customGroups.forEach((group, index) =>
            this.renderCustomGroup(list, group, index),
        );
    }

    private renderCustomGroup(
        container: HTMLElement,
        group: CustomGroupSettings,
        index: number,
    ): void {
        const row = container.createDiv({ cls: 'note-hierarchy-custom-group-row' });
        const card = row.createDiv({ cls: 'note-hierarchy-custom-group' });
        card.dataset.groupId = group.id;
        const header = card.createDiv({ cls: 'note-hierarchy-group-header' });

        const groups = this.plugin.settings.customGroups;
        const mover = row.createDiv({ cls: 'note-hierarchy-group-mover' });
        row.prepend(mover);
        for (const [direction, icon, label] of [
            [-1, 'arrow-up', 'Move group up'],
            [1, 'arrow-down', 'Move group down'],
        ] as const) {
            const button = mover.createEl('button', {
                cls: 'clickable-icon note-hierarchy-group-move',
                attr: { type: 'button', 'aria-label': label },
            });
            setIcon(button, icon);
            const target = index + direction;
            button.disabled = target < 0 || target >= groups.length;
            button.addEventListener('click', () => {
                const [moved] = groups.splice(index, 1);
                if (moved) groups.splice(target, 0, moved);
                void this.saveAndUpdateDefinitions();
            });
        }

        const enabled = header.createEl('input', {
            type: 'checkbox',
            cls: 'note-hierarchy-group-checkbox',
            attr: {
                'aria-label': `Enable ${group.label || 'custom group'}`,
            },
        });
        enabled.checked = group.enabled;
        enabled.addEventListener('change', () => {
            group.enabled = enabled.checked;
            void this.saveAndRefresh();
        });

        const iconButton = header.createEl('button', {
            cls: 'clickable-icon note-hierarchy-group-icon-button',
            attr: {
                type: 'button',
                'aria-label': 'Choose group icon',
            },
        });
        setIcon(iconButton, group.icon ?? 'plus');
        iconButton.addEventListener('click', () =>
            IconModal.choose(this.app, group.icon, (icon) => {
                group.icon = icon;
                void this.saveAndUpdateDefinitions();
            }),
        );

        const nameInput = header.createEl('input', {
            type: 'text',
            cls: 'note-hierarchy-group-name',
            value: group.label,
            attr: { placeholder: 'Group name', 'aria-label': 'Group name' },
        });
        nameInput.addEventListener('input', () => {
            group.label = nameInput.value;
            void this.saveAndRefresh();
        });

        const deleteButton = header.createEl('button', {
            cls: 'clickable-icon note-hierarchy-group-delete',
            attr: {
                type: 'button',
                'aria-label': `Delete ${group.label || 'custom group'}`,
            },
        });
        setIcon(deleteButton, 'trash');
        deleteButton.addEventListener('click', () => {
            this.plugin.settings.customGroups = this.plugin.settings.customGroups.filter(
                (candidate) => candidate.id !== group.id,
            );
            void this.saveAndUpdateDefinitions();
        });

        group.filter ??= {
            type: 'group',
            operator: 'and',
            conditions: group.tag
                ? [{ type: 'tag', tag: group.tag }]
                : [],
        };
        const filter = group.filter;

        const chevron = header.createEl('button', {
            cls: 'clickable-icon note-hierarchy-group-collapse',
            attr: { type: 'button' },
        });
        header.prepend(chevron);
        const summary = card.createDiv({ cls: 'note-hierarchy-group-summary' });
        const body = card.createDiv({ cls: 'note-hierarchy-group-body' });

        const applyCollapsed = () => {
            const collapsed = this.collapsedGroups.has(group.id);
            card.classList.toggle('is-collapsed', collapsed);
            const label = collapsed ? 'Expand group' : 'Collapse group';
            chevron.setAttribute('aria-label', label);
            chevron.setAttribute('aria-expanded', String(!collapsed));
            setIcon(chevron, collapsed ? 'chevron-right' : 'chevron-down');
            if (collapsed) summary.setText(this.summarizeGroup(group, filter));
        };
        chevron.addEventListener('click', () => {
            if (!this.collapsedGroups.delete(group.id)) this.collapsedGroups.add(group.id);
            applyCollapsed();
        });
        applyCollapsed();

        const filterSection = body.createDiv({ cls: 'note-hierarchy-group-filter' });
        const count = filterSection.createSpan({
            cls: 'note-hierarchy-filter-count',
            attr: { 'aria-live': 'polite' },
        });
        const updateCount = () => {
            const matches = this.countGroupMatches(group, filter);
            count.setText(`${matches} direct ${matches === 1 ? 'match' : 'matches'}`);
        };
        updateCount();
        this.filterEditor.render(filterSection, filter, updateCount, count);

        const options = body.createEl('details', { cls: 'note-hierarchy-group-advanced' });
        options.createEl('summary', { text: 'Options' });
        new Setting(options)
            .setName('Ignore global filters')
            .setDesc(
                'Show notes matching this group even if the global included/excluded files settings would hide them.',
            )
            .addToggle((toggle) =>
                toggle.setValue(group.ignoreGlobalFilters ?? false).onChange((ignore) => {
                    group.ignoreGlobalFilters = ignore;
                    updateCount();
                    void this.saveAndRefresh();
                }),
            );
        new Setting(options)
            .setName('Include children of matched notes')
            .setDesc(
                'Also show every note nested below a matched note, even if the child does not match the conditions.',
            )
            .addToggle((toggle) =>
                toggle.setValue(group.includeDescendants ?? false).onChange((include) => {
                    group.includeDescendants = include;
                    void this.saveAndRefresh();
                }),
            );
    }

    private summarizeGroup(group: CustomGroupSettings, filter: GroupFilterGroup): string {
        const count = this.countGroupMatches(group, filter);
        const conditions = describeFilter(filter);
        return [
            group.label || 'Untitled',
            conditions || 'all notes',
            `${count} direct ${count === 1 ? 'match' : 'matches'}`,
        ].join(' · ');
    }

    private countGroupMatches(group: CustomGroupSettings, filter: GroupFilterGroup): number {
        const allFiles = this.app.vault.getMarkdownFiles();
        const files = group.ignoreGlobalFilters ? allFiles : allFiles.filter((file) =>
            !isNoteHidden(
                this.app,
                file,
                this.plugin.settings.includedFolders,
                this.plugin.settings.includedTags,
                this.plugin.settings.excludedFolders,
                this.plugin.settings.excludedTags,
            ),
        );
        const orphanPaths = usesOrphanCondition(filter)
            ? findOrphanPaths(
                  files,
                  buildParentIndex(this.app, allFiles, this.plugin.settings.parentKey),
              )
            : new Set<string>();
        return files
            .filter((file) => matchesGroupFilter(file, this.app, filter, orphanPaths)).length;
    }

    private orphanPaths(files: TFile[]): Set<string> {
        return findOrphanPaths(
            files,
            buildParentIndex(this.app, files, this.plugin.settings.parentKey),
        );
    }

    private chooseGroupFolder(onChoose: (path: string) => void, onCancel?: () => void): void {
        const folders = this.app.vault
            .getAllLoadedFiles()
            .filter((file): file is TFolder => file instanceof TFolder)
            .map((folder) => folder.path)
            .concat('')
            .sort((left, right) => left.localeCompare(right));
        new ValuePickerModal(this.app, 'Choose a folder', folders, onChoose, onCancel).open();
    }

    private chooseGroupTag(onChoose: (tag: string) => void, onCancel?: () => void): void {
        const tags = new Set<string>();
        for (const file of this.app.vault.getMarkdownFiles()) {
            const cache = this.app.metadataCache.getFileCache(file);
            for (const tag of cache ? getAllTags(cache) ?? [] : []) tags.add(tag);
        }
        if (tags.size === 0) {
            new Notice('No tags found in this vault');
            onCancel?.();
            return;
        }
        new ValuePickerModal(
            this.app,
            'Choose a tag',
            [...tags].sort((left, right) => left.localeCompare(right)),
            onChoose,
            onCancel,
        ).open();
    }

    private renderFilterSetting(
        setting: Setting,
        title: string,
        description: string,
        folderKey: 'includedFolders' | 'excludedFolders',
        tagKey: 'includedTags' | 'excludedTags',
    ): void {
        setting
            .setName(title)
            .setDesc(description)
            .addButton((button) =>
                button
                    .setButtonText('Add folder')
                    .onClick(() => this.addFolder(folderKey)),
            )
            .addButton((button) =>
                button.setButtonText('Add tag').onClick(() => this.addTag(tagKey)),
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
                void this.saveAndUpdateDefinitions();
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
                void this.saveAndUpdateDefinitions();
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
        await this.saveAndUpdateDefinitions();
    }

    private scheduleFilterInputSave(onFilterChange?: () => void): void {
        if (onFilterChange) this.pendingFilterChanges.add(onFilterChange);
        window.clearTimeout(this.filterInputTimer);
        this.filterInputTimer = window.setTimeout(() => {
            this.filterInputTimer = undefined;
            for (const update of this.pendingFilterChanges) update();
            this.pendingFilterChanges.clear();
            void this.saveAndRefresh();
        }, 200);
    }

    private async saveAndUpdateDefinitions(): Promise<void> {
        if (await this.saveAndRefresh()) this.updateDefinitions();
    }

    private async saveAndRefresh(): Promise<boolean> {
        const snapshot = structuredClone(this.plugin.settings);
        const save = this.saveQueue.then(() => this.plugin.saveData(snapshot)).then(
            () => true,
            (error: unknown) => {
                console.error('Could not save hierarchical notes settings', error);
                new Notice('Could not save hierarchical notes settings');
                return false;
            },
        );
        this.saveQueue = save.then(() => undefined);
        if (!await save) return false;
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_NOTE_TREE))
            if (leaf.view instanceof NoteTreeView)
                leaf.view.refreshFromSettings();
        return true;
    }
}