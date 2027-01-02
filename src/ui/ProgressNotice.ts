import { Notice } from 'obsidian';

const FRAME_BUDGET_MS = 30;

export class ProgressNotice {
    private readonly notice: Notice;
    private readonly bar: HTMLProgressElement;
    private readonly labelEl: HTMLElement;
    private done = 0;
    private lastYield = performance.now();

    constructor(
        label: string,
        private readonly total: number,
    ) {
        const fragment = createFragment();
        const wrapper = fragment.createDiv({
            cls: 'note-tree-progress-notice',
        });
        this.labelEl = wrapper.createDiv({ text: label });
        this.bar = wrapper.createEl('progress');
        this.bar.max = Math.max(total, 1);
        this.bar.value = 0;
        this.notice = new Notice(fragment, 0);
    }

    // Yields to the event loop at most once per frame budget so the UI can repaint.
    async advance(label?: string): Promise<void> {
        this.done = Math.min(this.done + 1, this.total);
        this.bar.value = this.done;
        if (label) this.labelEl.setText(label);
        if (performance.now() - this.lastYield < FRAME_BUDGET_MS) return;
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        this.lastYield = performance.now();
    }

    hide(): void {
        this.notice.hide();
    }
}
