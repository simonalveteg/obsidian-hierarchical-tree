import { Menu, MenuItem, type TFile } from 'obsidian';
import { type TreeNode } from '../core/tree';
import type { NoteRef } from '../core/notes';
import { SORT_IDS, sortLabel, sortGroup, type SortId } from '../core/sorting';
import {
    getAvailableActions,
    MenuAction,
    performMenuAction,
    type Env,
    type RegisteredAction,
    type Selection,
} from '../actions/selection';
import type { ActionMenuItem } from '../actions/actionTypes';
import { UiSection, UiTarget } from '../actions/selection';

export type SubmenuItem = MenuItem & { setSubmenu(): Menu };
export interface SortTarget {
    id: string;
    label: string;
    icon: string | null;
    current: SortId | undefined; // undefined = uses default
}

export interface SortControls {
    getDefault(): SortId;
    targets(): SortTarget[];
    setDefault(id: SortId): void;
    setOverride(groupId: string, id: SortId | undefined): void;
}

function addSortItems(
    menu: Menu,
    current: SortId | undefined,
    onSelect: (id: SortId) => void,
): void {
    let previous: string | undefined;
    for (const id of SORT_IDS) {
        const group = sortGroup(id);
        if (previous !== undefined && group !== previous) menu.addSeparator();
        previous = group;
        menu.addItem((item) =>
            item
                .setTitle(sortLabel(id))
                .setChecked(id === current)
                .onClick(() => onSelect(id)),
        );
    }
}

function sortMenuItems(
    current: SortId | undefined,
    onSelect: (id: SortId) => void,
): ActionMenuItem[] {
    const entries: ActionMenuItem[] = [];
    let previous: string | undefined;
    for (const id of SORT_IDS) {
        const group = sortGroup(id);
        if (previous !== undefined && group !== previous)
            entries.push({ separator: true, run: () => undefined });
        previous = group;
        entries.push({
            title: sortLabel(id),
            checked: id === current,
            run: () => onSelect(id),
        });
    }
    return entries;
}

export function targetSortMenuItems(
    target: SortTarget,
    controls: SortControls,
): ActionMenuItem[] {
    return [
        {
            title: 'Use default',
            checked: target.current === undefined,
            run: () => controls.setOverride(target.id, undefined),
        },
        { separator: true, run: () => undefined },
        ...sortMenuItems(target.current, (id) =>
            controls.setOverride(target.id, id),
        ),
    ];
}

function addMenuItems(menu: Menu, entries: ActionMenuItem[]): void {
    for (const entry of entries) {
        if (entry.separator) {
            menu.addSeparator();
            continue;
        }
        menu.addItem((item) => {
            if (entry.title) item.setTitle(entry.title);
            if (entry.icon) item.setIcon(entry.icon);
            if (entry.checked !== undefined) item.setChecked(entry.checked);
            item.onClick(() => void entry.run());
        });
    }
}

export function addTargetSortItems(
    item: MenuItem,
    target: SortTarget,
    controls: SortControls,
): void {
    const sub = (item as SubmenuItem).setSubmenu();
    addMenuItems(sub, targetSortMenuItems(target, controls));
}

export function showSortMenu(
    anchor: HTMLElement,
    controls: SortControls,
): void {
    const menu = new Menu();

    menu.addItem((item) => {
        item.setTitle('Default sort').setIcon('arrow-up-down');
        addSortItems(
            (item as SubmenuItem).setSubmenu(),
            controls.getDefault(),
            (id) => controls.setDefault(id),
        );
    });

    menu.addSeparator();

    for (const target of controls.targets()) {
        menu.addItem((item) => {
            item.setTitle(target.label);
            if (target.icon) item.setIcon(target.icon);
            addTargetSortItems(item, target, controls);
        });
    }

    const rect = anchor.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.bottom });
}

export function showGroupSortMenu(
    event: MouseEvent,
    groupId: string,
    controls: SortControls,
): void {
    const target = controls.targets().find((item) => item.id === groupId);
    if (!target) return;
    const menu = new Menu();
    menu.addItem((item) =>
        item
            .setTitle('Use default')
            .setChecked(target.current === undefined)
            .onClick(() => controls.setOverride(target.id, undefined)),
    );
    menu.addSeparator();
    addSortItems(menu, target.current, (id) =>
        controls.setOverride(target.id, id),
    );
    menu.showAtMouseEvent(event);
}

export function showMenu(
    node: TreeNode,
    parent: TFile | null,
    event: MouseEvent,
    groupId: string,
    env: Env,
    selectedNotes: { key: string; note: NoteRef }[],
): void {
    const menu = new Menu();
    const rangeSelection =
        node.kind === 'file' &&
        selectedNotes.length > 1 &&
        selectedNotes.some((entry) => entry.key === node.key);
    const selection: Selection = rangeSelection
        ? {
              kind: UiTarget.Notes,
              notes: selectedNotes.map((entry) => entry.note),
          }
        : node.kind === 'group'
          ? { kind: UiTarget.Group, groupId: node.group.id }
          : {
                kind: UiTarget.Note,
                note: { file: node.file, parent, groupId },
            };
    const actions = getAvailableActions(selection, env);
    const addAction = ({ id, definition }: RegisteredAction) => {
        menu.addItem((item) => {
            item.setTitle(
                typeof definition.title === 'function'
                    ? definition.title(selection, env)
                    : definition.title,
            ).setIcon(definition.icon);
            if (definition.warning) item.setWarning(true);
            if (definition.submenu) {
                const submenu = (item as SubmenuItem).setSubmenu();
                addMenuItems(submenu, definition.submenu(selection, env));
                return;
            }
            item.onClick(() => {
                void performMenuAction(id, selection, env);
            });
        });
    };
    if (
        selection.kind === UiTarget.Group &&
        selection.groupId !== 'vault' &&
        selection.groupId !== 'shortcuts' &&
        env.ui.openGroupSettings
    ) {
        menu.addItem((item) =>
            item
                .setTitle('Edit group')
                .setIcon('settings')
                .onClick(() => env.ui.openGroupSettings?.(selection.groupId)),
        );
        const renameIndex = actions.findIndex(
            ({ id }) => id === MenuAction.Rename,
        );
        if (renameIndex !== -1) addAction(actions.splice(renameIndex, 1)[0]!);
        if (actions.length) menu.addSeparator();
    }
    let previousSection: UiSection | undefined;

    for (const action of actions) {
        if (
            previousSection !== undefined &&
            previousSection !== action.definition.section
        )
            menu.addSeparator();
        previousSection = action.definition.section;
        addAction(action);
    }

    menu.showAtMouseEvent(event);
}
