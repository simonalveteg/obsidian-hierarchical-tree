export function observeStickyHeaders(viewport: HTMLElement): () => void {
    let frame: number | null = null;
    const update = () => {
        frame = null;
        const rows: HTMLElement[] = [];
        let lowest: HTMLElement | null = null;
        let lowestBottom = -Infinity;
        for (const item of Array.from(
            viewport.querySelectorAll<HTMLElement>('.note-tree-item'),
        )) {
            const row = item.querySelector<HTMLElement>('.note-tree-row');
            if (!row) continue;
            rows.push(row);
            const rect = row.getBoundingClientRect();
            if (
                rect.top > item.getBoundingClientRect().top + 0.5 &&
                rect.bottom >= lowestBottom
            ) {
                lowest = row;
                lowestBottom = rect.bottom;
            }
        }
        for (const row of rows)
            row.classList.toggle('is-sticky', row === lowest);
    };
    const scheduleUpdate = () => {
        if (frame === null) frame = window.requestAnimationFrame(update);
    };
    viewport.addEventListener('scroll', scheduleUpdate, { passive: true });
    const observer = new MutationObserver(scheduleUpdate);
    observer.observe(viewport, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style'],
    });
    const resizeObserver =
        typeof ResizeObserver === 'undefined'
            ? null
            : new ResizeObserver(scheduleUpdate);
    resizeObserver?.observe(viewport);
    scheduleUpdate();
    return () => {
        viewport.removeEventListener('scroll', scheduleUpdate);
        observer.disconnect();
        resizeObserver?.disconnect();
        if (frame !== null) window.cancelAnimationFrame(frame);
    };
}
