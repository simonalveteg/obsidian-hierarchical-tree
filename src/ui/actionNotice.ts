import { Notice, type App } from 'obsidian';
import { actionHistory, type Change } from '../core/history';
import { ActionHistoryModal } from './ActionHistoryModal';

const NOTICE_DURATION_MS = 8000;

/** Adds a completed action to the history and announces it. */
export function recordAction(app: App, title: string, changes: Change[]): void {
    if (changes.length === 0) return;
    actionHistory.add(title, changes);
    const fragment = createFragment();
    const wrapper = fragment.createDiv({ cls: 'note-tree-action-notice' });
    wrapper.createSpan({ text: title });
    const view = wrapper.createEl('button', {
        cls: 'note-tree-action-notice-view',
        text: 'View',
    });
    view.addEventListener('click', () => new ActionHistoryModal(app).open());
    new Notice(fragment, NOTICE_DURATION_MS);
}
