import {
    FuzzySuggestModal,
    getAllTags,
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
        return value || 'Vault root';
    }

    onChooseItem(value: string): void {
        this.onChoose(value);
    }
}

export class NoteHierarchySettingTab extends PluginSettingTab {
    private customGroupsContainer: HTMLElement | null = null;
    private readonly collapsedGroups = new Set<string>();

    constructor(
        app: App,
        private readonly plugin: Plugin & {
            settings: NoteHierarchySettings;
        },
        private readonly pluginId: string,
    ) {
        super(app, plugin);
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
        void this.saveAndRefresh().then(() => {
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
                void this.saveAndRefresh().then(() => this.updateDefinitions());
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
                    void this.saveAndRefresh().then(() => this.updateDefinitions());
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
                    void this.saveAndRefresh().then(() => this.updateDefinitions());
                }),
            );

            const count = files
                .filter((file) => matchesGroupFilter(file, this.app, rule.filter, orphanPaths)).length;
            header.createSpan({
                cls: 'note-hierarchy-icon-rule-count',
                text: `${count} ${count === 1 ? 'note' : 'notes'}`,
            });

            const deleteButton = header.createEl('button', {
                cls: 'clickable-icon note-hierarchy-group-delete',
                attr: { type: 'button', 'aria-label': 'Delete icon rule' },
            });
            setIcon(deleteButton, 'trash');
            deleteButton.addEventListener('click', () => {
                this.plugin.settings.iconRules = rules.filter((r) => r.id !== rule.id);
                void this.saveAndRefresh().then(() => this.updateDefinitions());
            });

            const body = card.createDiv({ cls: 'note-hierarchy-group-body' });
            this.renderFilterGroup(
                body.createDiv({ cls: 'note-hierarchy-group-filter' }),
                rule.filter,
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
                void this.saveAndRefresh().then(() => this.updateDefinitions());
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
                void this.saveAndRefresh().then(() => this.updateDefinitions());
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
            void this.saveAndRefresh().then(() => this.updateDefinitions());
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
        this.renderFilterGroup(filterSection, filter);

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
        const orphanPaths = findOrphanPaths(
            files,
            buildParentIndex(this.app, allFiles, this.plugin.settings.parentKey),
        );
        const count = files
            .filter((file) => matchesGroupFilter(file, this.app, filter, orphanPaths)).length;
        const conditions = describeFilter(filter);
        return [
            group.label || 'Untitled',
            conditions || 'all notes',
            `${count} ${count === 1 ? 'note' : 'notes'}`,
        ].join(' · ');
    }

    private orphanPaths(files: TFile[]): Set<string> {
        return findOrphanPaths(
            files,
            buildParentIndex(this.app, files, this.plugin.settings.parentKey),
        );
    }

