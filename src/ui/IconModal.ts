import {
    App,
    ButtonComponent,
    Modal,
    Notice,
    TFile,
    debounce,
    getIconIds,
    setIcon,
} from 'obsidian';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { frontmatterIcon } from './icons';
import ActionModalLayout from './ActionModalLayout';
import { createModalButtonRow } from './ModalButtonRow';
import type { ActionSummaryProps } from './ActionSummary';
import { describeNotes } from '../actions/notices';
import { iconChange } from '../actions/changes';
import type { Change } from '../core/history';
import { recordAction } from './actionNotice';
import { DEFAULT_SETTINGS } from '../settings';

const CHUNK = 200;
const PREFIX = 'lucide-';

export class IconModal extends Modal {
    private readonly all: string[];
    private current: string | null | undefined;
    private hasAnyIcon: boolean;
    private selected: string | null | undefined;
    private filtered: string[] = [];
    private rendered = 0;
    private gridEl!: HTMLElement;
    private applyBtn!: ButtonComponent;
    private removeBtn!: ButtonComponent;
    private titleIconEl!: HTMLElement;
    private layoutRoot: Root | null = null;
    private modalContent!: HTMLElement;
    private modalFooter!: HTMLElement;

    constructor(
        app: App,
        private files: TFile[],
        private readonly adjustSelection?: (
            current: TFile[],
            update: (files: TFile[]) => void,
        ) => void,
        private readonly onSelect?: (icon: string | null) => void,
        private readonly initialIcon?: string | null,
        private readonly iconProperty = DEFAULT_SETTINGS.iconProperty,
    ) {
        super(app);
        this.all = getIconIds()
            .filter((id) => id.startsWith(PREFIX))
            .map((id) => id.slice(PREFIX.length))
            .sort();
        this.hasAnyIcon = false;
        this.updateCurrent();
        this.selected = this.current;
    }

    private updateCurrent() {
        const icons = this.files.map((file) =>
            frontmatterIcon(this.app, file, this.iconProperty),
        );
        this.hasAnyIcon = icons.some((icon) => icon !== null);
        this.current = this.onSelect
            ? (this.initialIcon ?? null)
            : icons.every((icon) => icon === icons[0])
              ? (icons[0] ?? null)
              : undefined;
    }

    private updateFiles(files: TFile[]) {
        this.files = files;
        this.updateCurrent();
        this.updateApply();
        this.renderActionLayout();
    }

    static choose(
        app: App,
        current: string | null,
        onSelect: (icon: string | null) => void,
    ): void {
        new IconModal(app, [], undefined, onSelect, current).open();
    }

    onOpen() {
        const { contentEl, titleEl } = this;
        titleEl.empty();
        titleEl.addClass('note-tree-icon-title');
        this.titleIconEl = titleEl.createSpan({
            cls: 'note-tree-icon-title-icon',
        });
        titleEl.createSpan({
            text: this.onSelect ? 'Choose an icon' : 'Change icon',
        });
        this.updateTitle();
        this.layoutRoot = createRoot(contentEl);
        this.renderActionLayout();

        const search = this.modalContent.createEl('input', {
            type: 'search',
            placeholder: `Search ${this.all.length} icons...`,
            cls: 'note-tree-icon-search',
        });
        search.addEventListener(
            'input',
            debounce(() => this.filter(search.value), 100, true),
        );

        this.gridEl = this.modalContent.createDiv({
            cls: 'note-tree-icon-grid',
        });
        this.gridEl.addEventListener('scroll', () => {
            const el = this.gridEl;
            if (el.scrollTop + el.clientHeight >= el.scrollHeight - 200)
                this.renderMore();
        });

        const footer = this.modalFooter;

        const footerButtons = createModalButtonRow(footer, {
            left: [
                {
                    id: 'remove',
                    label: 'Remove icon',
                    warning: true,
                    onClick: () => this.select(null),
                },
                ...(this.adjustSelection
                    ? [
                          {
                              id: 'adjust-selection',
                              label: 'Adjust selection',
                              onClick: () =>
                                  this.adjustSelection?.(this.files, (files) =>
                                      this.updateFiles(files),
                                  ),
                          },
                      ]
                    : []),
            ],
            right: [
                {
                    id: 'cancel',
                    label: 'Cancel',
                    onClick: () => this.close(),
                },
                {
                    id: 'apply',
                    label: 'Apply',
                    cta: true,
                    onClick: () => {
                        if (this.selected === undefined) return;
                        if (this.onSelect) {
                            this.onSelect(this.selected);
                            this.close();
                        } else void this.save(this.selected);
                    },
                },
            ],
        });
        this.removeBtn = footerButtons.get('remove')!;
        this.applyBtn = footerButtons.get('apply')!;
        this.updateApply();

        this.filter('');
        this.revealCurrent();
        search.focus();
    }

