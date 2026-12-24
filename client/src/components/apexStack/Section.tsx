import type { ReactNode } from 'react';

interface Props {
    title: string;
    count: number;
    /** A count above zero is a problem. */
    bad?: boolean;
    open: boolean;
    onToggle: () => void;
    /** Up to the cursor line or the whole log; left out for a section without that choice. */
    wholeLog?: boolean;
    onScope?: (wholeLog: boolean) => void;
    children: ReactNode;
}

const SCOPES = [
    { label: 'To line', title: 'Up to the cursor line', wholeLog: false },
    { label: 'All', title: 'Whole log', wholeLog: true },
];

/** A collapsible list. Its rows only exist while it is open. */
export default function Section({ title, count, bad, open, onToggle, wholeLog, onScope, children }: Props) {
    return (
        <section className="stack-section">
            <div className="stack-head">
                <button className="stack-title" aria-expanded={open} onClick={onToggle}>
                    <span aria-hidden>{open ? '▾' : '▸'}</span>
                    {title}
                    <span className={`stack-count${bad && count ? ' bad' : ''}`}>{count}</span>
                </button>
                {onScope && (
                    <span className="stack-scope" role="group" aria-label={`${title} to list`}>
                        {SCOPES.map((scope) => (
                            <button
                                key={scope.label}
                                title={scope.title}
                                aria-pressed={wholeLog === scope.wholeLog}
                                onClick={() => onScope(scope.wholeLog)}
                            >
                                {scope.label}
                            </button>
                        ))}
                    </span>
                )}
            </div>
            {open && children}
        </section>
    );
}
