export function describeNotes(paths: string[]): string {
    const unique = [...new Set(paths)];
    if (unique.length !== 1) return `${unique.length} notes`;
    const path = unique[0]!;
    return path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '');
}

export function noteActionNotice(action: string, paths: string[]): string {
    const sortedPaths = [...paths].sort((a, b) => a.localeCompare(b));
    const visiblePaths = sortedPaths.slice(0, 3);
    const remaining = sortedPaths.length - visiblePaths.length;
    const list = visiblePaths.join(', ');
    const suffix = remaining > 0 ? `, and ${remaining} more` : '';
    return `${action}: ${list}${suffix}`;
}
