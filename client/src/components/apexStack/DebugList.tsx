import { useEffect, useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { vscode } from '../../vscodeApi';
import LogRow from './LogRow';
import type { DebugList as List, Row } from './types';

const ROW_HEIGHT = 24;
/** As many rows as the host sends at once. */
const PAGE = 200;

interface Props {
    list: List;
    /** Pages received so far, by their first position. */
    pages: ReadonlyMap<number, Row[]>;
    cursorLine: number;
}

/**
 * Every debug statement of the log. It can be every line of a large log, so only the rows on screen exist, and their
 * content is asked for a page at a time.
 */
export default function DebugList({ list, pages, cursorLine }: Props) {
    const box = useRef<HTMLDivElement>(null);
    const virtualizer = useVirtualizer({
        count: list.total,
        getScrollElement: () => box.current,
        estimateSize: () => ROW_HEIGHT,
        overscan: 10,
    });
    const items = virtualizer.getVirtualItems();

    // A new list starts at one of its ends, once it has a height: it has none while the log is still being read
    const height = virtualizer.scrollRect?.height ?? 0;
    const placed = useRef<number>(undefined);
    useEffect(() => {
        if (height && list.total && placed.current !== list.version) {
            placed.current = list.version;
            virtualizer.scrollToIndex(list.atEnd ? list.total - 1 : 0);
        }
    }, [height, list, virtualizer]);

    const asked = useRef({ version: 0, pages: new Set<number>() });
    useEffect(() => {
        if (asked.current.version !== list.version) {
            asked.current = { version: list.version, pages: new Set() };
        }
        for (const { index } of items) {
            const from = index - (index % PAGE);
            if (pages.has(from)) {
                // Arrived: if it is dropped later, it is asked for again
                asked.current.pages.delete(from);
            } else if (!asked.current.pages.has(from)) {
                asked.current.pages.add(from);
                vscode.postMessage({ command: 'apexStackRows', from, version: list.version });
            }
        }
    }, [items, list.version, pages]);

    return (
        <div ref={box} className="stack-debugs">
            <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
                {items.map(({ index, start }) => {
                    const row = pages.get(index - (index % PAGE))?.[index % PAGE];
                    return (
                        row && (
                            <LogRow
                                key={index}
                                row={row}
                                number={index + 1}
                                later={row.line > cursorLine}
                                style={{ position: 'absolute', left: 0, right: 0, top: start }}
                            />
                        )
                    );
                })}
            </div>
        </div>
    );
}
