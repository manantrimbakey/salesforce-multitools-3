/**
 * What the stack trace panel shows for a line of an Apex log, and where in the Apex source a row points. Pure: the log
 * is read through `LogText` (an editor document fits it), and only the lines that are needed.
 */
import { countUntil, describeLine, Frame, stackAt, StackIndex } from './apexLogStack';

export interface LogText {
    lineCount: number;
    lineAt(line: number): { text: string };
}

export interface Row extends Frame {
    /** Rows a query returned. */
    rows?: number;
    /** Whether there is Apex source to open for this row. */
    source?: boolean;
}

export interface Statements {
    /** How many there are (matching the search, for debug statements). */
    total: number;
    /** Only some of them when there are many. */
    items: Row[];
    /** How many come before the first of `items`. */
    skipped: number;
}

export interface Repeat {
    query: string;
    times: number;
    rows: number;
    /** Line of the latest run. */
    line: number;
}

export interface Limit {
    namespace: string;
    name: string;
    /** Used by the end of the transaction, as its summary reports it. */
    used: number;
    allowed: number;
    /** Used by the cursor line, when the log has running counts. */
    atLine?: number;
}

export interface LogView {
    frames: Row[];
    errors: Statements;
    soql: Statements;
    dml: Statements;
    repeated: Repeat[];
    limits: Limit[];
}

export const LISTED = 100;

/** The sections of the panel that can cover the whole log or stop at the cursor line. */
export const SCOPED_SECTIONS = ['errors', 'repeated', 'soql', 'dml', 'debugs'] as const;
export type Section = (typeof SCOPED_SECTIONS)[number];
/** True for a section that covers the whole log. */
export type Scopes = Record<Section, boolean>;
export const DEFAULT_SCOPES: Scopes = { errors: true, repeated: false, soql: false, dml: false, debugs: true };
/** For lists of the whole log, which one browses: more of them are listed. */
export const DEBUGS_LISTED = 500;
const REPEATS_LISTED = 20;
/** How far above the cursor to look for the event line a multi-line message belongs to. */
const MESSAGE_LINES = 2000;
/** Lines of one debug message that a search reads. */
const SEARCHED_LINES = 50;
const USAGE_READ = 500;
const SUMMARIES_READ = 200;
const EVENT_LINE = /^\s*\d{1,2}:\d{2}:\d{2}\.\d+ \(\d+\)\|/;

const textAt = (log: LogText, line: number) => (line >= 0 && line < log.lineCount ? log.lineAt(line).text : '');

function rowAt(log: LogText, index: StackIndex, line: number): Row | undefined {
    const frame = describeLine(textAt(log, line), line);
    return frame && { ...frame, source: !!sourceTarget(log, index, line) };
}

function rowsAt(log: LogText, index: StackIndex, lines: Int32Array): Row[] {
    return Array.from(lines, (line) => rowAt(log, index, line)).filter((row): row is Row => row !== undefined);
}

/** Row count of the query at position `at` of `index.soql`. */
function queryRows(log: LogText, index: StackIndex, at: number): number | undefined {
    const rows = /\|Rows:(\d+)/.exec(textAt(log, index.soqlEnd[at]))?.[1];
    return rows === undefined ? undefined : Number(rows);
}

/** The first ones of a whole log list, the latest ones of a list that stops at the cursor line. */
function listOf(log: LogText, index: StackIndex, lines: Int32Array, cursor: number, wholeLog: boolean): Statements {
    const total = wholeLog ? lines.length : countUntil(lines, cursor);
    const skipped = wholeLog ? 0 : Math.max(0, total - LISTED);
    const listed = wholeLog ? DEBUGS_LISTED : LISTED;
    return { total, skipped, items: rowsAt(log, index, lines.subarray(skipped, Math.min(total, skipped + listed))) };
}

