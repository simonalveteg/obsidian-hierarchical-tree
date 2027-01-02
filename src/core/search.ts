import { getAllTags, type App, type TFile } from 'obsidian';

type SearchClause = (
    | { type: 'text'; value: string }
    | {
          type: 'path' | 'file' | 'tag' | 'group';
          value: string;
      }
    | { type: 'line' | 'section'; values: string[] }
    | { type: 'property'; name: string; value?: string }
) & { excluded: boolean };

export interface ParsedSearchQuery {
    clauses: SearchClause[];
}

const SEARCH_TOKEN =
    /-?(?:\[[^\]]+\]|(?:path|file|tag|group|line|section):(?:"(?:\\.|[^"])*"|[^\s]+)|"(?:\\.|[^"])*")|\S+/gi;

function unquote(value: string, escapeBackslashes = false): string {
    const unquoted = value.replace(/^"(.*)"$/, '$1');
    return escapeBackslashes
        ? unquoted.replace(/\\(["\\])/g, '$1')
        : unquoted.replace(/\\"/g, '"');
}

export function parseSearchQuery(query: string): ParsedSearchQuery | null {
    const tokens = query.match(SEARCH_TOKEN) ?? [];
    const clauses: SearchClause[] = [];
    let hasScope = false;
    let activeRegion: Extract<
        SearchClause,
        { type: 'line' | 'section' }
    > | null = null;

    for (const rawToken of tokens) {
        const excluded = rawToken.startsWith('-') && rawToken.length > 1;
        const token = excluded ? rawToken.slice(1) : rawToken;
        if (excluded) {
            hasScope = true;
            activeRegion = null;
        }
        const property = /^\[([^\]:]+)(?::([^\]]*))?\]$/.exec(token);
        if (property) {
            hasScope = true;
            activeRegion = null;
            clauses.push({
                type: 'property',
                name: property[1]!.toLocaleLowerCase(),
                excluded,
                ...(property[2] === undefined
                    ? {}
                    : { value: property[2].toLocaleLowerCase() }),
            });
            continue;
        }

        const scoped = /^(path|file|tag|group|line|section):(.*)$/i.exec(token);
        if (scoped?.[2]) {
            hasScope = true;
            const type = scoped[1]!.toLocaleLowerCase();
            const value = unquote(
                scoped[2],
                type === 'group',
            ).toLocaleLowerCase();
            if (type === 'line' || type === 'section') {
                activeRegion = { type, values: [value], excluded };
                clauses.push(activeRegion);
            } else {
                activeRegion = null;
                clauses.push({
                    type: type as 'path' | 'file' | 'tag' | 'group',
                    value,
                    excluded,
                });
            }
            continue;
        }

        const value = unquote(token).toLocaleLowerCase();
        if (activeRegion) {
            activeRegion.values.push(value);
            continue;
        }
        clauses.push({
            type: 'text',
            value,
            excluded,
        });
    }

    return hasScope ? { clauses } : null;
}

export function matchesSearchGroup(
    query: ParsedSearchQuery,
    group: { id: string; label: string },
    groupIds: ReadonlySet<string>,
): boolean {
    return query.clauses.every((clause) => {
        if (clause.type !== 'group') return true;
        const matches = groupIds.has(clause.value)
            ? group.id.toLocaleLowerCase() === clause.value
            : group.label.toLocaleLowerCase() === clause.value;
        return clause.excluded ? !matches : matches;
    });
}

export function groupSearchValue(
    group: { id: string; label: string },
    groups: readonly { id: string; label: string }[],
): string {
    const label = group.label.toLocaleLowerCase();
    const ambiguous = groups.some(
        (candidate) =>
            candidate.id !== group.id &&
            (candidate.label.toLocaleLowerCase() === label ||
                candidate.id.toLocaleLowerCase() === label),
    );
    return ambiguous ? group.id : group.label;
}

export function searchQueryNeedsContent(query: ParsedSearchQuery): boolean {
    return query.clauses.some(
        ({ type }) => type === 'text' || type === 'line' || type === 'section',
    );
}

export function matchesSearchQuery(
    app: App,
    file: TFile,
    content: string,
    query: ParsedSearchQuery,
): boolean {
    const lowerContent = content.toLocaleLowerCase();
    const basename = (
        file.extension === 'md' ? file.basename : file.name
    ).toLocaleLowerCase();
    const cache = app.metadataCache.getFileCache(file);

    const matchesClause = (clause: SearchClause): boolean => {
        switch (clause.type) {
            case 'text':
                return (
                    basename.includes(clause.value) ||
                    lowerContent.includes(clause.value)
                );
            case 'path':
                return file.path.toLocaleLowerCase().includes(clause.value);
            case 'file':
                return file.name.toLocaleLowerCase().includes(clause.value);
            case 'group':
                return true;
            case 'tag': {
                const tag = clause.value.replace(/^#+/, '').toLocaleLowerCase();
                return (cache ? (getAllTags(cache) ?? []) : []).some(
                    (value) => {
                        const normalized = value
                            .replace(/^#+/, '')
                            .toLocaleLowerCase();
                        return (
                            normalized === tag ||
                            normalized.startsWith(`${tag}/`)
                        );
                    },
                );
            }
            case 'line':
                return content
                    .split(/\r?\n/)
                    .some((line) =>
                        clause.values.every((value) =>
                            line.toLocaleLowerCase().includes(value),
                        ),
                    );
            case 'section': {
                const headings = cache?.headings ?? [];
                const lines = content.split(/\r?\n/);
                return headings.some((heading, index) => {
                    const start = heading.position.start.line;
                    const nextHeading = headings
                        .slice(index + 1)
                        .find((next) => next.level <= heading.level);
                    const end =
                        nextHeading?.position.start.line ?? lines.length;
                    const section = lines
                        .slice(start, end)
                        .join('\n')
                        .toLocaleLowerCase();
                    return clause.values.every((value) =>
                        section.includes(value),
                    );
                });
            }
            case 'property': {
                const frontmatter = cache?.frontmatter;
                if (!frontmatter) return false;
                const key = Object.keys(frontmatter).find(
                    (name) => name.toLocaleLowerCase() === clause.name,
                );
                if (key === undefined) return false;
                return (
                    clause.value === undefined ||
                    String(frontmatter[key])
                        .toLocaleLowerCase()
                        .includes(clause.value)
                );
            }
        }
    };
    return query.clauses.every(
        (clause) =>
            clause.type === 'group' ||
            (clause.excluded ? !matchesClause(clause) : matchesClause(clause)),
    );
}
