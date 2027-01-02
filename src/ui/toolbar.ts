import { Notice, setIcon, type App, type TFile } from 'obsidian';
import type { TreeNode } from '../core/tree';
import type { TreeStore } from './store';
import { addChildNote, focusNoteName } from '../actions/createNote';
import { noteActionNotice } from '../actions/notices';
import { type SortControls, showSortMenu } from './menu';
import { createSearchSuggestions } from './searchSuggestions';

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
    getSearchFiles: () => TFile[],
    getSearchGroups: () => { id: string; label: string }[] = () => [],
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
                'Search note titles and contents, or use group, tag, path, file, line, section, or property filters',
            role: 'combobox',
            'aria-autocomplete': 'list',
            'aria-haspopup': 'listbox',
            'aria-expanded': 'false',
        },
    });
    const suggestions = createSearchSuggestions(
        app,
        searchControl,
        searchInput,
        getSearchFiles,
        () => {
            clearButton.hidden = !searchInput.value;
            onSearchChange(searchInput.value, true);
        },
        getSearchGroups,
    );
    const clearButton = createButton(searchControl, 'Clear search', 'x', () => {
        searchInput.value = '';
        clearButton.hidden = true;
        suggestions.close();
        onSearchChange('', searchOpen);
        searchInput.focus();
    });
    clearButton.classList.add('note-tree-search-clear');
    clearButton.hidden = true;
    let searchOpen = false;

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
            suggestions.close();
            onSearchChange('', false);
        }
    }

    searchInput.addEventListener('input', () => {
        clearButton.hidden = !searchInput.value;
        suggestions.refresh();
        onSearchChange(searchInput.value, true);
    });
    searchInput.addEventListener('focus', () => suggestions.refresh());
    searchInput.addEventListener('click', () => suggestions.refresh());
    searchInput.addEventListener('keyup', (event) => {
        if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key))
            suggestions.refresh();
    });
    searchInput.addEventListener('blur', () => suggestions.close());
    searchInput.addEventListener('keydown', (event) => {
        if (suggestions.handleKey(event)) return;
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
        openSearch: (query: string) => {
            searchInput.value = query;
            clearButton.hidden = !query;
            suggestions.close();
            setSearchOpen(true);
            onSearchChange(query, true);
        },
        destroy: () => {
            destroy();
            app.workspace.offref(fileOpenRef);
        },
    };
}