    private renderFilterGroup(
        container: HTMLElement,
        filter: GroupFilterGroup,
        nested = false,
        onRemove?: () => void,
    ): void {
        const groupEl = container.createDiv({
            cls: nested
                ? 'note-hierarchy-filter-group is-nested'
                : 'note-hierarchy-filter-group',
        });
        const toolbar = groupEl.createDiv({ cls: 'note-hierarchy-filter-toolbar' });
        if (nested) {
            this.renderFilterPolarity(toolbar, filter);
            toolbar.createSpan({
                cls: 'note-hierarchy-filter-group-label',
                text: 'Group',
            });
        }
        const logicChoices: HTMLButtonElement[] = [];
        if (filter.conditions.length >= 2) {
        const logic = toolbar.createDiv({
            cls: 'note-hierarchy-filter-logic',
            attr: { role: 'group', 'aria-label': 'How conditions are combined' },
        });
        logic.createSpan({ text: 'Match' });
        for (const [operator, label] of [
            ['and', 'all'],
            ['or', 'any'],
        ] as const) {
            const choice = logic.createEl('button', {
                cls: 'note-hierarchy-filter-logic-choice',
                text: label,
                attr: { type: 'button', 'aria-pressed': String(filter.operator === operator) },
            });
            logicChoices.push(choice);
            choice.addEventListener('click', () => {
                filter.operator = operator;
                for (const [index, candidate] of logicChoices.entries())
                    candidate.setAttribute(
                        'aria-pressed',
                        String((index === 0 ? 'and' : 'or') === operator),
                    );
                void this.saveAndRefresh();
            });
        }
        logic.createSpan({ text: 'of the conditions' });
        }

        if (filter.operator === 'or' && filter.conditions.some((condition) => condition.exclude))
            toolbar.createSpan({
                cls: 'note-hierarchy-filter-empty',
                text: 'An exclusion matches notes that do not meet that condition.',
            });

        if (onRemove) {
            const remove = toolbar.createEl('button', {
                cls: 'clickable-icon note-hierarchy-filter-remove',
                attr: {
                    type: 'button',
                    'aria-label': 'Remove condition group',
                },
            });
            setIcon(remove, 'trash');
            remove.addEventListener('click', onRemove);
        }

        if (filter.conditions.length === 0) {
            groupEl.createDiv({
                cls: 'note-hierarchy-filter-empty',
                text: nested ? 'No conditions yet' : 'All notes match until conditions are added.',
            });
        }

        for (const [index, condition] of filter.conditions.entries()) {
            if (condition.type === 'group') {
                this.renderFilterGroup(groupEl, condition, true, () => {
                    filter.conditions.splice(index, 1);
                    void this.saveAndRefresh().then(() => this.updateDefinitions());
                });
            } else {
                this.renderFilterCondition(groupEl, filter, condition, index);
            }
        }

        const addRow = groupEl.createDiv({ cls: 'note-hierarchy-filter-add-row' });
        const addButton = addRow.createEl('button', {
            cls: 'note-hierarchy-filter-add',
            text: 'Add condition',
            attr: { type: 'button' },
        });
        addButton.addEventListener('click', () => {
            addButton.remove();
            const selector = addRow.createEl('select', {
                cls: 'dropdown note-hierarchy-filter-new-type',
                attr: { 'aria-label': 'Choose what to match' },
            });
            selector.createEl('option', { value: '', text: 'Choose what to match...' });
            selector.createEl('option', { value: 'folder', text: 'Folder' });
            selector.createEl('option', { value: 'tag', text: 'Tag' });
            selector.createEl('option', { value: 'orphan', text: 'Orphaned note' });
            selector.createEl('option', { value: 'property', text: 'Frontmatter property' });
            selector.createEl('option', { value: 'group', text: 'Condition group' });
            selector.focus();
            selector.addEventListener('change', () => {
                const append = (condition: GroupFilterCondition | GroupFilterGroup) => {
                    filter.conditions.push(condition);
                    void this.saveAndRefresh().then(() => this.updateDefinitions());
                };
                if (selector.value === 'folder')
                    this.chooseGroupFolder((path) => append({ type: 'folder', path }));
                else if (selector.value === 'tag')
                    this.chooseGroupTag((tag) => append({ type: 'tag', tag }));
                else if (selector.value === 'property')
                    append({ type: 'property', key: '', operator: 'exists' });
                else if (selector.value === 'orphan')
                    append({ type: 'orphan' });
                else if (selector.value === 'group')
                    append({ type: 'group', operator: 'and', conditions: [] });
                else {
                    selector.remove();
                    addRow.append(addButton);
                }
            });
        });
    }

