import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { vscode } from '../../vscodeApi';
import DebugList from './DebugList';
import Divider from './Divider';
import LogRow from './LogRow';
import Section from './Section';
import StackStyles from './styles';
import { useStackHost } from './useStackHost';
import type { Scopes, Section as SectionId, Statements } from './types';

/** Kept while the panel is closed or hidden. */
interface Saved {
    height?: number;
    scopes?: Partial<Scopes>;
}

/** What the host starts with. */
const DEFAULT_SCOPES: Scopes = { errors: true, repeated: false, soql: false, dml: false, debugs: true };

export default function ApexStack() {
    const { view, debugs } = useStackHost();
    const [saved, setSaved] = useState<Saved>(() => (vscode.getState() as Saved | undefined) ?? {});
    const [open, setOpen] = useState<Partial<Record<SectionId | 'limits', boolean>>>({});
    const [search, setSearch] = useState('');
    const pane = useRef<HTMLElement>(null);
    const scopes = { ...DEFAULT_SCOPES, ...saved.scopes };
    const { data, file, at, note } = view;
    const cursorLine = (at ?? 1) - 1;

    const remember = (change: Saved) =>
        setSaved((previous) => {
            const next = { ...previous, ...change };
            vscode.setState(next);
            return next;
        });

    // Choices from last time: the host starts with the defaults
    useEffect(() => {
        const kept = (vscode.getState() as Saved | undefined)?.scopes ?? {};
        for (const [section, wholeLog] of Object.entries(kept)) {
            vscode.postMessage({ command: 'apexStackScope', section, wholeLog });
        }
    }, []);

    // The line the cursor is on stays in sight
    useEffect(() => {
        pane.current?.querySelector('[data-current]')?.scrollIntoView({ block: 'nearest' });
    }, [data]);

    const section = (id: SectionId | 'limits') => ({
        open: !!open[id],
        onToggle: () => setOpen((previous) => ({ ...previous, [id]: !previous[id] })),
    });
    const scoped = (id: SectionId) => ({
        ...section(id),
        wholeLog: scopes[id],
        onScope: (wholeLog: boolean) => {
            remember({ scopes: { ...saved.scopes, [id]: wholeLog } });
            vscode.postMessage({ command: 'apexStackScope', section: id, wholeLog });
        },
    });

    /** A list that may hold only some of its rows. In a whole log list, what runs after the cursor is dimmed. */
    const statements = (list: Statements, extra?: (rows?: number) => string) => (
        <>
            {list.total > list.items.length && (
                <div className="stack-limit stack-where">
                    {list.items.length} of {list.total} listed
                </div>
            )}
            {list.items.map((row, index) => (
                <LogRow
                    key={row.line}
                    row={row}
                    number={list.skipped + index + 1}
                    extra={extra?.(row.rows)}
                    later={row.line > cursorLine}
                />
            ))}
        </>
    );

    /** Up and down move between the rows. */
    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (!step) return;
        const buttons = [...event.currentTarget.querySelectorAll('button')];
        const next = buttons[buttons.indexOf(document.activeElement as HTMLButtonElement) + step];
        if (next) {
            next.focus();
            event.preventDefault();
        }
    };

    return (
        <div className="stack-root" onKeyDown={onKeyDown}>
            <StackStyles />
            <header>
                <span className="stack-file">{file || 'Apex Stack Trace'}</span>
                <span className="stack-where">{at ? `log line ${at}` : ''}</span>
            </header>
            {note && <div className="stack-note">{note}</div>}
            {/* Hidden rather than removed while a log is being read, so open sections stay open */}
            <div className="stack-content" style={{ display: data ? undefined : 'none' }}>
                <section ref={pane} className="stack-path" style={{ height: saved.height }}>
                    <div className="stack-title">Call stack</div>
                    {data?.frames.map((frame, depth) => (
                        <LogRow key={frame.line} row={frame} depth={depth} current={depth === data.frames.length - 1} />
                    ))}
                </section>
                <Divider pane={pane} onResize={(height) => remember({ height })} />
                {data && (
                    <div className="stack-lower">
                        <Section title="Errors" count={data.errors.total} bad {...scoped('errors')}>
                            {statements(data.errors)}
                        </Section>
                        <Section title="Repeated queries" count={data.repeated.length} bad {...scoped('repeated')}>
                            {data.repeated.map((repeat) => (
                                <button
                                    key={repeat.query}
                                    className="stack-repeat"
                                    title={`${repeat.query} (ran ${repeat.times} times, click for the latest)`}
                                    onClick={() => vscode.postMessage({ command: 'apexStackOpen', line: repeat.line })}
                                >
                                    <span className="stack-tag" style={{ color: 'var(--vscode-errorForeground)' }}>
                                        ×{repeat.times}
                                    </span>
                                    <span className="stack-name">{repeat.query}</span>
                                    <span className="stack-where">{repeat.rows} rows</span>
                                </button>
                            ))}
                        </Section>
                        <Section title="SOQL queries" count={data.soql.total} {...scoped('soql')}>
                            {statements(data.soql, (rows) => (rows === undefined ? '' : `${rows} rows`))}
                        </Section>
                        <Section title="DML statements" count={data.dml.total} {...scoped('dml')}>
                            {statements(data.dml)}
                        </Section>
                        <Section title="Debug statements" count={debugs.list.total} {...scoped('debugs')}>
                            <input
                                className="stack-search"
                                type="search"
                                placeholder="Search debug messages"
                                aria-label="Search debug messages"
                                value={search}
                                onChange={(event) => {
                                    setSearch(event.target.value);
                                    vscode.postMessage({ command: 'apexStackSearch', text: event.target.value });
                                }}
                            />
                            <DebugList list={debugs.list} pages={debugs.pages} cursorLine={cursorLine} />
                        </Section>
                        {data.limits.length > 0 && (
                            <Section title="Governor limits" count={data.limits.length} {...section('limits')}>
                                {data.limits.map((limit) => (
                                    <div key={`${limit.namespace} ${limit.name}`} className="stack-limit">
                                        <span className="stack-name">
                                            {limit.namespace === '(default)' ? '' : `${limit.namespace}: `}
                                            {limit.name}
                                        </span>
                                        <span className="stack-where">
                                            {limit.atLine === undefined ? '' : `${limit.atLine} here, `}
                                            {limit.used} of {limit.allowed}
                                        </span>
                                        <meter
                                            max={limit.allowed}
                                            value={limit.used}
                                            low={limit.allowed * 0.5}
                                            high={limit.allowed * 0.8}
                                            optimum={0}
                                        />
                                    </div>
                                ))}
                            </Section>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
