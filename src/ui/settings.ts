import {
    Component,
    FuzzySuggestModal,
    getAllTags,
    Modal,
    Notice,
    Plugin,
    PluginSettingTab,
    Setting,
    type TFile,
    TFolder,
    type App,
    setIcon,
} from 'obsidian';
import type {
    CustomGroupSettings,
    IconRule,
    NoteHierarchySettings,
} from '../settings';
import { DEFAULT_SETTINGS } from '../settings';
import { isNoteHidden } from '../core/exclusions';
import { groupIncludedPaths } from '../core/groupMembership';
import { buildParentIndex, type ParentIndex } from '../core/notes';
import { IconModal } from './IconModal';
import { NoteTreeView, VIEW_TYPE_NOTE_TREE } from './view';
import { EMPTY_BASE, type BasesQueries } from '../core/basesQueries';
import { renderBasesEditor } from './basesEditor';
import { renderNativeBasesFilters } from './nativeBasesFilters';

const CREATED_PROPERTY_PLACEHOLDER = 'created';
const MODIFIED_PROPERTY_PLACEHOLDER = 'modified';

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

class ItemSettingsModal extends Modal {
    private cleanup?: () => void;

    constructor(
        app: App,
        private readonly heading: string,
        private readonly render: (
            container: HTMLElement,
            close: () => void,
        ) => () => void,
        private readonly onFinished: () => void,
    ) {
        super(app);
    }

    onOpen(): void {
        this.setTitle(this.heading);
        this.cleanup = this.render(this.contentEl, () => this.close());
    }

    onClose(): void {
        this.cleanup?.();
        this.contentEl.empty();
        this.onFinished();
    }
}

export class NoteHierarchySettingTab extends PluginSettingTab {
    private customGroupsContainer: HTMLElement | null = null;
    private saveQueue: Promise<void> = Promise.resolve();
    private filterInputTimer: number | undefined;
    private readonly pendingFilterChanges = new Set<() => void>();
    private readonly querySubscriptions = new Set<() => void>();
    private readonly baseEditors = new Map<
        string,
        { owner: Component; timer?: number }
    >();
    private readonly countRows = new Map<
        'group' | 'icon',
        Map<string, HTMLElement>
    >();
    private countOwner: Component | null = null;
    private countTimer: number | undefined;

    constructor(
        app: App,
        private readonly plugin: Plugin & {
            settings: NoteHierarchySettings;
            queries: BasesQueries;
            syncQueries(): void;
        },
        private readonly pluginId: string,
    ) {
        super(app, plugin);
        plugin.register(() => {
            window.clearTimeout(this.filterInputTimer);
            this.clearCountObservers();
            this.clearQuerySubscriptions();
            this.clearBaseEditors();
        });
    }

    ['display'] = (): void => {};

    hide(): void {
        this.clearCountObservers();
        this.clearQuerySubscriptions();
        this.clearBaseEditors();
        super.hide();
    }

    private clearCountObservers(): void {
        window.clearTimeout(this.countTimer);
        this.countTimer = undefined;
        if (this.countOwner) this.plugin.removeChild(this.countOwner);
        this.countOwner = null;
        this.countRows.clear();
    }

    private prepareCountRows(kind: 'group' | 'icon'): void {
        this.countRows.set(kind, new Map());
        if (!this.countOwner) {
            const owner = this.plugin.addChild(new Component());
            this.countOwner = owner;
            const schedule = () => this.scheduleCountRefresh();
            owner.register(this.plugin.queries.subscribe(schedule));
            owner.registerEvent(this.app.metadataCache.on('changed', schedule));
            owner.registerEvent(
                this.app.metadataCache.on('resolved', schedule),
            );
            owner.registerEvent(this.app.vault.on('create', schedule));
            owner.registerEvent(this.app.vault.on('delete', schedule));
            owner.registerEvent(this.app.vault.on('rename', schedule));
        }
        this.scheduleCountRefresh();
    }

    private scheduleCountRefresh(): void {
        if (!this.countOwner) return;
        window.clearTimeout(this.countTimer);
        this.countTimer = window.setTimeout(() => {
            this.countTimer = undefined;
            this.refreshCounts();
        }, 50);
    }

