import type { TFile } from 'obsidian';
import type { IconRule } from '../settings';
import type { BasesQueries } from './basesQueries';

export function resolveRuleIcon(
    file: TFile,
    rules: IconRule[],
    queries: BasesQueries,
): string | null {
    for (const rule of rules) {
        if (
            rule.enabled &&
            rule.icon &&
            queries.get(`icon:${rule.id}`)?.paths.has(file.path)
        )
            return rule.icon;
    }
    return null;
}
