import { getAllTags, type App, type TFile } from 'obsidian';
import { groupSearchValue } from './search';

export type SearchContext = {
    /** Range of the input that a chosen suggestion replaces. */
    start: number;
    end: number;
    query: string;
    excluded: boolean;
} & (
    | { type: 'path' | 'file' | 'tag' | 'group' | 'section' }
    | { type: 'property-name' }
    | { type: 'property-value'; name: string }
);

const SCOPED_VALUE =
    /(^|\s)(-?)(path|file|tag|group|section):("(?:\\.|[^"\\])*|[^\s"]*)$/i;
const PROPERTY = /(^|\s)(-?)\[([^[\]:]*)(?::([^[\]]*))?$/;

export function getSearchContext(
    value: string,
    cursor: number,
): SearchContext | null {
    const before = value.slice(0, cursor);
    const after = value.slice(cursor);

    const property = PROPERTY.exec(before);
    if (property) {
        const [, space = '', minus, name = '', propertyValue] = property;
        const rest = /^[^[\]]*\]/.exec(after) ?? /^\S*/.exec(after);
        const range = {
            start: property.index + space.length,
            end: cursor + (rest?.[0].length ?? 0),
            excluded: minus === '-',
        };
        if (propertyValue === undefined)
            return { ...range, type: 'property-name', query: name };
        return {
            ...range,
            type: 'property-value',
            name,
            query: propertyValue,
        };
    }

    const scoped = SCOPED_VALUE.exec(before);
    if (!scoped) return null;
    const [, space = '', minus, type = '', typed = ''] = scoped;
    const quoted = typed.startsWith('"');
    const rest = (quoted ? /^(?:\\.|[^"\\])*"(?=\s|$)/ : /^\S*/).exec(after);
    return {
        type: type.toLocaleLowerCase() as
            'path' | 'file' | 'tag' | 'group' | 'section',
        start: scoped.index + space.length,
        end: cursor + (rest?.[0].length ?? 0),
        excluded: minus === '-',
        query: quoted
            ? typed
                  .slice(1)
                  .replace(
                      type.toLocaleLowerCase() === 'group'
                          ? /\\(["\\])/g
                          : /\\"/g,
                      '$1',
                  )
            : typed,
    };
}

function propertyValues(value: unknown): string[] {
    if (Array.isArray(value)) return value.flatMap(propertyValues);
    if (
        typeof value !== 'string' &&
        typeof value !== 'number' &&
        typeof value !== 'boolean'
    )
        return [];
    // The query syntax cannot hold brackets, so links are reduced to targets.
    const text = String(value).replace(
        /^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/,
        '$1',
    );
    return /[[\]\r\n]/.test(text) ? [] : [text];
}

function fileValues(app: App, file: TFile, context: SearchContext): string[] {
    if (context.type === 'file') return [file.basename];
    if (context.type === 'path') {
        const folders = file.path.split('/').slice(0, -1);
        return folders.map(
            (_, index) => `${folders.slice(0, index + 1).join('/')}/`,
        );
    }

    const cache = app.metadataCache.getFileCache(file);
    if (!cache) return [];
    if (context.type === 'tag')
        return (getAllTags(cache) ?? []).flatMap((tag) => {
            const parts = tag.replace(/^#+/, '').split('/');
            return parts.map(
                (_, index) => `#${parts.slice(0, index + 1).join('/')}`,
            );
        });
    if (context.type === 'section')
        return (cache.headings ?? []).map(({ heading }) => heading);

    const entries: [string, unknown][] = Object.entries(
        cache.frontmatter ?? {},
    );
    if (context.type === 'property-name')
        return entries.map(([name]) => name).filter((n) => !/[[\]:]/.test(n));
    if (context.type !== 'property-value') return [];
    const wanted = context.name.toLocaleLowerCase();
    return entries
        .filter(([name]) => name.toLocaleLowerCase() === wanted)
        .flatMap(([, value]) => propertyValues(value));
}

export function findSearchValues(
    app: App,
    files: TFile[],
    context: SearchContext,
    groups: { id: string; label: string }[] = [],
): string[] {
    let query = context.query.toLocaleLowerCase();
    if (context.type === 'tag') query = query.replace(/^#+/, '');

    const values = new Map<string, string>();
    const addValue = (value: string) => {
        const key = value.toLocaleLowerCase();
        if (value && key.includes(query) && !values.has(key))
            values.set(key, value);
    };
    if (context.type === 'group') {
        for (const group of groups) addValue(groupSearchValue(group, groups));
    } else {
        for (const file of files)
            for (const value of fileValues(app, file, context)) addValue(value);
    }

    const startsWithQuery = (value: string) =>
        value.toLocaleLowerCase().replace(/^#/, '').startsWith(query);
    return [...values.values()].sort(
        (a, b) =>
            Number(startsWithQuery(b)) - Number(startsWithQuery(a)) ||
            a.localeCompare(b),
    );
}

export function applySearchValue(
    input: string,
    context: SearchContext,
    value: string,
): { value: string; cursor: number } {
    const prefix = context.excluded ? '-' : '';
    const after = input.slice(context.end);
    let token: string;
    if (context.type === 'property-name') token = `${prefix}[${value}:]`;
    else if (context.type === 'property-value')
        token = `${prefix}[${context.name}:${value}]`;
    else {
        const escaped =
            context.type === 'group' ? value.replace(/\\/g, '\\\\') : value;
        const quoted =
            /[\s"]/.test(value) ||
            (context.type === 'group' && value.includes('\\'))
                ? `"${escaped.replace(/"/g, '\\"')}"`
                : value;
        token = `${prefix}${context.type}:${quoted}`;
    }

    const head = input.slice(0, context.start) + token;
    // Leave the cursor inside the brackets so a value can be chosen next.
    if (context.type === 'property-name')
        return { value: head + after, cursor: head.length - 1 };
    const space = /^\s/.test(after) ? '' : ' ';
    return { value: head + space + after, cursor: head.length + 1 };
}