    private renderFilterCondition(
        container: HTMLElement,
        filter: GroupFilterGroup,
        condition: GroupFilterCondition,
        index: number,
    ): void {
        const row = container.createDiv({ cls: 'note-hierarchy-filter-condition' });
        row.classList.toggle('is-property', condition.type === 'property');
        this.renderFilterPolarity(row, condition);
        row.createSpan({
            cls: 'note-hierarchy-filter-kind',
            text:
                condition.type === 'folder'
                    ? 'Folder'
                    : condition.type === 'tag'
                      ? 'Tag'
                      : condition.type === 'orphan'
                        ? 'Note'
                      : 'Property',
        });

        if (condition.type === 'orphan') {
            row.createSpan({ text: 'Orphaned note' });
        } else if (condition.type === 'folder' || condition.type === 'tag') {
            const value = row.createEl('button', {
                cls: 'note-hierarchy-filter-value',
                text:
                    condition.type === 'folder'
                        ? condition.path || 'Vault root'
                        : condition.tag,
                attr: { type: 'button' },
            });
            value.addEventListener('click', () => {
                const update = (selection: string) => {
                    if (condition.type === 'folder') condition.path = selection;
                    else condition.tag = selection;
                    void this.saveAndRefresh().then(() => this.updateDefinitions());
                };
                if (condition.type === 'folder') this.chooseGroupFolder(update);
                else this.chooseGroupTag(update);
            });
        } else {
            const key = row.createEl('input', {
                type: 'text',
                cls: 'setting-input note-hierarchy-filter-key',
                value: condition.key,
                attr: { placeholder: 'Property key', 'aria-label': 'Property key' },
            });
            key.addEventListener('input', () => {
                condition.key = key.value;
                void this.saveAndRefresh();
            });

            const operator = row.createEl('select', {
                cls: 'dropdown note-hierarchy-filter-property-operator',
                attr: { 'aria-label': 'Property operator' },
            });
            for (const [value, label] of [
                ['exists', 'Exists'],
                ['missing', 'Missing'],
                ['equals', 'Equals'],
                ['not-equals', 'Does not equal'],
                ['contains', 'Contains'],
            ])
                operator.createEl('option', { value, text: label });
            operator.value = condition.operator;
            operator.addEventListener('change', () => {
                condition.operator = operator.value as typeof condition.operator;
                if (operator.value === 'exists' || operator.value === 'missing')
                    delete condition.value;
                else condition.value ??= '';
                void this.saveAndRefresh().then(() => this.updateDefinitions());
            });

            if (condition.operator !== 'exists' && condition.operator !== 'missing') {
                const value = row.createEl('input', {
                    type: 'text',
                    cls: 'setting-input note-hierarchy-filter-property-value',
                    value: condition.value ?? '',
                    attr: { placeholder: 'Value', 'aria-label': 'Property value' },
                });
                value.addEventListener('input', () => {
                    condition.value = value.value;
                    void this.saveAndRefresh();
                });
            }
        }

        const remove = row.createEl('button', {
            cls: 'clickable-icon note-hierarchy-filter-remove',
            attr: {
                type: 'button',
                'aria-label': 'Remove condition',
            },
        });
        setIcon(remove, 'x');
        remove.addEventListener('click', () => {
            filter.conditions.splice(index, 1);
            void this.saveAndRefresh().then(() => this.updateDefinitions());
        });
    }

    private renderFilterPolarity(
        container: HTMLElement,
        filter: GroupFilterCondition | GroupFilterGroup,
    ): void {
        const selector = container.createEl('select', {
            cls: 'dropdown note-hierarchy-filter-polarity',
            attr: { 'aria-label': 'Include or exclude matches' },
        });
        selector.createEl('option', { value: 'include', text: 'Include' });
        selector.createEl('option', { value: 'exclude', text: 'Exclude' });
        selector.value = filter.exclude ? 'exclude' : 'include';
        selector.addEventListener('change', () => {
            if (selector.value === 'exclude') filter.exclude = true;
            else delete filter.exclude;
            void this.saveAndRefresh().then(() => this.updateDefinitions());
        });
    }

    private chooseGroupFolder(onChoose: (path: string) => void): void {
        const folders = this.app.vault
            .getAllLoadedFiles()
            .filter((file): file is TFolder => file instanceof TFolder)
            .map((folder) => folder.path)
            .concat('')
            .sort((left, right) => left.localeCompare(right));
        new ValuePickerModal(this.app, 'Choose a folder', folders, onChoose).open();
    }

    private chooseGroupTag(onChoose: (tag: string) => void): void {
        const tags = new Set<string>();
        for (const file of this.app.vault.getMarkdownFiles()) {
            const cache = this.app.metadataCache.getFileCache(file);
            for (const tag of cache ? getAllTags(cache) ?? [] : []) tags.add(tag);
        }
        new ValuePickerModal(
            this.app,
            'Choose a tag',
            [...tags].sort((left, right) => left.localeCompare(right)),
            onChoose,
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
                void this.saveAndRefresh().then(() => this.updateDefinitions());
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
                void this.saveAndRefresh().then(() => this.updateDefinitions());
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
        this.updateDefinitions();
    }

    private async saveAndRefresh(): Promise<void> {
        await this.plugin.saveData(this.plugin.settings);
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_NOTE_TREE))
            if (leaf.view instanceof NoteTreeView)
                leaf.view.refreshFromSettings();
    }
}