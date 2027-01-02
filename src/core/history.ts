// Deleted notes are kept in memory for restoring, so the history is bounded.
const MAX_ENTRIES = 100;

// Values are highlighted in the history; `old` marks the one that was replaced.
export type Description = (
    string | { value: string; old?: boolean; icon?: boolean }
)[];

export interface Change {
    // The affected note first, then any other files or folders needed to revert.
    // All of them follow later renames.
    paths: string[];
    describe(paths: string[]): Description;
    revert(paths: string[]): Promise<void>;
}

export interface HistoryChange extends Change {
    reverted: boolean;
}

export interface HistoryEntry {
    title: string;
    time: number;
    // Newest first, which is the order they can safely be reverted in.
    changes: HistoryChange[];
}

export class ActionHistory {
    entries: HistoryEntry[] = [];
    private readonly listeners = new Set<() => void>();
    private queue: Promise<unknown> = Promise.resolve();

    add(title: string, changes: Change[]): void {
        this.entries.unshift({
            title,
            time: Date.now(),
            changes: [...changes]
                .reverse()
                .map((change) => ({ ...change, reverted: false })),
        });
        this.entries.length = Math.min(this.entries.length, MAX_ENTRIES);
        this.emit();
    }

    rename(oldPath: string, newPath: string): void {
        for (const entry of this.entries)
            for (const change of entry.changes)
                change.paths = change.paths.map((path) =>
                    path === oldPath || path.startsWith(`${oldPath}/`)
                        ? `${newPath}${path.slice(oldPath.length)}`
                        : path,
                );
        this.emit();
    }

    /** Reverts the changes one at a time and returns a message for each failure. */
    revert(changes: HistoryChange[]): Promise<string[]> {
        const result = this.queue.then(async () => {
            const errors: string[] = [];
            for (const change of changes) {
                if (change.reverted) continue;
                try {
                    await change.revert([...change.paths]);
                    change.reverted = true;
                } catch (error) {
                    console.error(
                        'Reverting a change failed',
                        change.paths,
                        error,
                    );
                    const reason =
                        error instanceof Error ? error.message : String(error);
                    errors.push(`${change.paths[0]}: ${reason}`);
                }
            }
            this.emit();
            return errors;
        });
        this.queue = result;
        return result;
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    clear(): void {
        this.entries = [];
        this.emit();
    }

    private emit(): void {
        for (const listener of this.listeners) listener();
    }
}

export const actionHistory = new ActionHistory();
