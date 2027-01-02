import {
    MarkdownRenderer,
    type App,
    type Component,
    type MarkdownPostProcessorContext,
} from 'obsidian';
import { editorBase, fenceBase } from '../core/basesQueries';

interface EditableContext extends MarkdownPostProcessorContext {
    replace?: (text: string) => void;
    replaceCode?: (source: string) => void;
}

interface EditorBlock {
    text: string;
    active: boolean;
    probe: boolean;
    probeResult: boolean;
    replaceCode?: (source: string) => void;
    onChange: (source: string) => void;
    onError: (message: string) => void;
}

const editorBlocks = new WeakMap<HTMLElement, EditorBlock>();

export function connectBasesEditor(
    el: HTMLElement,
    context: MarkdownPostProcessorContext,
): void {
    const block = editorBlocks.get(el);
    if (!block) return;
    const editable = context as EditableContext;
    block.replaceCode = (source) => editable.replaceCode?.(source);
    editable.getSectionInfo = () => ({
        text: block.text,
        lineStart: 0,
        lineEnd: block.text.split('\n').length - 1,
    });
    editable.replace = (text) => {
        if (!block.active) return;
        if (block.probe) {
            block.probeResult = text === block.text;
            return;
        }
        block.text = text;
        const firstNewline = text.indexOf('\n');
        const lastNewline = text.lastIndexOf('\n');
        const opening = text.slice(0, firstNewline);
        const closing = text.slice(lastNewline + 1);
        if (
            !/^~{4,}base$/.test(opening) ||
            closing !== opening.slice(0, -4) ||
            lastNewline <= firstNewline
        ) {
            block.onError(
                'Bases returned an invalid editor block. Changes were not saved.',
            );
            return;
        }
        const source = text.slice(firstNewline + 1, lastNewline);
        try {
            editorBase(source);
        } catch (error) {
            block.onError(
                error instanceof Error ? error.message : String(error),
            );
            return;
        }
        block.onChange(source);
    };
}

export async function renderBasesEditor(
    app: App,
    source: string,
    el: HTMLElement,
    owner: Component,
    onChange: (source: string) => void,
    onError: (message: string) => void,
): Promise<boolean> {
    const prepared = editorBase(source).trimEnd();
    const block: EditorBlock = {
        text: fenceBase(prepared),
        active: true,
        probe: false,
        probeResult: false,
        onChange,
        onError,
    };
    editorBlocks.set(el, block);
    owner.register(() => {
        block.active = false;
        editorBlocks.delete(el);
    });
    await MarkdownRenderer.render(app, block.text, el, '', owner);
    const error = el.querySelector('.bases-error')?.textContent?.trim();
    if (error) throw new Error(error);
    if (!el.querySelector('.bases-view'))
        throw new Error('Enable the Bases core plugin to edit filters.');
    block.probe = true;
    try {
        block.replaceCode?.(prepared);
    } finally {
        block.probe = false;
    }
    return block.probeResult;
}
