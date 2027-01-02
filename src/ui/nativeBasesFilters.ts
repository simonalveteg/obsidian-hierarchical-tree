import {
    MarkdownRenderer,
    Platform,
    parseYaml,
    stringifyYaml,
    type App,
    type Component,
    type QueryController,
} from 'obsidian';
import {
    editorBase,
    fenceBase,
    queryBase,
    watchBasesController,
} from '../core/basesQueries';

type Criteria =
    string | { and: Criteria[] } | { or: Criteria[] } | { not: Criteria[] };

interface NativeSection {
    sectionEl: HTMLElement;
    root: { serialize(): unknown };
    constructor: new (
        name: string,
        icon: string,
        collapsed: boolean,
    ) => NativeSection;
}

interface NativeEditor {
    updateQuery(callback: () => void, filters: unknown[]): void;
    display(): void;
    clearSpringLoad(): void;
    saveFn: unknown;
    constructor: new (
        context: Record<string, unknown>,
        host: () => { isSheet: boolean; scrollEl: HTMLElement },
        sections: NativeSection[],
    ) => NativeEditor;
}

interface NativeController {
    app: App;
    query: {
        constructor: {
            parse(value: { filters: Criteria }): {
                filters: { hasError(): boolean };
            };
        };
    };
    filterMenu: { viewSection: NativeSection; filterEditor: NativeEditor };
    getViewConfig: (...args: unknown[]) => unknown;
    getProperties: (...args: unknown[]) => unknown;
    evaluateProperty: (...args: unknown[]) => unknown;
    getWidgetForProperty: (...args: unknown[]) => unknown;
    getEditorLanguageSupport: (...args: unknown[]) => unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function supportsNativeEditor(
    value: QueryController,
): value is QueryController & NativeController {
    if (
        !isRecord(value) ||
        !isRecord(value.query) ||
        !isRecord(value.filterMenu)
    )
        return false;
    const menu = value.filterMenu;
    const queryClass = value.query.constructor;
    return (
        isRecord(menu.viewSection) &&
        isRecord(menu.filterEditor) &&
        typeof menu.viewSection.constructor === 'function' &&
        typeof menu.filterEditor.constructor === 'function' &&
        typeof queryClass === 'function' &&
        typeof Reflect.get(queryClass, 'parse') === 'function' &&
        [
            'getViewConfig',
            'getProperties',
            'evaluateProperty',
            'getWidgetForProperty',
            'getEditorLanguageSupport',
        ].every((name) => typeof value[name] === 'function')
    );
}

function countConditions(value: unknown): number | null {
    if (value === null || value === undefined) return 0;
    if (typeof value === 'string') return value.trim() ? 1 : null;
    if (!isRecord(value)) return null;
    const keys = Object.keys(value);
    const operator = keys[0];
    if (
        keys.length !== 1 ||
        !operator ||
        !['and', 'or', 'not'].includes(operator)
    )
        return null;
    const children = value[operator];
    if (!Array.isArray(children)) return null;
    let count = 0;
    for (const child of children) {
        const childCount = countConditions(child);
        if (childCount === null) return null;
        count += childCount;
    }
    return count;
}

function readConfig(source: string): {
    base: Record<string, unknown>;
    view: Record<string, unknown>;
} {
    const parsed: unknown = parseYaml(editorBase(source));
    if (
        !isRecord(parsed) ||
        !Array.isArray(parsed.views) ||
        !isRecord(parsed.views[0])
    )
        throw new Error('The Bases filter configuration is invalid.');
    return { base: parsed, view: parsed.views[0] };
}

function buildNativeControls(
    controller: NativeController,
    host: HTMLElement,
    source: () => string,
    owner: Component,
    onChange: (source: string) => void,
    onError: (message: string) => void,
): void {
    const { query, filterMenu } = controller;
    const Section = filterMenu.viewSection.constructor;
    const Editor = filterMenu.filterEditor.constructor;
    const section = new Section('Filters', '', false);
    if (!section.sectionEl || section === filterMenu.viewSection)
        throw new Error('Could not create independent Bases filter sections.');
    section.sectionEl.classList.add('note-hierarchy-view-filter-section');
    const menu = host.createDiv({
        cls: `menu note-hierarchy-inline-filter-menu${Platform.isMobile ? ' mod-sheet' : ''}`,
    });
    owner.register(() => menu.remove());
    const panel = menu.createDiv({ cls: 'bases-filter-page' });
    const context = {
        app: controller.app,
        getViewConfig: controller.getViewConfig.bind(controller),
        getProperties: controller.getProperties.bind(controller),
        evaluateProperty: controller.evaluateProperty.bind(controller),
        getWidgetForProperty: controller.getWidgetForProperty.bind(controller),
        getEditorLanguageSupport:
            controller.getEditorLanguageSupport.bind(controller),
    };
    const editor = new Editor(
        context,
        () => ({ isSheet: Platform.isMobile, scrollEl: menu }),
        [section],
    );
    if (
        editor === filterMenu.filterEditor ||
        typeof editor.updateQuery !== 'function' ||
        typeof editor.display !== 'function' ||
        typeof editor.clearSpringLoad !== 'function'
    )
        throw new Error('Could not create an independent Bases filter editor.');
    panel.append(section.sectionEl);

    let active = true;
    owner.register(() => {
        active = false;
        editor.saveFn = null;
        editor.clearSpringLoad();
    });
    const initial = readConfig(source());
    const parse = (value: unknown) => {
        if (value === undefined || value === null) return null;
        if (countConditions(value) === null)
            throw new Error('The Bases filter is invalid.');
        return query.constructor.parse({ filters: value as Criteria }).filters;
    };
    const global =
        initial.base.filters === 'true' ? undefined : initial.base.filters;
    const view = initial.view.filters;
    const combined =
        global == null ? view : view == null ? global : { and: [global, view] };
    const filter = parse(combined);
    if (filter?.hasError())
        throw new Error(
            'Fix the existing Bases filter before editing it here.',
        );

    let ready = false;
    let previous = '';
    let sourceFilters = JSON.stringify([
        initial.base.filters ?? null,
        initial.view.filters ?? null,
    ]);
    editor.updateQuery(() => {
        if (!active || !ready) return;
        try {
            const value = section.root.serialize();
            const count = countConditions(value);
            if (
                count === null ||
                count !==
                    section.sectionEl.querySelectorAll('.filter-row').length
            )
                throw new Error(
                    'Complete or remove unfinished filters before saving.',
                );
            if (parse(value)?.hasError())
                throw new Error('Fix invalid filters before saving.');
            const fingerprint = JSON.stringify(value ?? null);
            if (fingerprint !== previous) {
                const current = readConfig(source());
                if (
                    JSON.stringify([
                        current.base.filters ?? null,
                        current.view.filters ?? null,
                    ]) !== sourceFilters
                )
                    throw new Error(
                        'Filters changed elsewhere. Reopen the editor before saving.',
                    );
                delete current.base.filters;
                if (value === null || value === undefined)
                    delete current.view.filters;
                else current.view.filters = value;
                onChange(stringifyYaml(current.base));
                sourceFilters = JSON.stringify([null, value ?? null]);
            }
            previous = fingerprint;
            onError('');
        } catch (error) {
            onError(error instanceof Error ? error.message : String(error));
        }
    }, [filter]);
    editor.display();
    panel.append(section.sectionEl);
    if (
        typeof section.root?.serialize !== 'function' ||
        !section.sectionEl.hasChildNodes()
    )
        throw new Error('The Bases filter editor did not render its controls.');
    previous = JSON.stringify(section.root.serialize() ?? null);
    ready = true;
}

export async function renderNativeBasesFilters(
    app: App,
    source: () => string,
    host: HTMLElement,
    owner: Component,
    onChange: (source: string) => void,
    onError: (message: string) => void,
): Promise<void> {
    let closed = false;
    const queryHost = host.createDiv({
        cls: 'note-hierarchy-native-query',
        attr: { 'aria-hidden': 'true', inert: '' },
    });
    owner.register(() => {
        closed = true;
        queryHost.remove();
    });
    let cancelWait: (() => void) | undefined;
    const controller = new Promise<QueryController>((resolve, reject) => {
        const watch = watchBasesController((value) => resolve(value));
        const timer = window.setTimeout(
            () =>
                reject(
                    new Error('Bases did not initialize the filter editor.'),
                ),
            5000,
        );
        cancelWait = () => {
            window.clearTimeout(timer);
            watch.dispose();
            reject(new Error('The filter editor was closed.'));
        };
        owner.register(cancelWait);
        void MarkdownRenderer.render(
            app,
            fenceBase(queryBase(source(), watch.key)),
            queryHost,
            '',
            owner,
        ).catch(reject);
    });
    try {
        const result = await controller;
        if (closed) throw new Error('The filter editor was closed.');
        if (!supportsNativeEditor(result))
            throw new Error(
                'This Obsidian version does not expose a compatible filter editor.',
            );
        buildNativeControls(result, host, source, owner, onChange, onError);
    } finally {
        cancelWait?.();
    }
}