export function buildView(log: LogText, index: StackIndex, cursor: number, scopes: Scopes = DEFAULT_SCOPES): LogView {
    const frames = rowsAt(log, index, Int32Array.from(stackAt(index, cursor)));
    // The row for the line itself: its own event, or the one whose message it continues
    for (let line = cursor; line >= Math.max(0, cursor - MESSAGE_LINES); line--) {
        const own = rowAt(log, index, line);
        if (own) {
            if (own.line !== frames[frames.length - 1]?.line) {
                frames.push(own);
            }
            break;
        }
    }

    const statements = (section: 'errors' | 'soql' | 'dml') =>
        listOf(log, index, index[section], cursor, scopes[section]);

    const soql = statements('soql');
    for (const row of soql.items) {
        row.rows = queryRows(log, index, countUntil(index.soql, row.line) - 1);
    }

    return {
        frames,
        errors: statements('errors'),
        soql,
        dml: statements('dml'),
        repeated: repeatedQueries(log, index, scopes.repeated ? log.lineCount : cursor),
        limits: limits(log, index, cursor),
    };
}

/**
 * The debug statements of the whole log, or up to `cursor` when given, or those of them whose message holds the
 * searched text, whatever its letter case. At most `DEBUGS_LISTED` are returned: a search narrows them down.
 */
export function debugStatements(log: LogText, index: StackIndex, search = '', cursor?: number): Statements {
    const wanted = search.toLowerCase();
    const lines = cursor === undefined ? index.debugs : index.debugs.subarray(0, countUntil(index.debugs, cursor));
    const found = !wanted
        ? lines
        : lines.filter((line) => {
              let message = textAt(log, line).split('|').slice(4).join('|');
              for (let next = line + 1; next < Math.min(line + SEARCHED_LINES, log.lineCount); next++) {
                  const text = textAt(log, next);
                  if (EVENT_LINE.test(text)) {
                      break;
                  }
                  message += `\n${text}`;
              }
              return message.toLowerCase().includes(wanted);
          });
    const skipped = cursor === undefined ? 0 : Math.max(0, found.length - DEBUGS_LISTED);
    const items = rowsAt(log, index, found.subarray(skipped, skipped + DEBUGS_LISTED));
    return { total: found.length, skipped, items };
}

/** Queries run more than once up to a line, most often first: the sign of a query inside a loop. */
function repeatedQueries(log: LogText, index: StackIndex, cursor: number): Repeat[] {
    const queries = new Map<string, Repeat>();
    const total = countUntil(index.soql, cursor);
    for (let at = 0; at < total; at++) {
        const line = index.soql[at];
        const query = describeLine(textAt(log, line), line)?.label;
        if (query === undefined) {
            continue;
        }
        const repeat = queries.get(query) ?? { query, times: 0, rows: 0, line };
        repeat.times++;
        repeat.rows += queryRows(log, index, at) ?? 0;
        repeat.line = line;
        queries.set(query, repeat);
    }
    return [...queries.values()]
        .filter((repeat) => repeat.times > 1)
        .sort((a, b) => b.times - a.times)
        .slice(0, REPEATS_LISTED);
}

/** Names of the running counts, as the summary at the end of a transaction words them. */
const COUNTED: Record<string, string | undefined> = {
    SOQL: 'SOQL queries',
    SOQL_ROWS: 'query rows',
    SOSL: 'SOSL queries',
    DML: 'DML statements',
    DML_ROWS: 'DML rows',
    CALLOUT: 'callouts',
};

const DEFAULT_NAMESPACE = '(default)';

