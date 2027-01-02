import {
    BasesView,
    Component,
    MarkdownRenderer,
    Notice,
    parseYaml,
    stringifyYaml,
    type App,
    type QueryController,
} from 'obsidian';

const VIEW_TYPE = 'hierarchical-notes-query';
const SINK_KEY = 'hierarchicalNotesQuery';
const sinks = new Map<string, (paths: Set<string>) => void>();
const controllerSinks = new Map<
    string,
    (controller: QueryController) => void
>();
let nextId = 0;

export const EMPTY_BASE = 'filters: "true"\n';

function parseBase(source: string): {
    base: Record<string, unknown>;
    view: Record<string, unknown> | null;
} {
    const parsed: unknown = parseYaml(source);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        throw new Error('Enter a YAML object with a filters section.');
    const base = parsed as Record<string, unknown>;
    if (base.views === undefined) return { base, view: null };
    if (!Array.isArray(base.views) || base.views.length !== 1)
        throw new Error('A filter must have exactly one Bases view.');
    const view: unknown = base.views[0];
    if (!view || typeof view !== 'object' || Array.isArray(view))
        throw new Error('The Bases view is invalid.');
    return { base, view: view as Record<string, unknown> };
}

function removeFalseConjunct(value: unknown): {
    value: unknown;
    changed: boolean;
} {
    if (value === 'false') return { value: undefined, changed: true };
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return { value, changed: false };
    const group = value as Record<string, unknown>;
    if (Object.keys(group).length !== 1 || !Array.isArray(group.and))
        return { value, changed: false };
    const children = group.and.map(removeFalseConjunct);
    if (!children.some((child) => child.changed))
        return { value, changed: false };
    const remaining = children
        .map((child) => child.value)
        .filter((child) => child !== undefined);
    return {
        value: remaining.length ? { and: remaining } : undefined,
        changed: true,
    };
}

export function removeLegacyFalseFilters(source: string): string {
    const { base, view } = parseBase(source);
    let changed = false;
    for (const target of [base, view]) {
        if (!target) continue;
        const result = removeFalseConjunct(target.filters);
        if (!result.changed) continue;
        if (result.value === undefined) delete target.filters;
        else target.filters = result.value;
        changed = true;
    }
    return changed ? stringifyYaml(base) : source;
}

export function editorBase(source: string): string {
    const { base, view } = parseBase(source);
    return stringifyYaml({
        ...base,
        views: [{ type: 'table', name: 'Filter', ...view }],
    });
}

export function queryBase(source: string, key: string): string {
    const { base, view } = parseBase(source);
    return stringifyYaml({
        ...base,
        views: [
            {
                type: VIEW_TYPE,
                name: 'Hierarchical notes',
                ...(view?.filters !== undefined
                    ? { filters: view.filters }
                    : {}),
                [SINK_KEY]: key,
            },
        ],
    });
}

export function watchBasesController(
    callback: (controller: QueryController) => void,
): {
    key: string;
    dispose: () => void;
} {
    const key = `hierarchical-notes-editor-${nextId++}`;
    controllerSinks.set(key, callback);
    return { key, dispose: () => controllerSinks.delete(key) };
}

export function fenceBase(source: string): string {
    const fence = '~'.repeat(
        Math.max(
            4,
            ...Array.from(
                source.matchAll(/~+/g),
                (match) => match[0].length + 1,
            ),
        ),
    );
    return `${fence}base\n${source.trimEnd()}\n${fence}`;
}

export class NotesBasesView extends BasesView {
    type = VIEW_TYPE;

    constructor(private readonly controller: QueryController) {
        super(controller);
    }

    onDataUpdated(): void {
        const key = this.config.get(SINK_KEY);
        if (typeof key === 'string') {
            controllerSinks.get(key)?.(this.controller);
            sinks.get(key)?.(
                new Set(this.data.data.map((entry) => entry.file.path)),
            );
        }
    }
}

export interface QueryDefinition {
    id: string;
    base: string;
}

export interface QueryState {
    paths: ReadonlySet<string>;
    error: string | null;
    pending: boolean;
}

class ActiveQuery extends Component {
    private readonly key = `hierarchical-notes-${nextId++}`;
    private active = false;

    constructor(
        private readonly app: App,
        private readonly host: HTMLElement,
        private readonly source: string,
        private readonly report: (state: QueryState) => void,
    ) {
        super();
    }

