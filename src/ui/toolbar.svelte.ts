import { Notice, setIcon, type App } from 'obsidian';
import type { TreeNode } from '../core/tree';
import type { TreeStore } from './store.svelte';
import { addChildNote } from '../actions/createNote';
import { noteActionNotice } from '../actions/notices';
import { type SortControls, showSortMenu } from './menu';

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
) {
    const toolbar = container.createDiv({
        cls: 'note-tree-toolbar',
        attr: { role: 'toolbar' },
    });

    createButton(toolbar, 'New note', 'square-pen', () => {
        void addChildNote(app).then((file) =>
            app.workspace.getLeaf(false).openFile(file).then(() => {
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
        'Auto-reveal current file',
        'gallery-vertical',
        () => {
            store.autoReveal = !store.autoReveal;
            new Notice(
                `Auto-reveal ${store.autoReveal ? 'enabled' : 'disabled'}`,
            );
        },
    );
    const collapseButton = createButton(toolbar, 'Expand all', null, () => {
        const collapsing = store.expanded.size > 0;
        if (collapsing) store.expanded.clear();
        else expandAll(store.roots, store.expanded);
        new Notice(collapsing ? 'Tree collapsed' : 'Tree expanded');
    });

    const destroy = $effect.root(() => {
        $effect(() => {
            const anyExpanded = store.expanded.size > 0;
            collapseButton.setAttribute(
                'aria-label',
                anyExpanded ? 'Collapse all' : 'Expand all',
            );
            setIcon(
                collapseButton,
                anyExpanded ? 'chevrons-down-up' : 'chevrons-up-down',
            );
        });
        $effect(() => {
            revealButton.setAttribute('aria-pressed', String(store.autoReveal));
        });
    });

    return { toolbar, destroy };
}
