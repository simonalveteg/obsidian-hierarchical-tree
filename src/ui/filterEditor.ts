import { setIcon } from 'obsidian';
import type { GroupFilterCondition, GroupFilterGroup } from '../settings';

const MAX_FILTER_DEPTH = 16;

const PROPERTY_OPERATORS = [
    { value: 'exists', operator: 'exists', exclude: false, label: 'exists' },
    {
        value: 'missing',
        operator: 'missing',
        exclude: false,
        label: 'is missing',
    },
    { value: 'equals', operator: 'equals', exclude: false, label: 'equals' },
    {
        value: 'not:equals',
        operator: 'equals',
        exclude: true,
        label: 'not equal, or missing',
    },
    {
        value: 'not-equals',
        operator: 'not-equals',
        exclude: false,
        label: 'does not equal (present)',
    },
    {
        value: 'not:not-equals',
        operator: 'not-equals',
        exclude: true,
        label: 'equals, or missing',
    },
    {
        value: 'contains',
        operator: 'contains',
        exclude: false,
        label: 'contains',
    },
    {
        value: 'not:contains',
        operator: 'contains',
        exclude: true,
        label: 'does not contain, or missing',
    },
] as const;

export class FilterEditor {
    constructor(
        private readonly saveAndRefresh: () => Promise<boolean>,
        private readonly scheduleFilterInputSave: (
            onChange?: () => void,
        ) => void,
        private readonly chooseGroupFolder: (
            onChoose: (path: string) => void,
            onCancel?: () => void,
        ) => void,
        private readonly chooseGroupTag: (
            onChoose: (tag: string) => void,
            onCancel?: () => void,
        ) => void,
    ) {}

    render(
        container: HTMLElement,
        filter: GroupFilterGroup,
        onFilterChange?: () => void,
        count?: HTMLElement,
    ): void {
        let rendered = false;
        const render = () => {
            const active = container.ownerDocument.activeElement;
            const path: number[] = [];
            let current = active;
            while (
                current &&
                current !== container &&
                container.contains(current)
            ) {
                const parent: Element | null = current.parentElement;
                if (!parent) break;
                path.unshift(Array.from(parent.children).indexOf(current));
                current = parent;
            }
            const restoreFocus = current === container;
            container.replaceChildren();
            this.renderFilterGroup(
                container,
                filter,
                false,
                undefined,
                onFilterChange,
                0,
                render,
                count,
            );
            if (restoreFocus) {
                let target: Element | undefined = container;
                for (const index of path)
                    target = target?.children.item(index) ?? undefined;
                const view = container.ownerDocument.defaultView;
                if (view && target instanceof view.HTMLElement) target.focus();
            } else if (rendered) {
                container
                    .querySelector<HTMLButtonElement>(
                        '.note-hierarchy-filter-add',
                    )
                    ?.focus();
            }
            rendered = true;
        };
        render();
    }

