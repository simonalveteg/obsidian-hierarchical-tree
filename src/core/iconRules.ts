import type { App, TFile } from 'obsidian';
import type { IconRule } from '../settings';
import { matchesGroupFilter } from './groupFilters';

export function resolveRuleIcon(file: TFile, app: App, rules: IconRule[]): string | null {
    for (const rule of rules) {
        if (rule.enabled && rule.icon && matchesGroupFilter(file, app, rule.filter))
            return rule.icon;
    }
    return null;
}
