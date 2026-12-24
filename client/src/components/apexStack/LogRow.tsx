import { memo } from 'react';
import type { CSSProperties } from 'react';
import { vscode } from '../../vscodeApi';
import { rowKind } from './rowKind';
import type { Row } from './types';

interface Props {
    row: Row;
    /** Indent guides, for a row of the call path. */
    depth?: number;
    /** Position in a list, 1 based. */
    number?: number;
    extra?: string;
    current?: boolean;
    /** Runs after the cursor line. */
    later?: boolean;
    style?: CSSProperties;
}

/** One log line: click to jump to it, `{ }` to open its Apex source. Log text is only ever rendered as text. */
function LogRow({ row, depth = 0, number, extra, current, later, style }: Props) {
    const [tag, color] = rowKind(row.event);
    const name = row.label || (row.event === 'EXECUTION_STARTED' ? 'Execution' : row.event);
    const apex = row.apexLine ? `, Apex line ${row.apexLine}` : '';
    return (
        <div
            className={`stack-row${current ? ' current' : ''}${later ? ' later' : ''}`}
            style={style}
            data-current={current || undefined}
        >
            <button
                title={`${row.event} ${row.label}${apex} (log line ${row.line + 1})`}
                onClick={() => vscode.postMessage({ command: 'apexStackOpen', line: row.line })}
            >
                {Array.from({ length: depth }, (_, at) => (
                    <span key={at} className="stack-guide" />
                ))}
                {number !== undefined && <span className="stack-number">{number}</span>}
                <span className="stack-tag" style={{ color }}>
                    {tag}
                </span>
                <span className="stack-name">{name}</span>
                {extra && <span className="stack-where">{extra}</span>}
                <span className="stack-where">{row.apexLine ? `line ${row.apexLine}` : ''}</span>
            </button>
            {row.source && (
                <button
                    className="stack-code"
                    title="Open the Apex source"
                    aria-label="Open the Apex source"
                    onClick={() => vscode.postMessage({ command: 'apexStackSource', line: row.line })}
                >
                    {'{ }'}
                </button>
            )}
        </div>
    );
}

export default memo(LogRow);