    private renderFilterGroup(
        container: HTMLElement,
        filter: GroupFilterGroup,
        nested = false,
        onRemove?: () => void,
        onFilterChange?: () => void,
        depth = 0,
        rerender?: () => void,
        count?: HTMLElement,
    ): void {
        const groupEl = container.createDiv({
            cls: nested
                ? 'note-hierarchy-filter-group is-nested'
                : 'note-hierarchy-filter-group',
            attr: {
                role: 'group',
                'aria-label': nested ? 'Condition group' : 'Conditions',
            },
        });
        const toolbar = groupEl.createDiv({
            cls: 'note-hierarchy-filter-toolbar',
        });
        this.renderFilterPolarity(
            toolbar,
            filter,
            nested ? 'condition group' : 'filter',
            onFilterChange,
            rerender,
        );
        const logic = toolbar.createDiv({ cls: 'note-hierarchy-filter-logic' });
        const selector = logic.createEl('select', {
            cls: 'dropdown note-hierarchy-filter-logic-select',
            attr: {
                'aria-label': nested
                    ? `Combine conditions in group at level ${depth}`
                    : 'Combine conditions',
            },
        });
        selector.createEl('option', { value: 'and', text: 'All' });
        selector.createEl('option', { value: 'or', text: 'Any' });
        selector.value = filter.operator;
        if (count) toolbar.append(count);

        const warning = groupEl.createDiv({
            cls: 'note-hierarchy-filter-empty',
            text: filter.exclude
                ? 'A negated condition matches notes that do not meet it before the group is inverted.'
                : 'With “any”, a negated condition can match notes outside the other conditions.',
        });
        const updateWarning = () => {
            warning.hidden =
                filter.operator !== 'or' ||
                !filter.conditions.some((condition) => condition.exclude);
        };
        updateWarning();
        selector.addEventListener('change', () => {
            filter.operator = selector.value === 'or' ? 'or' : 'and';
            updateWarning();
            onFilterChange?.();
            void this.saveAndRefresh();
        });

        if (onRemove) {
            const remove = toolbar.createEl('button', {
                cls: 'clickable-icon note-hierarchy-filter-remove',
                attr: {
                    type: 'button',
                    'aria-label': 'Remove condition group',
                },
            });
            setIcon(remove, 'x');
            remove.addEventListener('click', onRemove);
        }

        if (filter.conditions.length === 0 && filter.exclude) {
            groupEl.createDiv({
                cls: 'note-hierarchy-filter-empty',
                text: 'No notes match when an empty group is set to “does not match”.',
            });
        }

        for (const [index, condition] of filter.conditions.entries()) {
            if (condition.type === 'group') {
                this.renderFilterGroup(
                    groupEl,
                    condition,
                    true,
                    () => {
                        filter.conditions.splice(index, 1);
                        onFilterChange?.();
                        rerender?.();
                        void this.saveAndRefresh();
                    },
                    onFilterChange,
                    depth + 1,
                    rerender,
                );
            } else {
                this.renderFilterCondition(
                    groupEl,
                    filter,
                    condition,
                    index,
                    onFilterChange,
                    rerender,
                );
            }
        }

        const addRow = groupEl.createDiv({
            cls: 'note-hierarchy-filter-add-row',
        });
        if (depth >= MAX_FILTER_DEPTH) {
            addRow.createSpan({
                cls: 'note-hierarchy-filter-empty',
                text: 'Maximum condition depth reached.',
            });
            return;
        }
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
            selector.createEl('option', {
                value: '',
                text: 'Choose what to match...',
            });
            selector.createEl('option', { value: 'folder', text: 'Folder' });
            selector.createEl('option', { value: 'tag', text: 'Tag' });
            selector.createEl('option', {
                value: 'orphan',
                text: 'Orphaned note',
            });
            selector.createEl('option', {
                value: 'property',
                text: 'Frontmatter property',
            });
            selector.focus();
            selector.addEventListener('change', () => {
                const restoreAddButton = () => {
                    selector.remove();
                    addRow.prepend(addButton);
                    addButton.focus();
                };
                const append = (
                    condition: GroupFilterCondition | GroupFilterGroup,
                ) => {
                    filter.conditions.push(condition);
                    onFilterChange?.();
                    rerender?.();
                    void this.saveAndRefresh();
                };
                if (selector.value === 'folder')
                    this.chooseGroupFolder(
                        (path) => append({ type: 'folder', path }),
                        restoreAddButton,
                    );
                else if (selector.value === 'tag')
                    this.chooseGroupTag(
                        (tag) => append({ type: 'tag', tag }),
                        restoreAddButton,
                    );
                else if (selector.value === 'property')
                    append({ type: 'property', key: '', operator: 'exists' });
                else if (selector.value === 'orphan')
                    append({ type: 'orphan' });
                else {
                    restoreAddButton();
                }
            });
        });
        if (depth < MAX_FILTER_DEPTH - 1) {
            const addGroup = addRow.createEl('button', {
                cls: 'note-hierarchy-filter-add-group',
                text: 'Add condition group',
                attr: { type: 'button' },
            });
            addGroup.addEventListener('click', () => {
                filter.conditions.push({
                    type: 'group',
                    operator: 'and',
                    conditions: [],
                });
                onFilterChange?.();
                rerender?.();
                void this.saveAndRefresh();
            });
        }
    }

    private renderFilterCondition(
        container: HTMLElement,
        filter: GroupFilterGroup,
        condition: GroupFilterCondition,
        index: number,
        onFilterChange?: () => void,
        rerender?: () => void,
    ): void {
        const row = container.createDiv({
            cls: 'note-hierarchy-filter-condition',
        });
        row.classList.toggle('is-property', condition.type === 'property');
        const kind =
            condition.type === 'orphan' ? 'orphaned note' : condition.type;
        const type = row.createEl('select', {
            cls: 'dropdown note-hierarchy-filter-kind',
            attr: { 'aria-label': `Condition type: ${kind}` },
        });
        for (const [value, label] of [
            ['folder', 'Folder'],
            ['tag', 'Tag'],
            ['orphan', 'Note'],
            ['property', 'Property'],
        ])
            type.createEl('option', { value, text: label });
        type.value = condition.type;
        type.addEventListener('change', () => {
            const replace = (next: GroupFilterCondition) => {
                if (condition.exclude) next.exclude = true;
                filter.conditions[index] = next;
                onFilterChange?.();
                rerender?.();
                void this.saveAndRefresh();
            };
            const cancel = () => {
                type.value = condition.type;
                type.focus();
            };
            if (type.value === 'folder')
                this.chooseGroupFolder(
                    (path) => replace({ type: 'folder', path }),
                    cancel,
                );
            else if (type.value === 'tag')
                this.chooseGroupTag(
                    (tag) => replace({ type: 'tag', tag }),
                    cancel,
                );
            else if (type.value === 'orphan') replace({ type: 'orphan' });
            else if (type.value === 'property')
                replace({ type: 'property', key: '', operator: 'exists' });
            else cancel();
        });

        if (condition.type === 'orphan') {
            this.renderFilterPolarity(
                row,
                condition,
                kind,
                onFilterChange,
                rerender,
            );
            row.createSpan({ text: 'Orphaned note' });
        } else if (condition.type === 'folder' || condition.type === 'tag') {
            this.renderFilterPolarity(
                row,
                condition,
                kind,
                onFilterChange,
                rerender,
            );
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
                    onFilterChange?.();
                    rerender?.();
                    void this.saveAndRefresh();
                };
                if (condition.type === 'folder') this.chooseGroupFolder(update);
                else this.chooseGroupTag(update);
            });
        } else {
            const key = row.createEl('input', {
                type: 'text',
                cls: 'setting-input note-hierarchy-filter-key',
                value: condition.key,
                attr: {
                    placeholder: 'Property key',
                    'aria-label': 'Property key',
                },
            });
            key.addEventListener('input', () => {
                condition.key = key.value;
                this.scheduleFilterInputSave(onFilterChange);
            });

            const operator = row.createEl('select', {
                cls: 'dropdown note-hierarchy-filter-property-operator',
                attr: { 'aria-label': 'Property operator' },
            });
            for (const { value, label } of PROPERTY_OPERATORS)
                operator.createEl('option', { value, text: label });
            operator.value =
                condition.exclude && condition.operator === 'exists'
                    ? 'missing'
                    : condition.exclude && condition.operator === 'missing'
                      ? 'exists'
                      : `${condition.exclude ? 'not:' : ''}${condition.operator}`;
            operator.addEventListener('change', () => {
                const choice = PROPERTY_OPERATORS.find(
                    (item) => item.value === operator.value,
                );
                if (!choice)
                    throw new Error('Invalid property filter operator');
                condition.operator = choice.operator;
                if (choice.exclude) condition.exclude = true;
                else delete condition.exclude;
                if (
                    choice.operator === 'exists' ||
                    choice.operator === 'missing'
                )
                    delete condition.value;
                else condition.value ??= '';
                onFilterChange?.();
                rerender?.();
                void this.saveAndRefresh();
            });

            if (
                condition.operator !== 'exists' &&
                condition.operator !== 'missing'
            ) {
                const value = row.createEl('input', {
                    type: 'text',
                    cls: 'setting-input note-hierarchy-filter-property-value',
                    value: condition.value ?? '',
                    attr: {
                        placeholder: 'Value',
                        'aria-label': 'Property value',
                    },
                });
                value.addEventListener('input', () => {
                    condition.value = value.value;
                    this.scheduleFilterInputSave(onFilterChange);
                });
            }
        }

        const remove = row.createEl('button', {
            cls: 'clickable-icon note-hierarchy-filter-remove',
            attr: {
                type: 'button',
                'aria-label': `Remove ${kind} condition`,
            },
        });
        setIcon(remove, 'x');
        remove.addEventListener('click', () => {
            filter.conditions.splice(index, 1);
            onFilterChange?.();
            rerender?.();
            void this.saveAndRefresh();
        });
    }

    private renderFilterPolarity(
        container: HTMLElement,
        filter: GroupFilterCondition | GroupFilterGroup,
        label: string,
        onFilterChange?: () => void,
        rerender?: () => void,
    ): void {
        const selector = container.createEl('select', {
            cls: 'dropdown note-hierarchy-filter-polarity',
            attr: { 'aria-label': `Include or exclude ${label} matches` },
        });
        const labels =
            filter.type === 'group'
                ? ['matches', 'does not match']
                : filter.type === 'folder'
                  ? ['is in', 'is not in']
                  : ['is', 'is not'];
        selector.createEl('option', { value: 'include', text: labels[0] });
        selector.createEl('option', { value: 'exclude', text: labels[1] });
        selector.value = filter.exclude ? 'exclude' : 'include';
        selector.addEventListener('change', () => {
            if (selector.value === 'exclude') filter.exclude = true;
            else delete filter.exclude;
            onFilterChange?.();
            rerender?.();
            void this.saveAndRefresh();
        });
    }
}
