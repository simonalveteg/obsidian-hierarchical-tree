import type { App, TFile } from 'obsidian';
import {
    applySearchValue,
    findSearchValues,
    getSearchContext,
    type SearchContext,
} from '../core/searchSuggestions';

const SEARCH_OPERATORS = [
    { operator: 'path:', description: 'match path of the file' },
    { operator: 'file:', description: 'match file name' },
    { operator: 'tag:', description: 'search for tags' },
    { operator: 'group:', description: 'search within a tree group' },
    { operator: 'line:', description: 'search keywords on same line' },
    {
        operator: 'section:',
        description: 'search keywords under same heading',
    },
    { operator: '[property]', description: 'match property' },
];

const VALUE_TITLES = {
    path: 'Folders',
    file: 'Notes',
    tag: 'Tags',
    group: 'Groups',
    section: 'Headings',
    'property-name': 'Properties',
    'property-value': 'Values',
};

const MAX_VALUES = 200;

let nextSearchSuggestionsId = 0;

export function createSearchSuggestions(
    app: App,
    container: HTMLElement,
    input: HTMLInputElement,
    getFiles: () => TFile[],
    onChange: () => void,
    getGroups: () => { id: string; label: string }[] = () => [],
) {
    const id = `note-tree-search-suggestions-${nextSearchSuggestionsId++}`;
    const popup = container.createDiv({
        cls: 'note-tree-search-suggestions',
        attr: { hidden: '' },
    });
    const title = popup
        .createDiv({ cls: 'note-tree-search-suggestions-header' })
        .createSpan();
    const list = popup.createDiv({
        cls: 'note-tree-search-suggestions-list',
        attr: { id, role: 'listbox' },
    });
    input.setAttribute('aria-controls', id);

    let options: HTMLButtonElement[] = [];
    let active = -1;

    function createOption(
        optionId: string,
        label: string,
        description: string,
        onSelect: () => void,
    ): HTMLButtonElement {
        const button = list.createEl('button', {
            cls: 'note-tree-search-suggestion',
            attr: {
                id: optionId,
                type: 'button',
                role: 'option',
                'aria-selected': 'false',
            },
        });
        button.createSpan({
            cls: 'note-tree-search-suggestion-operator',
        }).textContent = label;
        if (description)
            button.createSpan({
                cls: 'note-tree-search-suggestion-description',
            }).textContent = description;
        // Keeps focus in the input while an option is clicked.
        button.addEventListener('pointerdown', (event) =>
            event.preventDefault(),
        );
        button.addEventListener('click', onSelect);
        return button;
    }

    const operatorOptions = SEARCH_OPERATORS.map(
        ({ operator, description }, index) =>
            createOption(`${id}-option-${index}`, operator, description, () =>
                applyOperator(operator),
            ),
    );

    function currentContext(): SearchContext | null {
        const cursor = input.selectionStart ?? input.value.length;
        return getSearchContext(input.value, cursor);
    }

    function show(heading: string, nextOptions: HTMLButtonElement[]) {
        options = nextOptions;
        active = -1;
        title.textContent = heading;
        list.setAttribute('aria-label', heading);
        list.replaceChildren(...options);
        for (const option of options)
            option.setAttribute('aria-selected', 'false');
        popup.hidden = options.length === 0;
        input.setAttribute('aria-expanded', String(!popup.hidden));
        input.removeAttribute('aria-activedescendant');
    }

    function close() {
        popup.hidden = true;
        active = -1;
        for (const option of options)
            option.setAttribute('aria-selected', 'false');
        input.setAttribute('aria-expanded', 'false');
        input.removeAttribute('aria-activedescendant');
    }

    function showValues(context: SearchContext) {
        const values = findSearchValues(app, getFiles(), context, getGroups());
        const name =
            context.type === 'property-value' ? ` of ${context.name}` : '';
        const limit =
            values.length > MAX_VALUES
                ? ` (first ${MAX_VALUES}, type to narrow)`
                : '';
        show(
            `${VALUE_TITLES[context.type]}${name}${limit}`,
            values
                .slice(0, MAX_VALUES)
                .map((value, index) =>
                    createOption(`${id}-value-${index}`, value, '', () =>
                        applyValue(context, value),
                    ),
                ),
        );
    }

    function refresh() {
        if (!input.value.trim()) return close();
        const context = currentContext();
        if (context) showValues(context);
        else show('Search options', operatorOptions);
    }

    function applyValue(context: SearchContext, value: string) {
        const result = applySearchValue(input.value, context, value);
        input.value = result.value;
        input.focus();
        input.setSelectionRange(result.cursor, result.cursor);
        if (context.type === 'property-name') refresh();
        else close();
        onChange();
    }

    function applyOperator(operator: string) {
        const value = input.value;
        const start = input.selectionStart ?? value.length;
        const end = input.selectionEnd ?? start;
        const before = value.slice(0, start);
        const tokenStart = before.search(/\S+$/);
        const replaceStart = tokenStart < 0 ? start : tokenStart;
        const after = value.slice(end);
        const nextSpace = after.search(/\s/);
        const tokenEnd = nextSpace < 0 ? value.length : end + nextSpace;
        const currentToken = value.slice(replaceStart, tokenEnd);
        const negativePrefix = currentToken.startsWith('-') ? '-' : '';
        const operatorToken = currentToken.slice(negativePrefix.length);
        const completesOperator =
            currentToken.length > 0 &&
            operator
                .toLocaleLowerCase()
                .startsWith(operatorToken.toLocaleLowerCase());
        const insertionStart = completesOperator ? replaceStart : start;
        const insertionEnd = completesOperator ? tokenEnd : end;
        const prefix =
            completesOperator ||
            insertionStart === 0 ||
            /\s/.test(value[insertionStart - 1] ?? '')
                ? ''
                : ' ';
        const suffix =
            completesOperator ||
            insertionEnd === value.length ||
            /\s/.test(value[insertionEnd] ?? '')
                ? ''
                : ' ';
        const exclusion = completesOperator ? negativePrefix : '';
        const insertion = `${prefix}${exclusion}${operator}${suffix}`;
        input.value =
            value.slice(0, insertionStart) +
            insertion +
            value.slice(insertionEnd);
        const operatorStart = insertionStart + prefix.length + exclusion.length;
        input.focus();
        if (operator === '[property]') {
            input.setSelectionRange(
                operatorStart + 1,
                operatorStart + 'property'.length + 1,
            );
        } else {
            const cursor = operatorStart + operator.length;
            input.setSelectionRange(cursor, cursor);
        }
        const context = currentContext();
        if (context) showValues(context);
        else close();
        onChange();
    }

    function select(index: number) {
        active = (index + options.length) % options.length;
        options.forEach((option, optionIndex) => {
            const selected = optionIndex === active;
            option.setAttribute('aria-selected', String(selected));
            if (selected) {
                input.setAttribute('aria-activedescendant', option.id);
                option.scrollIntoView?.({ block: 'nearest' });
            }
        });
    }

    /** Returns true if the open popup consumed the key. */
    function handleKey(event: KeyboardEvent): boolean {
        if (popup.hidden) return false;
        if (event.key === 'ArrowDown') select(active + 1);
        else if (event.key === 'ArrowUp')
            select(active < 0 ? options.length - 1 : active - 1);
        else if (event.key === 'Enter' && active >= 0) options[active]?.click();
        else if (event.key === 'Escape') close();
        else return false;
        event.preventDefault();
        return true;
    }

    return { refresh, close, handleKey };
}