/** Governor limits that were used at all. */
function limits(log: LogText, index: StackIndex, cursor: number): Limit[] {
    const found = new Map<string, Limit>();

    // The latest summary of each namespace
    for (const line of index.limits.subarray(Math.max(0, index.limits.length - SUMMARIES_READ))) {
        const namespace = textAt(log, line).split('|')[2] || DEFAULT_NAMESPACE;
        for (let next = line + 1; next < log.lineCount; next++) {
            const text = textAt(log, next);
            if (EVENT_LINE.test(text)) {
                break;
            }
            const counted = /^\s*(?:Number of |Maximum )?(.+?): (\d+) out of (\d+)/.exec(text);
            if (counted) {
                const [, name, used, allowed] = counted;
                found.set(`${namespace} ${name}`, { namespace, name, used: Number(used), allowed: Number(allowed) });
            }
        }
    }

    // Running counts name no namespace: they are the org's own
    const seen = new Set<string>();
    const until = countUntil(index.usage, cursor);
    for (let at = until - 1; at >= Math.max(0, until - USAGE_READ); at--) {
        const [, , , kind = '', used, allowed] = textAt(log, index.usage[at]).split('|');
        const name = COUNTED[kind];
        if (!name || seen.has(name)) {
            continue;
        }
        seen.add(name);
        const key = `${DEFAULT_NAMESPACE} ${name}`;
        // Without a summary (a cut log) the running count is all there is
        const limit = found.get(key) ?? {
            namespace: DEFAULT_NAMESPACE,
            name,
            used: Number(used),
            allowed: Number(allowed),
        };
        found.set(key, { ...limit, atLine: Number(used) });
    }

    return [...found.values()].filter((limit) => limit.used > 0 || (limit.atLine ?? 0) > 0);
}

export interface SourceTarget {
    /** File names to look for, without extension, likeliest first. */
    names: string[];
    extension: 'cls' | 'trigger';
    /** Method to find, when the row is the method itself. */
    method?: string;
    /** Line in the source, 1 based. */
    line?: number;
}

const WORD = /^[A-Za-z]\w*$/;

/** The class, method or trigger a code unit or method line runs, or undefined (e.g. anonymous Apex). */
function codeOf(text: string): SourceTarget | undefined {
    const fields = text.split('|');
    const event = fields[1];
    const last = fields[fields.length - 1].trim();
    if (event === 'CONSTRUCTOR_ENTRY') {
        const names = last.split('.').filter((part) => WORD.test(part));
        return names.length ? { names, extension: 'cls', method: names[names.length - 1] } : undefined;
    }
    if (event !== 'METHOD_ENTRY' && event !== 'CODE_UNIT_STARTED') {
        return undefined;
    }
    const trigger = /__sfdc_trigger\/(?:\w+\/)?(\w+)/.exec(text)?.[1] ?? /^(\w+) on \w+ trigger event/.exec(last)?.[1];
    if (trigger) {
        return { names: [trigger], extension: 'trigger' };
    }
    // `namespace.Class.Inner.method(Type)`: any part before the method can be the file
    const parts = /^([\w.]+)\(/.exec(last)?.[1].split('.') ?? [];
    const method = parts.pop();
    const names = parts.filter((part) => WORD.test(part));
    return method && names.length && names[0] !== 'System' && names[0] !== 'Database'
        ? { names, extension: 'cls', method }
        : undefined;
}

/**
 * Where a row of the log points in the source. A method or trigger line points at itself. The `[n]` of any other line
 * is a line of the code that was running, which is the nearest method or code unit around it.
 */
export function sourceTarget(log: LogText, index: StackIndex, line: number): SourceTarget | undefined {
    const text = textAt(log, line);
    const own = codeOf(text);
    if (own) {
        return own;
    }
    const frame = describeLine(text, line);
    if (!frame?.apexLine) {
        return undefined;
    }
    for (const around of stackAt(index, line).reverse()) {
        const outer = textAt(log, around);
        const event = outer.split('|')[1];
        if (around !== line && /^(METHOD_ENTRY|CONSTRUCTOR_ENTRY|CODE_UNIT_STARTED)$/.test(event)) {
            const code = codeOf(outer);
            return code && { names: code.names, extension: code.extension, line: frame.apexLine };
        }
    }
    return undefined;
}
