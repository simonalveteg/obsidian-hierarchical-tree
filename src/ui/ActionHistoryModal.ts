import { ButtonComponent, Modal, Notice, setIcon } from 'obsidian';
import { actionHistory, type HistoryChange } from '../core/history';

export class ActionHistoryModal extends Modal {
    private unsubscribe: (() => void) | null = null;
    private busy = false;

    onOpen() {
        this.setTitle('Action history');
        this.unsubscribe = actionHistory.subscribe(() => this.render());
        this.render();
    }

    onClose() {
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.contentEl.empty();
    }

    private render() {
        const scroll =
            this.contentEl.querySelector('.note-tree-history')?.scrollTop ?? 0;
        this.contentEl.empty();
        const list = this.contentEl.createDiv({ cls: 'note-tree-history' });
        if (actionHistory.entries.length === 0)
            list.createEl('p', { text: 'No actions yet' });
        for (const entry of actionHistory.entries) {
            const section = list.createDiv({ cls: 'note-tree-history-entry' });
            const header = section.createDiv({
                cls: 'note-tree-history-header',
            });
            const heading = header.createDiv({ cls: 'note-tree-history-text' });
            heading.createDiv({
                cls: 'note-tree-history-title',
                text: entry.title,
            });
            heading.createDiv({
                cls: 'note-tree-history-detail',
                text: new Date(entry.time).toLocaleTimeString(),
            });
            this.addRevert(header, 'Revert action', entry.changes);
            for (const change of entry.changes) {
                const row = section.createDiv({
                    cls: 'note-tree-history-change',
                });
                const text = row.createDiv({ cls: 'note-tree-history-text' });
                text.createDiv({ text: change.paths[0] });
                const detail = text.createDiv({
                    cls: 'note-tree-history-detail',
                });
                for (const part of change.describe(change.paths)) {
                    if (typeof part === 'string') {
                        detail.appendText(part);
                        continue;
                    }
                    const value = detail.createSpan({
                        cls: `note-tree-history-value ${part.old ? 'is-old' : 'is-new'}`,
                    });
                    if (part.icon) {
                        value.addClass('is-icon');
                        value.setAttribute('aria-label', part.value);
                        setIcon(value, part.value);
                    } else value.setText(part.value);
                }
                this.addRevert(row, 'Revert', [change]);
            }
        }
        list.scrollTop = scroll;
    }

    private addRevert(
        container: HTMLElement,
        label: string,
        changes: HistoryChange[],
    ) {
        if (changes.every((change) => change.reverted)) {
            container.createSpan({
                cls: 'note-tree-history-detail',
                text: 'Reverted',
            });
            return;
        }
        new ButtonComponent(container)
            .setButtonText(label)
            .setDisabled(this.busy)
            .onClick(() => void this.revert(changes));
    }

    private async revert(changes: HistoryChange[]) {
        if (this.busy) return;
        this.busy = true;
        this.render();
        const errors = await actionHistory.revert(changes);
        this.busy = false;
        if (this.unsubscribe) this.render();
        if (errors.length > 0) {
            const more =
                errors.length > 3 ? `\nand ${errors.length - 3} more` : '';
            new Notice(
                `Could not revert:\n${errors.slice(0, 3).join('\n')}${more}`,
            );
        }
    }
}
