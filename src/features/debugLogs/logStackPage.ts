/**
 * Page of the Apex stack trace panel. Plain DOM, no bundle. Colors come from the VS Code theme. Log text is untrusted:
 * it is only ever set with textContent.
 */
import { randomBytes } from 'crypto';
import { DEFAULT_SCOPES, SCOPED_SECTIONS, Section } from '../../services/apexLogView';

const STYLE = `
    body { display: flex; flex-direction: column; height: 100vh; margin: 0; padding: 0; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
    header { flex: none; display: flex; justify-content: space-between; gap: 8px; padding: 8px 12px;
        background: var(--vscode-editor-background); border-bottom: 1px solid var(--vscode-panel-border); }
    #file { font-weight: 600; }
    #at, .where, #file, .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    #at, .where { color: var(--vscode-descriptionForeground); flex: none; }
    #note { margin: 10px 12px; color: var(--vscode-descriptionForeground); }
    #note:empty { display: none; }
    h2, summary { margin: 0; padding: 10px 12px 4px; font-size: 11px; font-weight: 600; letter-spacing: 0.04em;
        text-transform: uppercase; color: var(--vscode-descriptionForeground); }
    summary { cursor: pointer; user-select: none; }
    details { border-top: 1px solid var(--vscode-panel-border); margin-top: 8px; padding-bottom: 2px; }
    .count { margin-left: 6px; padding: 0 7px; border-radius: 8px; background: var(--vscode-badge-background);
        color: var(--vscode-badge-foreground); }
    .row { display: flex; align-items: stretch; }
    .row > button:first-child { flex: 1; min-width: 0; }
    button.code { flex: none; width: auto; padding: 0 8px; color: var(--vscode-textLink-foreground); }
    input { box-sizing: border-box; width: calc(100% - 24px); margin: 2px 12px 4px; padding: 3px 6px; font: inherit;
        color: var(--vscode-input-foreground); background: var(--vscode-input-background);
        border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); }
    .bad .count { background: var(--vscode-errorForeground); color: var(--vscode-editor-background); }
    .limit { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; padding: 3px 12px; }
    meter { grid-column: 1 / -1; width: 100%; height: 6px; }
    button { display: flex; align-items: center; gap: 8px; width: 100%; height: 24px; border: 0; padding: 0 12px;
        background: none; color: var(--vscode-foreground); font: inherit; text-align: left; cursor: pointer; }
    button:hover { background: var(--vscode-list-hoverBackground); }
    button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
    .row.current { background: var(--vscode-list-inactiveSelectionBackground);
        box-shadow: inset 2px 0 var(--vscode-focusBorder); }
    .guide { flex: none; align-self: stretch; width: 6px; border-left: 1px solid var(--vscode-tree-indentGuidesStroke); }
    .number { flex: none; min-width: 3ch; text-align: right; color: var(--vscode-descriptionForeground); }
    .tag { flex: none; width: 6ch; font-size: 10px; font-weight: 600; text-transform: uppercase; color: var(--tag); }
    .name { flex: 1; font-family: var(--vscode-editor-font-family); }
    .unit { --tag: var(--vscode-charts-purple); }
    .method { --tag: var(--vscode-charts-blue); }
    .soql { --tag: var(--vscode-charts-green); }
    .dml { --tag: var(--vscode-charts-orange); }
    .debug { --tag: var(--vscode-charts-yellow); }
    .error { --tag: var(--vscode-errorForeground); }
    .variable { --tag: var(--vscode-charts-red); }
    .flow { --tag: var(--vscode-charts-foreground); }
    #content { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    #stack { flex: none; height: 40%; overflow: auto; }
    #stack h2 { position: sticky; top: 0; background: var(--vscode-editor-background); }
    #divider { flex: none; height: 5px; cursor: row-resize; touch-action: none;
        border-top: 1px solid var(--vscode-panel-border); }
    #divider:hover, #divider:focus-visible, #divider.dragging { outline: none;
        background: var(--vscode-sash-hoverBorder, var(--vscode-focusBorder)); }
    #lower { flex: 1; min-height: 0; overflow: auto; padding-bottom: 12px; }
    #lower > details:first-child { border-top: 0; margin-top: 0; }
    .scope { float: right; display: inline-flex; margin-top: -3px; }
    .scope button { width: auto; height: 18px; padding: 0 8px; font-size: 10px; text-transform: none;
        letter-spacing: 0; justify-content: center; border: 1px solid var(--vscode-panel-border); }
    .scope button[aria-pressed="true"] { background: var(--vscode-button-background);
        border-color: var(--vscode-button-background); color: var(--vscode-button-foreground); }
    .bad .count.none { background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
    .later { opacity: 0.55; }
    /* The debug list only holds the rows on screen: each is one row high, placed by its position */
    #debugs .rows { max-height: 45vh; overflow: auto; }
    .spacer { position: relative; overflow: hidden; }
    .spacer > .row { position: absolute; left: 0; right: 0; height: 24px; }
    [hidden] { display: none !important; }
`;

