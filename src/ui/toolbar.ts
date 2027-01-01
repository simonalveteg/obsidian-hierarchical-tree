import { Notice, setIcon, type App } from 'obsidian';
import type { TreeNode } from '../core/tree';
import type { TreeStore } from './store';
import { addChildNote, focusNoteName } from '../actions/createNote';
import { noteActionNotice } from '../actions/notices';
import { type SortControls, showSortMenu } from './menu';

const SEARCH_SUGGESTIONS = [
    { operator: 'path:', description: 'match path of the file' },
    { operator: 'file:', description: 'match file name' },
    { operator: 'tag:', description: 'search for tags' },
    { operator: 'line:', description: 'search keywords on same line' },
    {
        operator: 'section:',
        description: 'search keywords under same heading',
    },
    { operator: '[property]', description: 'match property' },
];

let nextSearchSuggestionsId = 0;

function expandAll(nodes: TreeNode[], expanded: Set<string>): void {
    for (const node of nodes) {
        if (!node.children.length) continue;
        expanded.add(node.key);
        expandAll(node.children, expanded);
    }
}

function createButton(
    parent: HTMLElement,
    label: string,
    icon: string | null,
    onClick: (e: MouseEvent) => void,
): HTMLButtonElement {
    const button = parent.createEl('button', {
        cls: 'clickable-icon',
        attr: { type: 'button', 'aria-label': label },
    });
    if (icon) {
        setIcon(button, icon);
    }
    button.addEventListener('click', onClick);
    return button;
}

