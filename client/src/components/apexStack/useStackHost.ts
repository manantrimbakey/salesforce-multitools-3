import { useEffect, useState } from 'react';
import { useHostMessage } from '../../hooks/useHostMessage';
import { vscode } from '../../vscodeApi';
import type { DebugList, Row, View } from './types';

interface Debugs {
    list: DebugList;
    pages: ReadonlyMap<number, Row[]>;
}

/** Pages kept; ones scrolled far away are asked for again. */
const PAGES_KEPT = 20;
const NOTHING: Debugs = { list: { version: 0, total: 0, atEnd: false }, pages: new Map() };

/** What the host shows: the view of the cursor line, and the debug list with the pages received for it. */
export function useStackHost(): { view: View; debugs: Debugs } {
    const [view, setView] = useState<View>({ note: 'Put the cursor on a line of an Apex log.' });
    const [debugs, setDebugs] = useState<Debugs>(NOTHING);

    useHostMessage('apexStackShow', (message) => setView(message.view));
    useHostMessage('apexStackDebugs', (message) => setDebugs({ list: message.list, pages: new Map() }));
    useHostMessage('apexStackRows', ({ version, from, items }) =>
        setDebugs((previous) => {
            if (version !== previous.list.version) {
                return previous;
            }
            const pages = new Map(previous.pages.size >= PAGES_KEPT ? [] : previous.pages);
            return { list: previous.list, pages: pages.set(from, items) };
        }),
    );

    // Declared after the listeners above: the host answers with the current view
    useEffect(() => {
        vscode.postMessage({ command: 'apexStackReady' });
    }, []);

    return { view, debugs };
}
