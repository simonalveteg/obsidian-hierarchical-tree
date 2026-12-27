import { useEffect, useRef } from 'react';
import { setIcon, type TFile } from 'obsidian';

export interface ActionSummaryProps {
    summary: string;
    files: TFile[];
    targetLabel: string;
    targetValue: string;
    targetIcon?: string;
    className?: string;
    detailsClassName?: string;
    targetClassName?: string;
    targetValueClassName?: string;
    filesLabel?: string;
}

function IconGlyph({ name }: { name: string }) {
    const ref = useRef<HTMLSpanElement>(null);

    useEffect(() => {
        const element = ref.current;
        if (!element) return;
        element.replaceChildren();
        setIcon(element, name);
    }, [name]);

    return (
        <span
            ref={ref}
            className="note-tree-action-summary-icon"
            aria-hidden="true"
        />
    );
}

export default function ActionSummary({
    summary,
    files,
    targetLabel,
    targetValue,
    targetIcon,
    className = '',
    detailsClassName = '',
    targetClassName = '',
    targetValueClassName = '',
    filesLabel = 'Files affected by this action',
}: ActionSummaryProps) {
    return (
        <div
            className={`note-tree-folder-move-summary note-tree-action-summary ${className}`.trim()}
        >
            <div className="note-tree-action-summary-heading">{summary}</div>
            <div
                className={`note-tree-folder-move-summary-destination ${targetClassName}`.trim()}
            >
                <span>{targetLabel} </span>
                {targetIcon && <IconGlyph name={targetIcon} />}
                <span className={targetValueClassName || undefined}>
                    {targetValue}
                </span>
            </div>
            <details
                className={`note-tree-folder-move-summary-files ${detailsClassName}`.trim()}
            >
                <summary>
                    Show {files.length} {files.length === 1 ? 'file' : 'files'}
                </summary>
                <ul aria-label={filesLabel}>
                    {files.map((file) => (
                        <li key={file.path}>{file.path}</li>
                    ))}
                </ul>
            </details>
        </div>
    );
}
