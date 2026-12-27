import { createElement } from 'react';
import type { TFile } from 'obsidian';
import ActionSummary from './ActionSummary';

export default function ExportSummary({ files }: { files: TFile[] }) {
    const count = files.length;
    return createElement(ActionSummary, {
        summary: `Exporting ${count} ${count === 1 ? 'note' : 'notes'}`,
        files,
        targetLabel: 'Format:',
        targetValue: 'ZIP archive',
        filesLabel: 'Notes being exported',
    });
}