export function createTreeToolbar(
    app: App,
    container: HTMLElement,
    store: TreeStore,
    sort: SortControls,
    onSearchChange: (query: string, open: boolean) => void,
    onAutoRevealChange: (enabled: boolean) => void,
) {
    const toolbar = container.createDiv({
        cls: 'note-tree-toolbar',
        attr: { role: 'toolbar' },
    });

    createButton(toolbar, 'New note', 'square-pen', () => {
        void addChildNote(app).then((file) =>
            app.workspace
                .getLeaf(false)
                .openFile(file)
                .then(async () => {
                    await focusNoteName(app);
                    new Notice(noteActionNotice('Created', [file.path]));
                }),
        );
    });
    const sortButton = createButton(
        toolbar,
        'Change sort order',
        'arrow-up-narrow-wide',
        () => {
            showSortMenu(sortButton, sort);
        },
    );
    const revealButton = createButton(
        toolbar,
        'Auto-reveal current note',
        'gallery-vertical',
        () => {
            store.autoReveal = !store.autoReveal;
            onAutoRevealChange(store.autoReveal);
            new Notice(
                `Auto-reveal ${store.autoReveal ? 'enabled' : 'disabled'}`,
            );
        },
    );
    const revealCurrentButton = createButton(
        toolbar,
        'Reveal current note',
        'crosshair',
        () => {
            const file = app.workspace.getActiveFile();
            if (file) store.revealNext(file.path);
        },
    );
    const collapseButton = createButton(toolbar, 'Expand all', null, () => {
        const searchKeys = store.searchResults
            ? store.searchExpandableKeys()
            : null;
        const collapsing = searchKeys
            ? searchKeys.some((key) => !store.searchCollapsed.has(key))
            : store.expanded.size > 0;
        if (searchKeys) {
            const collapsed = new Set(store.searchCollapsed);
            for (const key of searchKeys) {
                if (collapsing) collapsed.add(key);
                else collapsed.delete(key);
            }
            store.searchCollapsed.replace(collapsed);
        } else if (collapsing) store.expanded.clear();
        else expandAll(store.roots, store.expanded);
        new Notice(collapsing ? 'Tree collapsed' : 'Tree expanded');
    });
    const searchButton = createButton(toolbar, 'Search notes', 'search', () =>
        setSearchOpen(!searchOpen),
    );
    searchButton.classList.add('note-tree-search-toggle');

    const searchRow = container.createDiv({
        cls: 'note-tree-search',
        attr: { hidden: '' },
    });
    const searchControl = searchRow.createDiv({
        cls: 'note-tree-search-control',
    });
    const searchIcon = searchControl.createSpan({
        cls: 'note-tree-search-icon',
    });
    setIcon(searchIcon, 'search');
    const searchInput = searchControl.createEl('input', {
        cls: 'note-tree-search-input',
        attr: {
            type: 'search',
            placeholder: 'Search',
            'aria-label':
                'Search note titles and contents, or use tag, path, file, line, section, or property filters',
            role: 'combobox',
            'aria-autocomplete': 'list',
            'aria-haspopup': 'listbox',
            'aria-expanded': 'false',
        },
    });
    const suggestionsId = `note-tree-search-suggestions-${nextSearchSuggestionsId++}`;
    const suggestions = searchControl.createDiv({
        cls: 'note-tree-search-suggestions',
        attr: { hidden: '' },
    });
    const suggestionsHeader = suggestions.createDiv({
        cls: 'note-tree-search-suggestions-header',
    });
    const suggestionsTitle = suggestionsHeader.createSpan();
    suggestionsTitle.textContent = 'Search options';
    const suggestionsList = suggestions.createDiv({
        cls: 'note-tree-search-suggestions-list',
        attr: {
            id: suggestionsId,
            role: 'listbox',
            'aria-label': 'Search options',
        },
    });
    searchInput.setAttribute('aria-controls', suggestionsId);
    let activeSuggestion = -1;
    const suggestionButtons = SEARCH_SUGGESTIONS.map((suggestion, index) => {
        const button = suggestionsList.createEl('button', {
            cls: 'note-tree-search-suggestion',
            attr: {
                id: `${suggestionsId}-option-${index}`,
                type: 'button',
                role: 'option',
                'aria-selected': 'false',
            },
        });
        const operator = button.createSpan({
            cls: 'note-tree-search-suggestion-operator',
        });
        operator.textContent = suggestion.operator;
        const description = button.createSpan({
            cls: 'note-tree-search-suggestion-description',
        });
        description.textContent = suggestion.description;
        button.addEventListener('pointerdown', (event) =>
            event.preventDefault(),
        );
        button.addEventListener('click', () => applySuggestion(index));
        return button;
    });
    const clearButton = createButton(searchControl, 'Clear search', 'x', () => {
        searchInput.value = '';
        clearButton.hidden = true;
        setSuggestionsOpen(false);
        onSearchChange('', searchOpen);
        searchInput.focus();
    });
    clearButton.classList.add('note-tree-search-clear');
    clearButton.hidden = true;
    let searchOpen = false;

    function setSuggestionsOpen(open: boolean) {
        suggestions.hidden = !open;
        searchInput.setAttribute('aria-expanded', String(open));
        activeSuggestion = -1;
        for (const button of suggestionButtons)
            button.setAttribute('aria-selected', 'false');
        searchInput.removeAttribute('aria-activedescendant');
    }

    function applySuggestion(index: number) {
        const suggestion = SEARCH_SUGGESTIONS[index];
        if (!suggestion) return;
        const value = searchInput.value;
        const start = searchInput.selectionStart ?? value.length;
        const end = searchInput.selectionEnd ?? start;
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
            suggestion.operator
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
        const insertion = `${prefix}${exclusion}${suggestion.operator}${suffix}`;
        searchInput.value =
            value.slice(0, insertionStart) +
            insertion +
            value.slice(insertionEnd);
        const operatorStart = insertionStart + prefix.length + exclusion.length;
        if (suggestion.operator === '[property]') {
            searchInput.setSelectionRange(
                operatorStart + 1,
                operatorStart + 'property'.length + 1,
            );
        } else {
            const cursor = operatorStart + suggestion.operator.length;
            searchInput.setSelectionRange(cursor, cursor);
        }
        clearButton.hidden = !searchInput.value;
        setSuggestionsOpen(false);
        onSearchChange(searchInput.value, true);
        searchInput.focus();
    }

    function selectActiveSuggestion(index: number) {
        activeSuggestion =
            (index + suggestionButtons.length) % suggestionButtons.length;
        suggestionButtons.forEach((button, buttonIndex) => {
            const selected = buttonIndex === activeSuggestion;
            button.setAttribute('aria-selected', String(selected));
            if (selected)
                searchInput.setAttribute('aria-activedescendant', button.id);
        });
    }

    function setSearchOpen(open: boolean) {
        searchOpen = open;
        searchRow.hidden = !open;
        searchButton.setAttribute('aria-pressed', String(open));
        searchButton.setAttribute(
            'aria-label',
            open ? 'Close search' : 'Search notes',
        );
        if (open) {
            window.requestAnimationFrame(() => searchInput.focus());
        } else {
            searchInput.value = '';
            clearButton.hidden = true;
            setSuggestionsOpen(false);
            onSearchChange('', false);
        }
    }

    searchInput.addEventListener('input', () => {
        clearButton.hidden = !searchInput.value;
        setSuggestionsOpen(Boolean(searchInput.value.trim()));
        onSearchChange(searchInput.value, true);
    });
    searchInput.addEventListener('focus', () => {
        if (searchInput.value.trim()) setSuggestionsOpen(true);
    });
    searchInput.addEventListener('blur', () => setSuggestionsOpen(false));
    searchInput.addEventListener('keydown', (event) => {
        if (!suggestions.hidden) {
            if (event.key === 'ArrowDown') {
                event.preventDefault();
                selectActiveSuggestion(activeSuggestion + 1);
                return;
            }
            if (event.key === 'ArrowUp') {
                event.preventDefault();
                selectActiveSuggestion(
                    activeSuggestion < 0
                        ? suggestionButtons.length - 1
                        : activeSuggestion - 1,
                );
                return;
            }
            if (event.key === 'Enter' && activeSuggestion >= 0) {
                event.preventDefault();
                applySuggestion(activeSuggestion);
                return;
            }
            if (event.key === 'Escape') {
                event.preventDefault();
                setSuggestionsOpen(false);
                return;
            }
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            setSearchOpen(false);
            searchButton.focus();
        }
    });
    const update = () => {
        const anyExpanded = store.searchResults
            ? store
                  .searchExpandableKeys()
                  .some((key) => !store.searchCollapsed.has(key))
            : store.expanded.size > 0;
        collapseButton.setAttribute(
            'aria-label',
            anyExpanded ? 'Collapse all' : 'Expand all',
        );
        setIcon(
            collapseButton,
            anyExpanded ? 'chevrons-down-up' : 'chevrons-up-down',
        );
        revealButton.setAttribute('aria-pressed', String(store.autoReveal));
        revealCurrentButton.disabled = !app.workspace.getActiveFile();
    };
    const destroy = store.subscribe(update);
    let activePath = app.workspace.getActiveFile()?.path ?? null;
    const fileOpenRef = app.workspace.on('file-open', () => {
        const nextPath = app.workspace.getActiveFile()?.path ?? null;
        if (nextPath !== activePath) store.resetRevealCycle();
        activePath = nextPath;
        update();
    });
    update();

    return {
        toolbar,
        searchRow,
        destroy: () => {
            destroy();
            app.workspace.offref(fileOpenRef);
        },
    };
}