    onload(): void {
        this.active = true;
        sinks.set(this.key, (paths) =>
            this.report({ paths, error: null, pending: false }),
        );
        this.register(() => {
            this.active = false;
            sinks.delete(this.key);
        });
        void this.render();
    }

    private async render(): Promise<void> {
        const el = this.host.createDiv();
        this.register(() => el.remove());
        const observer = new MutationObserver(() => {
            const error = el.querySelector('.bases-error')?.textContent?.trim();
            if (error && this.active)
                this.report({ paths: new Set(), error, pending: false });
        });
        observer.observe(el, {
            childList: true,
            subtree: true,
            characterData: true,
        });
        this.register(() => observer.disconnect());
        try {
            const source = queryBase(this.source, this.key);
            await MarkdownRenderer.render(
                this.app,
                fenceBase(source),
                el,
                '',
                this,
            );
            if (!this.active) return;
            const error = el.querySelector('.bases-error')?.textContent?.trim();
            if (error) throw new Error(error);
            if (!el.querySelector('.bases-view'))
                throw new Error(
                    'Bases could not render this query. Enable the Bases core plugin.',
                );
        } catch (error) {
            if (!this.active) return;
            const message =
                error instanceof Error ? error.message : String(error);
            this.report({ paths: new Set(), error: message, pending: false });
        }
    }
}

export class BasesQueries extends Component {
    private readonly queries = new Map<
        string,
        { source: string; query: ActiveQuery }
    >();
    private readonly states = new Map<string, QueryState>();
    private readonly listeners = new Set<() => void>();
    private host: HTMLElement | null = null;

    constructor(
        private readonly app: App,
        private readonly available: boolean,
    ) {
        super();
    }

    onload(): void {
        this.host = document.body.createDiv({
            cls: 'note-hierarchy-bases-host',
            attr: { 'aria-hidden': 'true', inert: '' },
        });
        this.register(() => {
            this.host?.remove();
            this.listeners.clear();
        });
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    get(id: string): QueryState | undefined {
        return this.states.get(id);
    }

    refresh(): void {
        if (!this.available || !this.host) return;
        const definitions = Array.from(this.queries, ([id, current]) => ({
            id,
            base: current.source,
        }));
        for (const { query } of this.queries.values()) this.removeChild(query);
        this.queries.clear();
        this.sync(definitions);
    }

    sync(definitions: QueryDefinition[]): void {
        const wanted = new Map(
            definitions.map((definition) => [definition.id, definition.base]),
        );
        for (const [id, current] of this.queries) {
            if (wanted.get(id) === current.source) continue;
            this.removeChild(current.query);
            this.queries.delete(id);
            this.states.delete(id);
        }
        for (const id of this.states.keys()) {
            if (!wanted.has(id)) this.states.delete(id);
        }
        for (const [id, source] of wanted) {
            if (this.queries.has(id)) continue;
            if (!this.available || !this.host) {
                this.states.set(id, {
                    paths: new Set(),
                    error: 'Enable the Bases core plugin and reload Hierarchical Notes.',
                    pending: false,
                });
                continue;
            }
            this.states.set(id, {
                paths: new Set(),
                error: null,
                pending: true,
            });
            const query = new ActiveQuery(
                this.app,
                this.host,
                source,
                (state) => {
                    if (
                        state.error &&
                        this.states.get(id)?.error !== state.error
                    )
                        new Notice(`Bases query ${id}: ${state.error}`);
                    this.states.set(id, state);
                    for (const listener of this.listeners) listener();
                },
            );
            this.queries.set(id, { source, query });
            this.addChild(query);
        }
        for (const listener of this.listeners) listener();
    }
}

export function registerNotesBasesView(plugin: {
    registerBasesView: (
        id: string,
        registration: {
            name: string;
            icon: string;
            factory: (controller: QueryController) => NotesBasesView;
        },
    ) => boolean;
}): boolean {
    const available = plugin.registerBasesView(VIEW_TYPE, {
        name: 'Hierarchical notes query',
        icon: 'list-tree',
        factory: (controller) => new NotesBasesView(controller),
    });
    if (!available)
        new Notice(
            'Enable the bases core plugin to use hierarchical notes filters.',
        );
    return available;
}
