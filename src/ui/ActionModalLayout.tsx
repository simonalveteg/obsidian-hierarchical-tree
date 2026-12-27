import { createElement, type RefCallback } from 'react';
import type { ActionSummaryProps } from './ActionSummary';
import ActionSummary from './ActionSummary';

export interface ActionModalLayoutProps {
    summary: ActionSummaryProps | null;
    contentClassName: string;
    footerClassName: string;
    onContentReady: RefCallback<HTMLDivElement>;
    onFooterReady: RefCallback<HTMLDivElement>;
}

export default function ActionModalLayout({
    summary,
    contentClassName,
    footerClassName,
    onContentReady,
    onFooterReady,
}: ActionModalLayoutProps) {
    return (
        <div className="note-tree-action-modal-layout">
            {summary && createElement(ActionSummary, summary)}
            <div
                ref={onContentReady}
                className={`note-tree-action-modal-content ${contentClassName}`.trim()}
            />
            <div
                ref={onFooterReady}
                className={`note-tree-action-modal-footer ${footerClassName}`.trim()}
            />
        </div>
    );
}