const SCRIPT = `
    const vscode = acquireVsCodeApi();
    const byId = (id) => document.getElementById(id);
    const element = (tag, className, text) => {
        const made = document.createElement(tag);
        made.className = className;
        made.textContent = text || '';
        return made;
    };
    /** Short kind shown before the name, and its color. */
    const kind = (event) => {
        if (/EXCEPTION|FATAL|ERROR|VALIDATION_FAIL/.test(event)) return ['error', 'error'];
        if (/^SO[QS]L/.test(event)) return [event.slice(0, 4), 'soql'];
        if (event.startsWith('DML')) return ['dml', 'dml'];
        if (event === 'USER_DEBUG') return ['debug', 'debug'];
        if (event === 'VARIABLE_ASSIGNMENT') return ['set', 'variable'];
        if (event === 'VARIABLE_SCOPE_BEGIN') return ['var', 'variable'];
        if (event === 'HEAP_ALLOCATE') return ['heap', 'flow'];
        if (event === 'STATEMENT_EXECUTE') return ['stmt', 'flow'];
        if (event === 'LIMIT_USAGE') return ['limit', 'flow'];
        if (event.startsWith('CODE_UNIT')) return ['unit', 'unit'];
        if (event.startsWith('EXECUTION')) return ['run', 'unit'];
        if (event.includes('CONSTRUCTOR')) return ['new', 'method'];
        if (event.includes('METHOD')) return ['method', 'method'];
        if (event.startsWith('FLOW') || event.startsWith('WF_')) return ['flow', 'flow'];
        return ['event', 'flow'];
    };
    const post = (type, line) => vscode.postMessage({ type, line });
    const rowFor = (frame, lead, extra) => {
        const row = element('div', 'row');
        const log = document.createElement('button');
        const [tag, color] = kind(frame.event);
        const name = frame.label || (frame.event === 'EXECUTION_STARTED' ? 'Execution' : frame.event);
        log.append(...lead, element('span', 'tag ' + color, tag), element('span', 'name', name));
        if (extra) log.append(element('span', 'where', extra));
        log.append(element('span', 'where', frame.apexLine ? 'line ' + frame.apexLine : ''));
        log.title = frame.event + ' ' + frame.label + (frame.apexLine ? ', Apex line ' + frame.apexLine : '')
            + ' (log line ' + (frame.line + 1) + ')';
        log.addEventListener('click', () => post('open', frame.line));
        row.append(log);
        if (frame.source) {
            const code = element('button', 'code', '{ }');
            code.title = 'Open the Apex source';
            code.setAttribute('aria-label', code.title);
            code.addEventListener('click', () => post('source', frame.line));
            row.append(code);
        }
        return row;
    };
    // The section elements stay, so an opened list (and the search box) stays as it is while the cursor moves
    const fill = (id, total, rows) => {
        const section = byId(id);
        const count = section.querySelector('.count');
        count.textContent = total;
        count.classList.toggle('none', !total);
        section.querySelector('.rows').replaceChildren(...rows);
    };
    // Kept while the panel is closed or hidden, like the height of the call stack
    const remember = (change) => vscode.setState(Object.assign({}, vscode.getState(), change));
    const statements = (id, list, extra, cursorLine) => {
        const rows = list.items.map((frame, at) => {
            const row = rowFor(frame, [element('span', 'number', list.skipped + at + 1)], extra && extra(frame));
            if (frame.line > cursorLine) row.classList.add('later');
            return row;
        });
        if (list.total > rows.length) {
            rows.unshift(element('div', 'limit where', rows.length + ' of ' + list.total + ' listed'));
        }
        fill(id, list.total, rows);
    };
    const repeatRow = (repeat) => {
        const row = element('button', '');
        row.append(element('span', 'tag error', '\u00d7' + repeat.times), element('span', 'name', repeat.query),
            element('span', 'where', repeat.rows + ' rows'));
        row.title = repeat.query + ' (ran ' + repeat.times + ' times, click for the latest)';
        row.addEventListener('click', () => post('open', repeat.line));
        return row;
    };
    const limitRow = (limit) => {
        const row = element('div', 'limit');
        const own = limit.namespace === '(default)' ? '' : limit.namespace + ': ';
        const atLine = limit.atLine === undefined ? '' : limit.atLine + ' here, ';
        const bar = document.createElement('meter');
        bar.max = limit.allowed;
        bar.value = limit.used;
        bar.low = limit.allowed * 0.5;
        bar.high = limit.allowed * 0.8;
        bar.optimum = 0;
        row.append(element('span', 'name', own + limit.name),
            element('span', 'where', atLine + limit.used + ' of ' + limit.allowed), bar);
        return row;
    };
    // The debug list can hold every line of a large log, so rows are only made for what is scrolled into view, and
    // their content is asked for one page at a time
    const ROW = 24;
    const PAGE = 200;
    const debugBox = byId('debugs').querySelector('.rows');
    const spacer = element('div', 'spacer');
    debugBox.append(spacer);
    let debugs = { version: 0, total: 0 };
    let cursorLine = 0;
    const pages = new Map();
    const made = new Map();
    const dim = (row) => row.classList.toggle('later', Number(row.dataset.line) > cursorLine);
    const draw = () => {
        if (!debugBox.clientHeight) return;
        const first = Math.max(0, Math.floor(debugBox.scrollTop / ROW) - 10);
        const last = Math.min(debugs.total, first + Math.ceil(debugBox.clientHeight / ROW) + 20);
        for (const [at, row] of made) {
            if (at < first || at >= last) {
                row.remove();
                made.delete(at);
            }
        }
        // Rows that stay are not moved, so the one with the focus keeps it
        let before = spacer.firstChild;
        for (let at = first; at < last; at++) {
            if (made.has(at)) {
                before = made.get(at).nextSibling;
                continue;
            }
            const from = at - (at % PAGE);
            const page = pages.get(from);
            if (!page) {
                if (page === undefined) {
                    pages.set(from, null);
                    vscode.postMessage({ type: 'rows', from, version: debugs.version });
                }
                continue;
            }
            const frame = page[at - from];
            if (!frame) continue;
            const row = rowFor(frame, [element('span', 'number', at + 1)]);
            row.style.top = at * ROW + 'px';
            row.dataset.line = frame.line;
            dim(row);
            spacer.insertBefore(row, before);
            made.set(at, row);
        }
    };
    const showDebugs = (message) => {
        debugs = message;
        pages.clear();
        made.clear();
        spacer.replaceChildren();
        spacer.style.height = message.total * ROW + 'px';
        const count = byId('debugs').querySelector('.count');
        count.textContent = message.total;
        count.classList.toggle('none', !message.total);
        debugBox.scrollTop = message.atEnd ? message.total * ROW : 0;
        draw();
    };
    debugBox.addEventListener('scroll', draw);
    byId('debugs').addEventListener('toggle', () => {
        if (debugs.atEnd) debugBox.scrollTop = debugs.total * ROW;
        draw();
    });
    window.addEventListener('message', ({ data: message }) => {
        if (message.type === 'debugs') {
            showDebugs(message);
            return;
        }
        if (message.type === 'rows') {
            if (message.version !== debugs.version) return;
            // Far away pages are dropped, and asked for again when scrolled back to
            if (pages.size > 20) pages.clear();
            pages.set(message.from, message.items);
            draw();
            return;
        }
        if (message.type !== 'show') return;
        const view = message.data;
        byId('file').textContent = message.file || '';
        byId('at').textContent = message.at ? 'log line ' + message.at : '';
        byId('note').textContent = message.note || '';
        byId('content').hidden = !view;
        if (!view) return;
        const frames = view.frames.map((frame, depth) =>
            rowFor(frame, Array.from({ length: depth }, () => element('span', 'guide'))));
        if (frames.length) frames[frames.length - 1].classList.add('current');
        byId('tree').replaceChildren(...frames);
        // In a whole log list, what runs after the cursor line is dimmed
        cursorLine = message.at - 1;
        made.forEach(dim);
        statements('errors', view.errors, undefined, cursorLine);
        fill('repeated', view.repeated.length, view.repeated.map(repeatRow));
        statements('soql', view.soql, (frame) => frame.rows === undefined ? '' : frame.rows + ' rows', cursorLine);
        statements('dml', view.dml, undefined, cursorLine);
        byId('limits').hidden = !view.limits.length;
        fill('limits', view.limits.length, view.limits.map(limitRow));
        if (frames.length) frames[frames.length - 1].scrollIntoView({ block: 'nearest' });
    });
    // The two buttons in a section header. A choice is kept while the panel is closed or hidden
    const scopes = (vscode.getState() || {}).scopes || {};
    for (const group of document.querySelectorAll('.scope')) {
        const section = group.dataset.section;
        const buttons = [...group.querySelectorAll('button')];
        const show = (wholeLog) => buttons.forEach((button, at) =>
            button.setAttribute('aria-pressed', String(!!at === wholeLog)));
        const choose = (wholeLog) => {
            show(wholeLog);
            vscode.postMessage({ type: 'scope', section, wholeLog });
        };
        buttons.forEach((button, at) => button.addEventListener('click', (event) => {
            // A click in the header would open or close the section
            event.preventDefault();
            scopes[section] = !!at;
            remember({ scopes });
            choose(!!at);
        }));
        if (section in scopes) choose(scopes[section]);
        else show(group.dataset.whole === 'true');
    }
    byId('search').addEventListener('input', (event) =>
        vscode.postMessage({ type: 'search', text: event.target.value }));
    // Height of the call stack, dragged with the divider below it. Kept while the panel is closed or hidden
    const stack = byId('stack');
    const divider = byId('divider');
    const resize = (height) => {
        const room = byId('content').clientHeight;
        const limited = Math.max(48, Math.min(height, room ? room - 60 : height));
        stack.style.height = limited + 'px';
        remember({ height: limited });
    };
    const saved = vscode.getState();
    if (saved && saved.height) stack.style.height = saved.height + 'px';
    divider.addEventListener('pointerdown', (event) => {
        divider.setPointerCapture(event.pointerId);
        divider.classList.add('dragging');
    });
    divider.addEventListener('pointermove', (event) => {
        if (divider.hasPointerCapture(event.pointerId)) resize(event.clientY - stack.getBoundingClientRect().top);
    });
    divider.addEventListener('lostpointercapture', () => divider.classList.remove('dragging'));
    // Up and down move between rows, or the divider when it has the focus
    document.addEventListener('keydown', (event) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (!step) return;
        if (document.activeElement === divider) {
            resize(stack.offsetHeight + step * 24);
            event.preventDefault();
            return;
        }
        const rows = [...document.querySelectorAll('button')].filter((row) => row.offsetParent);
        const next = rows[rows.indexOf(document.activeElement) + step];
        if (next) {
            next.focus();
            event.preventDefault();
        }
    });
    vscode.postMessage({ type: 'ready' });
`;