    private refreshCounts(): void {
        const groupRows = this.countRows.get('group');
        const iconRows = this.countRows.get('icon');
        const readyGroups = this.plugin.settings.customGroups.flatMap(
            (group) => {
                const element = groupRows?.get(group.id);
                if (!element) return [];
                const state = group.enabled
                    ? this.plugin.queries.get(`group:${group.id}`)
                    : undefined;
                element.hidden = !state || state.pending || !!state.error;
                return element.hidden || !state
                    ? []
                    : [{ group, element, state }];
            },
        );
        if (readyGroups.length) {
            const files = this.app.vault.getFiles();
            const visibleFiles = readyGroups.some(
                ({ group }) => !group.ignoreGlobalFilters,
            )
                ? files.filter(
                      (file) =>
                          !isNoteHidden(
                              this.app,
                              file,
                              this.plugin.settings.includedFolders,
                              this.plugin.settings.includedTags,
                              this.plugin.settings.excludedFolders,
                              this.plugin.settings.excludedTags,
                          ),
                  )
                : files;
            const parentIndex: ParentIndex = readyGroups.some(
                ({ group }) => group.includeDescendants,
            )
                ? buildParentIndex(
                      this.app,
                      files.filter((file) => file.extension === 'md'),
                      this.plugin.settings.parentKey,
                  )
                : new Map<string, TFile[]>();
            for (const { group, element, state } of readyGroups) {
                const candidates = group.ignoreGlobalFilters
                    ? files
                    : visibleFiles;
                const matches = candidates.filter((file) =>
                    state.paths.has(file.path),
                );
                const count = groupIncludedPaths(
                    candidates,
                    matches,
                    parentIndex,
                    group.includeDescendants ?? false,
                ).size;
                element.setText(`${count} ${count === 1 ? 'file' : 'files'}`);
            }
        }
        for (const rule of this.plugin.settings.iconRules) {
            const element = iconRows?.get(rule.id);
            if (!element) continue;
            const state =
                rule.enabled && rule.icon
                    ? this.plugin.queries.get(`icon:${rule.id}`)
                    : undefined;
            element.hidden = !state || state.pending || !!state.error;
            if (!element.hidden && state) {
                const count = state.paths.size;
                element.setText(
                    `${count} ${count === 1 ? 'match' : 'matches'}`,
                );
            }
        }
    }

    private clearQuerySubscriptions(): void {
        for (const unsubscribe of this.querySubscriptions) unsubscribe();
        this.querySubscriptions.clear();
    }

    private clearBaseEditors(prefix = ''): void {
        for (const id of this.baseEditors.keys()) {
            if (!id.startsWith(prefix)) continue;
            this.clearBaseEditor(id);
        }
    }