    onClose() {
        this.layoutRoot?.unmount();
        this.layoutRoot = null;
        this.contentEl.empty();
    }

    private filter(query: string) {
        const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
        this.filtered = terms.length
            ? this.all.filter((id) => terms.every((t) => id.includes(t)))
            : this.all;
        this.rendered = 0;
        this.gridEl.empty();
        this.gridEl.scrollTop = 0;
        this.renderMore();
    }

    private renderMore() {
        const end = Math.min(this.rendered + CHUNK, this.filtered.length);
        for (let i = this.rendered; i < end; i++) {
            const id = this.filtered[i]!;
            const cell = this.gridEl.createEl('button', {
                cls: 'note-tree-icon-cell',
                attr: { 'aria-label': id, 'data-icon': id },
            });
            cell.toggleClass('is-selected', id === this.selected);
            setIcon(cell, id);
            cell.addEventListener('click', () => this.select(id));
        }
        this.rendered = end;
    }

    private select(id: string | null) {
        this.selected = id;
        for (const cell of Array.from(this.gridEl.children)) {
            cell.toggleClass(
                'is-selected',
                cell.getAttribute('data-icon') === id,
            );
        }
        this.updateApply();
        this.renderActionLayout();
        this.updateTitle();
    }

    private renderActionLayout() {
        const root = this.layoutRoot;
        if (!root) return;
        const iconLabel =
            typeof this.selected === 'string'
                ? this.selected
                : this.selected === null
                  ? 'Remove icon'
                  : 'Choose an icon';
        const summary: ActionSummaryProps | null =
            this.files.length > 0
                ? {
                      summary: `Changing icon for ${this.files.length} ${this.files.length === 1 ? 'file' : 'files'}`,
                      files: this.files,
                      targetLabel: 'Icon:',
                      targetValue: iconLabel,
                      targetIcon:
                          typeof this.selected === 'string'
                              ? this.selected
                              : undefined,
                      className: 'note-tree-icon-change-summary',
                      detailsClassName: 'note-tree-icon-change-summary-details',
                      targetClassName: 'note-tree-icon-change-summary-target',
                      targetValueClassName:
                          'note-tree-icon-change-summary-value',
                      filesLabel: 'Files affected by this icon change',
                  }
                : null;
        flushSync(() =>
            root.render(
                createElement(ActionModalLayout, {
                    summary,
                    contentClassName: 'note-tree-icon-modal',
                    footerClassName: 'note-tree-icon-footer',
                    onContentReady: (element) => {
                        if (element) this.modalContent = element;
                    },
                    onFooterReady: (element) => {
                        if (element) this.modalFooter = element;
                    },
                }),
            ),
        );
    }

    private updateTitle() {
        this.titleIconEl.empty();
        this.titleIconEl.toggle(this.selected != null);
        if (this.selected) setIcon(this.titleIconEl, this.selected);
    }

    private updateApply() {
        this.applyBtn.setDisabled(
            this.selected === undefined || this.selected === this.current,
        );
        this.removeBtn.setDisabled(
            this.selected === null ||
                (this.selected === undefined && !this.hasAnyIcon),
        );
    }

    private revealCurrent() {
        if (!this.current) return;
        const index = this.filtered.indexOf(this.current);
        if (index < 0) return;
        while (this.rendered <= index) this.renderMore();
        this.gridEl
            .querySelector(`[data-icon="${CSS.escape(this.current)}"]`)
            ?.scrollIntoView({ block: 'center' });
    }

    private async save(icon: string | null) {
        this.close();
        const property = this.iconProperty;
        const changes: Change[] = [];
        const record = () =>
            recordAction(
                this.app,
                `${icon === null ? 'Removed icon from' : 'Changed icon of'} ${describeNotes(changes.map((change) => change.paths[0]!))}`,
                changes,
            );
        try {
            for (const file of this.files) {
                let previous: unknown;
                await this.app.fileManager.processFrontMatter(
                    file,
                    (fm: Record<string, unknown>) => {
                        previous = fm[property];
                        if (icon === null) delete fm[property];
                        else fm[property] = icon;
                    },
                );
                if ((previous ?? null) !== icon)
                    changes.push(
                        iconChange(
                            this.app,
                            file.path,
                            property,
                            previous,
                            icon,
                        ),
                    );
            }
            record();
        } catch (error) {
            console.error('IconModal save failed', error);
            new Notice('Could not update icon');
            record();
        }
    }
}