/** Buttons in a section header: up to the cursor line, or the whole log. */
const scope = (id: Section) =>
    `<span class="scope" role="group" data-section="${id}" data-whole="${DEFAULT_SCOPES[id]}">` +
    '<button title="Up to the cursor line">To line</button><button title="Whole log">All</button></span>';

const section = (id: string, title: string, style = '', tools = '') => {
    const scoped = SCOPED_SECTIONS.find((name) => name === id);
    return (
        `<details id="${id}" class="${style}"><summary>${title}<span class="count"></span>` +
        `${scoped ? scope(scoped) : ''}</summary>${tools}<div class="rows"></div></details>`
    );
};

export function stackPage(): string {
    const nonce = randomBytes(16).toString('base64');
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
<header><span id="file">Apex Stack Trace</span><span id="at"></span></header>
<div id="note">Put the cursor on a line of an Apex log.</div>
<div id="content" hidden>
<section id="stack"><h2>Call stack</h2><div id="tree"></div></section>
<div id="divider" role="separator" aria-orientation="horizontal" aria-label="Resize the call stack" tabindex="0"></div>
<div id="lower">
${section('errors', 'Errors', 'bad')}
${section('repeated', 'Repeated queries', 'bad')}
${section('soql', 'SOQL queries')}
${section('dml', 'DML statements')}
${section('debugs', 'Debug statements', '', '<input id="search" type="search" placeholder="Search debug messages">')}
${section('limits', 'Governor limits')}
</div>
</div>
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
}