    private clearBaseEditor(id: string): void {
        const editor = this.baseEditors.get(id);
        if (!editor) return;
        window.clearTimeout(editor.timer);
        this.plugin.removeChild(editor.owner);
        this.baseEditors.delete(id);
    }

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
                ? Array.from(
                      container.querySelectorAll<HTMLElement>(
                          '.note-hierarchy-custom-group',
                      ),
                  ).find((candidate) => candidate.dataset.groupId === groupId)
                : null;
            const target = group ?? container;
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            target.classList.add('note-hierarchy-settings-highlight');
            window.setTimeout(
                () =>
                    target.classList.remove(
                        'note-hierarchy-settings-highlight',
                    ),
                1600,
            );
            const settings = this.plugin.settings.customGroups.find(
                (item) => item.id === groupId,
            );
            if (settings) this.openItemEditor(settings, 'group');
        }, 100);
    }

    addGroup(): void {
        const group = {
            id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
            label: 'New group',
            icon: null,
            enabled: true,
            base: EMPTY_BASE,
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
                        .setDesc(
                            'Frontmatter property used to link a note to its parent.',
                        )
                        .addText((text) =>
                            text
                                .setPlaceholder(DEFAULT_SETTINGS.parentKey)
                                .setValue(
                                    this.plugin.settings.parentKey ===
                                        DEFAULT_SETTINGS.parentKey
                                        ? ''
                                        : this.plugin.settings.parentKey,
                                )
                                .onChange((value) => {
                                    this.plugin.settings.parentKey =
                                        value.trim() ||
                                        DEFAULT_SETTINGS.parentKey;
                                    void this.saveAndRefresh();
                                }),
                        );
                },
            },
            {
                name: 'Icon property',
                render: (setting: Setting) => {
                    setting
                        .setName('Icon property')
                        .setDesc(
                            'Frontmatter property used to read and save note icons.',
                        )
                        .addText((text) =>
                            text
                                .setPlaceholder(DEFAULT_SETTINGS.iconProperty)
                                .setValue(
                                    this.plugin.settings.iconProperty ===
                                        DEFAULT_SETTINGS.iconProperty
                                        ? ''
                                        : this.plugin.settings.iconProperty,
                                )
                                .onChange((value) => {
                                    this.plugin.settings.iconProperty =
                                        value.trim() ||
                                        DEFAULT_SETTINGS.iconProperty;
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
                        .setDesc(
                            'Frontmatter date used for sorting. Falls back to file creation time if not present in the frontmatter.',
                        )
                        .addText((text) =>
                            text
                                .setPlaceholder(CREATED_PROPERTY_PLACEHOLDER)
                                .setValue(
                                    this.plugin.settings.createdDateProperty,
                                )
                                .onChange((value) => {
                                    this.plugin.settings.createdDateProperty =
                                        value.trim();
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
                        .setDesc(
                            'Frontmatter date used for sorting. Falls back to file modification time if not present in the frontmatter.',
                        )
                        .addText((text) =>
                            text
                                .setPlaceholder(MODIFIED_PROPERTY_PLACEHOLDER)
                                .setValue(
                                    this.plugin.settings.modifiedDateProperty,
                                )
                                .onChange((value) => {
                                    this.plugin.settings.modifiedDateProperty =
                                        value.trim();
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
                        .setDesc(
                            'Show a tree of your pinned notes above the other trees. Pinned notes are kept while it is hidden.',
                        )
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
                            setting.settingEl.addClass(
                                'note-hierarchy-custom-groups-content',
                            );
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
                            setting.settingEl.addClass(
                                'note-hierarchy-custom-groups-content',
                            );
                            this.renderIconRules(setting.settingEl);
                        },
                    },
                ],
            },
        ];
    }

    private renderIconRules(container: HTMLElement): void {
        this.prepareCountRows('icon');
        const rules = this.plugin.settings.iconRules;
        const toolbar = container.createDiv({
            cls: 'note-hierarchy-custom-groups-toolbar',
        });
        const heading = toolbar.createDiv({
            cls: 'setting-item-info note-hierarchy-custom-groups-heading',
        });
        heading.createDiv({ cls: 'setting-item-name', text: 'Icon rules' });
        heading.createDiv({
            cls: 'setting-item-description',
            text: 'Give matching notes an icon.',
        });
        toolbar
            .createEl('button', {
                cls: 'mod-cta',
                text: 'Add rule',
                attr: { type: 'button' },
            })
            .addEventListener('click', () => {
                const rule: IconRule = {
                    id: `icon-rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
                    icon: null,
                    enabled: true,
                    base: EMPTY_BASE,
                };
                rules.push(rule);
                void this.saveAndRefresh().then((saved) => {
                    if (!saved) return;
                    this.updateDefinitions();
                    this.openItemEditor(rule, 'icon');
                });
            });

        const list = container.createDiv({
            cls: 'note-hierarchy-custom-groups-list',
        });
        if (rules.length === 0)
            list.createDiv({
                cls: 'note-hierarchy-filter-empty',
                text: 'No icon rules yet.',
            });
        rules.forEach((rule) => this.renderItemRow(list, rule, rules, 'icon'));
    }

    private updateDefinitions(): void {
        const update = (this as PluginSettingTab & { update?: () => void })
            .update;
        update?.call(this);
    }

    private renderGroups(container: HTMLElement): void {
        this.prepareCountRows('group');
        this.customGroupsContainer = container;
        const toolbar = container.createDiv({
            cls: 'note-hierarchy-custom-groups-toolbar',
        });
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

        const list = container.createDiv({
            cls: 'note-hierarchy-custom-groups-list',
        });
        if (this.plugin.settings.customGroups.length === 0) {
            list.createDiv({
                cls: 'note-hierarchy-filter-empty',
                text: 'No custom groups yet.',
            });
            return;
        }
        this.plugin.settings.customGroups.forEach((group) =>
            this.renderItemRow(
                list,
                group,
                this.plugin.settings.customGroups,
                'group',
            ),
        );
    }

    private renderItemRow<T extends CustomGroupSettings | IconRule>(
        container: HTMLElement,
        item: T,
        items: T[],
        kind: 'group' | 'icon',
    ): void {
        const row = container.createDiv({
            cls: 'note-hierarchy-custom-group-row',
        });
        row.dataset.itemId = item.id;
        const handle = row.createEl('button', {
            cls: 'clickable-icon note-hierarchy-group-move',
            attr: { type: 'button' },
        });
        setIcon(handle, 'grip-vertical');
        handle.createSpan({
            cls: 'note-hierarchy-visually-hidden',
            text: `Reorder ${kind === 'group' ? 'group' : 'icon rule'}. Use up and down arrow keys.`,
        });
        const move = (target: number, updateRow = true) => {
            const index = items.indexOf(item);
            if (
                index < 0 ||
                target < 0 ||
                target >= items.length ||
                index === target
            )
                return;
            items.splice(index, 1);
            items.splice(target, 0, item);
            if (updateRow) {
                const targetRow = container.children[target];
                if (targetRow) {
                    if (target > index) targetRow.after(row);
                    else targetRow.before(row);
                }
            }
            void this.saveAndRefresh();
        };
        handle.addEventListener('keydown', (event) => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            move(items.indexOf(item) + (event.key === 'ArrowUp' ? -1 : 1));
            handle.focus();
        });
        let drag:
            | {
                  pointerId: number;
                  originalIndex: number;
                  grabOffset: number;
                  height: number;
                  translation: number;
              }
            | undefined;
        const preview = (target: number) => {
            let current = Array.from(container.children).indexOf(row);
            while (current < target && row.nextElementSibling) {
                container.insertBefore(row.nextElementSibling, row);
                current++;
            }
            while (current > target && row.previousElementSibling) {
                row.after(row.previousElementSibling);
                current--;
            }
        };
        const cancelDrag = () => {
            if (!drag) return;
            preview(drag.originalIndex);
            drag = undefined;
            row.style.removeProperty('transform');
            row.classList.remove('is-dragging');
        };
        handle.addEventListener('pointerdown', (event) => {
            if (event.button !== 0 || drag) return;
            event.preventDefault();
            const bounds = row.getBoundingClientRect();
            drag = {
                pointerId: event.pointerId,
                originalIndex: items.indexOf(item),
                grabOffset: event.clientY - bounds.top,
                height: bounds.height,
                translation: 0,
            };
            handle.setPointerCapture(event.pointerId);
            row.classList.add('is-dragging');
        });
        handle.addEventListener('pointermove', (event) => {
            if (event.pointerId !== drag?.pointerId) return;
            const top = event.clientY - drag.grabOffset;
            const center = top + drag.height / 2;
            const siblings = Array.from(container.children).filter(
                (child) => child !== row,
            );
            const target = siblings.filter((child) => {
                const bounds = child.getBoundingClientRect();
                return center > bounds.top + bounds.height / 2;
            }).length;
            preview(target);
            // Moving siblings changes the row's layout position, so compensate for it.
            const layoutTop =
                row.getBoundingClientRect().top - drag.translation;
            drag.translation = top - layoutTop;
            row.style.transform = `translateY(${drag.translation}px)`;
        });
        handle.addEventListener('pointerup', (event) => {
            if (event.pointerId !== drag?.pointerId) return;
            drag = undefined;
            row.style.removeProperty('transform');
            row.classList.remove('is-dragging');
            move(Array.from(container.children).indexOf(row), false);
        });
        handle.addEventListener('pointercancel', cancelDrag);
        handle.addEventListener('lostpointercapture', cancelDrag);

        const card = row.createDiv({ cls: 'note-hierarchy-custom-group' });
        if (kind === 'group') card.dataset.groupId = item.id;
        const header = card.createDiv({ cls: 'note-hierarchy-group-header' });
        const enabled = header.createEl('input', {
            type: 'checkbox',
            cls: 'note-hierarchy-group-checkbox',
            attr: {
                'aria-label':
                    kind === 'group' && 'label' in item
                        ? `Enable ${item.label || 'custom group'}`
                        : 'Enable icon rule',
            },
        });
        enabled.checked = item.enabled;
        enabled.addEventListener('change', () => {
            item.enabled = enabled.checked;
            void this.saveAndRefresh();
        });

        const icon = header.createSpan({
            cls: 'note-hierarchy-group-icon',
            attr: {
                'aria-label': item.icon ? `Icon: ${item.icon}` : 'No icon',
            },
        });
        setIcon(icon, item.icon ?? 'plus');
        const details = header.createDiv({
            cls: 'note-hierarchy-item-details',
        });
        details.createSpan({
            cls: 'note-hierarchy-group-name',
            text:
                kind === 'group' && 'label' in item
                    ? item.label || 'Untitled'
                    : '',
        });
        const count = details.createSpan({ cls: 'note-hierarchy-item-count' });
        count.hidden = true;
        this.countRows.get(kind)?.set(item.id, count);
        const edit = header.createEl('button', {
            cls: 'clickable-icon note-hierarchy-group-edit',
            attr: {
                type: 'button',
                'aria-label':
                    kind === 'group' ? 'Edit group' : 'Edit icon rule',
            },
        });
        setIcon(edit, 'pencil');
        edit.addEventListener('click', () => this.openItemEditor(item, kind));
    }

    private openItemEditor(
        item: CustomGroupSettings | IconRule,
        kind: 'group' | 'icon',
    ): void {
        new ItemSettingsModal(
            this.app,
            kind === 'group' ? 'Edit group' : 'Edit icon rule',
            (body, close) => {
                const identity = body.createDiv({
                    cls: 'note-hierarchy-item-identity',
                });
                const iconButton = identity.createEl('button', {
                    cls: 'note-hierarchy-group-icon-button',
                    attr: {
                        type: 'button',
                        'aria-label':
                            kind === 'group'
                                ? 'Choose group icon'
                                : 'Choose rule icon',
                    },
                });
                setIcon(iconButton, item.icon ?? 'plus');
                iconButton.addEventListener('click', () =>
                    IconModal.choose(this.app, item.icon, (icon) => {
                        item.icon = icon;
                        setIcon(iconButton, icon ?? 'plus');
                        void this.saveAndRefresh();
                    }),
                );
                const group =
                    kind === 'group' && 'label' in item ? item : undefined;
                if (group) {
                    const nameInput = identity.createEl('input', {
                        type: 'text',
                        cls: 'note-hierarchy-group-name-input',
                        attr: {
                            placeholder: 'Group name',
                            'aria-label': 'Group name',
                        },
                    });
                    nameInput.value = group.label;
                    nameInput.addEventListener('input', () => {
                        group.label = nameInput.value;
                        void this.saveAndRefresh();
                    });
                }
                const cleanup = this.renderBaseEditor(
                    body.createDiv({ cls: 'note-hierarchy-group-filter' }),
                    item,
                    `${kind}:${item.id}`,
                    group,
                );
                if (group) this.renderGroupOptions(body, group);
                const footer = body.createDiv({
                    cls: 'modal-button-container',
                });
                const remove = footer.createEl('button', {
                    text:
                        kind === 'group' ? 'Delete group' : 'Delete icon rule',
                    cls: 'mod-warning',
                    attr: { type: 'button' },
                });
                remove.addEventListener('click', () => {
                    if (group)
                        this.plugin.settings.customGroups =
                            this.plugin.settings.customGroups.filter(
                                (candidate) => candidate.id !== item.id,
                            );
                    else
                        this.plugin.settings.iconRules =
                            this.plugin.settings.iconRules.filter(
                                (candidate) => candidate.id !== item.id,
                            );
                    void this.saveAndRefresh();
                    close();
                });
                footer
                    .createEl('button', {
                        text: 'Done',
                        cls: 'mod-cta',
                        attr: { type: 'button' },
                    })
                    .addEventListener('click', close);
                return cleanup;
            },
            () => this.updateDefinitions(),
        ).open();
    }

    private renderGroupOptions(
        body: HTMLElement,
        group: CustomGroupSettings,
    ): void {
        const options = body.createEl('details', {
            cls: 'note-hierarchy-group-advanced',
        });
        options.createEl('summary', { text: 'Options' });
        new Setting(options)
            .setName('Ignore global filters')
            .setDesc(
                'Show notes matching this group even if the global included/excluded files settings would hide them.',
            )
            .addToggle((toggle) =>
                toggle
                    .setValue(group.ignoreGlobalFilters ?? false)
                    .onChange((ignore) => {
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
                toggle
                    .setValue(group.includeDescendants ?? false)
                    .onChange((include) => {
                        group.includeDescendants = include;
                        void this.saveAndRefresh();
                    }),
            );
    }

    private renderBaseEditor(
        container: HTMLElement,
        target: { base: string },
        id: string,
        group?: CustomGroupSettings,
    ): () => void {
        container.classList.add('note-hierarchy-settings-bases');
        let active = true;
        const visual = container.createDiv({
            cls: 'note-hierarchy-bases-visual',
        });
        const inline = container.createDiv({
            cls: 'note-hierarchy-bases-inline',
        });
        const warning = container.createDiv({
            cls: 'note-hierarchy-filter-empty',
            attr: { 'aria-live': 'polite' },
            text: 'Loading filter editor...',
        });
        const yaml = container.createEl('details');
        yaml.hidden = true;
        yaml.createEl('summary', { text: 'Edit bases YAML' });
        const editor = yaml.createEl('textarea', {
            cls: 'note-hierarchy-bases-editor',
            attr: {
                'aria-label': 'Bases filter YAML',
                rows: '5',
                spellcheck: 'false',
            },
        });
        editor.value = target.base;
        const draw = () => {
            if (!active || !container.isConnected) return;
            this.clearBaseEditor(id);
            visual.replaceChildren();
            inline.replaceChildren();
            visual.classList.remove('is-inline');
            visual.removeAttribute('inert');
            inline.removeAttribute('inert');
            yaml.hidden = true;
            warning.setText('Loading filter editor...');
            const owner = this.plugin.addChild(new Component());
            const current = { owner };
            this.baseEditors.set(id, current);
            const root = visual.createDiv();
            const popup = renderBasesEditor(
                this.app,
                target.base,
                root,
                owner,
                (source) => {
                    if (this.baseEditors.get(id) !== current) return;
                    target.base = source;
                    editor.value = source;
                    warning.setText('');
                    this.scheduleFilterInputSave();
                },
                (message) => {
                    if (this.baseEditors.get(id) !== current) return;
                    warning.setText(message);
                },
            ).then(
                (canSave) => ({ canSave, error: '' }),
                (error: unknown) => ({
                    canSave: false,
                    error:
                        error instanceof Error ? error.message : String(error),
                }),
            );
            void (async () => {
                const nativeOwner = owner.addChild(new Component());
                try {
                    await renderNativeBasesFilters(
                        this.app,
                        () => target.base,
                        inline,
                        nativeOwner,
                        (source) => {
                            if (this.baseEditors.get(id) !== current) return;
                            target.base = source;
                            editor.value = source;
                            this.scheduleFilterInputSave();
                        },
                        (message) => {
                            if (this.baseEditors.get(id) === current)
                                warning.setText(message);
                        },
                    );
                    if (this.baseEditors.get(id) === current) {
                        visual.classList.add('is-inline');
                        warning.setText('');
                    }
                } catch (error) {
                    owner.removeChild(nativeOwner);
                    inline.replaceChildren();
                    if (this.baseEditors.get(id) !== current) return;
                    const message =
                        error instanceof Error ? error.message : String(error);
                    yaml.hidden = false;
                    warning.setText(
                        `Inline filters are unavailable. Loading the filter popup: ${message}`,
                    );
                    let timer = 0;
                    const fallback = await Promise.race([
                        popup,
                        new Promise<{ canSave: boolean; error: string }>(
                            (resolve) => {
                                timer = window.setTimeout(
                                    () =>
                                        resolve({
                                            canSave: false,
                                            error: 'The filter popup did not initialize.',
                                        }),
                                    5000,
                                );
                                owner.register(() =>
                                    window.clearTimeout(timer),
                                );
                            },
                        ),
                    ]);
                    window.clearTimeout(timer);
                    if (this.baseEditors.get(id) !== current) return;
                    if (fallback.canSave) {
                        warning.setText(
                            `Inline filters are unavailable. Use the filter popup instead: ${message}`,
                        );
                    } else {
                        visual.setAttribute('inert', '');
                        warning.setText(
                            `Inline filters are unavailable, and the popup cannot save edits here. Use the YAML editor instead: ${fallback.error || message}`,
                        );
                        yaml.open = true;
                    }
                }
            })();
        };
        const showEditor = () => {
            if (active && !this.baseEditors.has(id)) draw();
        };
        editor.addEventListener('input', () => {
            target.base = editor.value;
            this.scheduleFilterInputSave();
            visual.setAttribute('inert', '');
            inline.setAttribute('inert', '');
            warning.setText('Updating the bases editor...');
            if (!this.baseEditors.has(id)) draw();
            const current = this.baseEditors.get(id);
            if (current) {
                window.clearTimeout(current.timer);
                current.timer = window.setTimeout(draw, 400);
            }
        });
        const status = container.createDiv({
            cls: 'note-hierarchy-filter-count',
            attr: { 'aria-live': 'polite' },
        });
        const update = () => {
            if (!container.isConnected) {
                unsubscribe();
                return;
            }
            const state = this.plugin.queries.get(id);
            if (!state) {
                status.setText('Enable this item to run its query.');
            } else if (state.error) {
                status.setText(`Bases error: ${state.error}`);
            } else if (state.pending) {
                status.setText('Running query...');
            } else {
                const files = this.app.vault
                    .getFiles()
                    .filter(
                        (file) =>
                            state.paths.has(file.path) &&
                            (!group ||
                                group.ignoreGlobalFilters ||
                                !isNoteHidden(
                                    this.app,
                                    file,
                                    this.plugin.settings.includedFolders,
                                    this.plugin.settings.includedTags,
                                    this.plugin.settings.excludedFolders,
                                    this.plugin.settings.excludedTags,
                                )),
                    );
                status.setText(
                    `${files.length} direct ${files.length === 1 ? 'match' : 'matches'}`,
                );
            }
        };
        const stop = this.plugin.queries.subscribe(update);
        const unsubscribe = () => {
            if (!active) return;
            active = false;
            stop();
            this.querySubscriptions.delete(unsubscribe);
        };
        this.querySubscriptions.add(unsubscribe);
        window.setTimeout(update, 0);
        window.setTimeout(() => {
            if (container.isConnected) showEditor();
        }, 0);
        return () => {
            unsubscribe();
            this.clearBaseEditor(id);
        };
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
                button
                    .setButtonText('Add tag')
                    .onClick(() => this.addTag(tagKey)),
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
            const item = list.createDiv({
                cls: 'note-hierarchy-exclusion-item',
            });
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
            remove.addEventListener(
                'click',
                () => void this.removeValue(key, value),
            );
        }
    }

    private addFolder(key: 'includedFolders' | 'excludedFolders'): void {
        const folders = this.app.vault
            .getAllLoadedFiles()
            .filter((file): file is TFolder => file instanceof TFolder)
            .map((folder) => folder.path)
            .filter(Boolean)
            .filter((folder) => !this.plugin.settings[key].includes(folder))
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
            for (const tag of cache ? (getAllTags(cache) ?? []) : [])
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
        key:
            | 'includedFolders'
            | 'includedTags'
            | 'excludedFolders'
            | 'excludedTags',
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
        this.scheduleCountRefresh();
        const snapshot = structuredClone(this.plugin.settings);
        const save = this.saveQueue
            .then(() => this.plugin.saveData(snapshot))
            .then(
                () => true,
                (error: unknown) => {
                    console.error(
                        'Could not save hierarchical notes settings',
                        error,
                    );
                    new Notice('Could not save hierarchical notes settings');
                    return false;
                },
            );
        this.saveQueue = save.then(() => undefined);
        if (!(await save)) return false;
        this.plugin.syncQueries();
        for (const leaf of this.app.workspace.getLeavesOfType(
            VIEW_TYPE_NOTE_TREE,
        ))
            if (leaf.view instanceof NoteTreeView)
                leaf.view.refreshFromSettings();
        return true;
    }
}
