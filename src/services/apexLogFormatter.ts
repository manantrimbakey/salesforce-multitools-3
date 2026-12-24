/**
 * Pure re-indentation of Apex debug log text. Only leading spaces are added: lines are never removed or reordered.
 */

const NEWLINE = 10;
const SPACE = 32;
const OPEN = 40;
const CLOSE = 41;
const DOT = 46;
const COLON = 58;
const PIPE = 124;
/** Deep recursion would otherwise add hundreds of spaces to every line. */
const MAX_LEVEL = 40;

const LOG_HEADER = /^\d+\.\d+ [A-Z_]+,[A-Z]+(;|\r?$)/m;

/** Closing event -> the event that opened the block. */
const CLOSERS = new Map<string, string>([
    ['EXECUTION_FINISHED', 'EXECUTION_STARTED'],
    ['CODE_UNIT_FINISHED', 'CODE_UNIT_STARTED'],
    ['METHOD_EXIT', 'METHOD_ENTRY'],
    ['CONSTRUCTOR_EXIT', 'CONSTRUCTOR_ENTRY'],
    ['SYSTEM_METHOD_EXIT', 'SYSTEM_METHOD_ENTRY'],
    ['SYSTEM_CONSTRUCTOR_EXIT', 'SYSTEM_CONSTRUCTOR_ENTRY'],
    ['VF_APEX_CALL_END', 'VF_APEX_CALL_START'],
    ['SOQL_EXECUTE_END', 'SOQL_EXECUTE_BEGIN'],
    ['SOSL_EXECUTE_END', 'SOSL_EXECUTE_BEGIN'],
    ['DML_END', 'DML_BEGIN'],
    ['DUPLICATE_DETECTION_END', 'DUPLICATE_DETECTION_BEGIN'],
    ['CUMULATIVE_PROFILING_END', 'CUMULATIVE_PROFILING_BEGIN'],
    ['CUMULATIVE_LIMIT_USAGE_END', 'CUMULATIVE_LIMIT_USAGE'],
    ['WF_RULE_EVAL_END', 'WF_RULE_EVAL_BEGIN'],
    ['WF_CRITERIA_END', 'WF_CRITERIA_BEGIN'],
    ['FLOW_START_INTERVIEWS_END', 'FLOW_START_INTERVIEWS_BEGIN'],
    ['FLOW_START_INTERVIEW_END', 'FLOW_START_INTERVIEW_BEGIN'],
    ['FLOW_ELEMENT_END', 'FLOW_ELEMENT_BEGIN'],
    ['FLOW_BULK_ELEMENT_END', 'FLOW_BULK_ELEMENT_BEGIN'],
]);
const OPENERS = new Set(CLOSERS.values());

interface Block {
    event: string;
    /** Last `|` field of the opening line: the method / code unit name. */
    name: string;
}

/** Whether the start of a file looks like an Apex debug log (and not some other `.log` file). */
export function isApexLog(head: string): boolean {
    return LOG_HEADER.test(head) || /\|(EXECUTION_STARTED|USER_INFO)(\||\r?$)/m.test(head);
}

/**
 * Indent every line by one space per enclosing code unit / method / query / DML block.
 * A log that is already indented is returned as it is, so running this twice is safe.
 *
 * Works on the raw bytes (no decoding or line splitting), which is noticeably faster on 20 MB logs. Returns the
 * given buffer itself when there is nothing to change.
 */
export function indentBytes(log: Buffer): Buffer {
    const out = new Output(log.length);
    let added = 0;
    let indented = false;
    let checked = false;
    walk(log, (line) => {
        // Raw logs never start an event line with a space, so the first event inside a block tells
        if (!checked && line.isEvent && line.level > 0) {
            checked = true;
            indented = line.textStart > line.start;
        }
        if (!line.blank) {
            out.spaces(line.level);
            added += line.level;
        }
        out.copy(log, line.start, line.next);
        return !indented;
    });
    return indented || added === 0 ? log : out.result();
}

/** Exact reverse of `indentBytes`: removes only the spaces it added. */
export function unindentBytes(log: Buffer): Buffer {
    if (!isIndentedBytes(log)) {
        return log;
    }
    const out = new Output(log.length);
    walk(log, (line) => {
        // Blank lines were never indented, so their spaces are the log's own
        let skip = line.blank ? 0 : line.level;
        for (let offset = 0; offset < skip; offset++) {
            if (log[line.start + offset] !== SPACE) {
                skip = 0;
            }
        }
        out.copy(log, line.start + skip, line.next);
        return true;
    });
    return out.result();
}

export function isIndentedBytes(log: Buffer): boolean {
    let indented = false;
    walk(log, (line) => {
        if (line.isEvent && line.level > 0) {
            indented = line.textStart > line.start;
            return false;
        }
        return true;
    });
    return indented;
}

/** Second line of an indented log, so it is plain from the file itself that it was indented. */
export const INDENT_NOTE = '*** Indented by Salesforce Multitools. "Unindent Apex Log" restores the original log. ***';

/** Whether the start of a log carries the indent note. */
export function hasIndentNote(head: string): boolean {
    return head.includes(`\n${INDENT_NOTE}`);
}

/** Add the note below the header line. Returns the given buffer itself when it is already there. */
export function addIndentNote(log: Buffer): Buffer {
    if (log.includes(`\n${INDENT_NOTE}`)) {
        return log;
    }
    const end = log.indexOf(NEWLINE);
    const newline = end > 0 && log[end - 1] === 13 ? '\r\n' : '\n';
    if (end < 0) {
        return Buffer.concat([log, Buffer.from(newline + INDENT_NOTE)]);
    }
    const next = end + 1;
    return Buffer.concat([log.subarray(0, next), Buffer.from(INDENT_NOTE + newline), log.subarray(next)]);
}

/** Take the note out again, byte for byte. Returns the given buffer itself when there is none. */
export function removeIndentNote(log: Buffer): Buffer {
    const found = log.indexOf(`\n${INDENT_NOTE}`);
    if (found < 0) {
        return log;
    }
    let from = found + 1;
    let to = from + Buffer.byteLength(INDENT_NOTE);
    if (log[to] === 13) {
        to++;
    }
    if (log[to] === NEWLINE) {
        to++;
    } else {
        // It was the last line: the line break before it was added with it
        from = log[found - 1] === 13 ? found - 1 : found;
    }
    return Buffer.concat([log.subarray(0, from), log.subarray(to)]);
}

export function indentApexLog(text: string): string {
    return indentBytes(Buffer.from(text)).toString();
}

export function unindentApexLog(text: string): string {
    return unindentBytes(Buffer.from(text)).toString();
}

export function isIndented(text: string): boolean {
    return isIndentedBytes(Buffer.from(text));
}

interface Line {
    start: number;
    /** First byte that is not white space. */
    textStart: number;
    /** Start of the following line (past the newline). */
    next: number;
    blank: boolean;
    /** A line with a timestamp and an event name. */
    isEvent: boolean;
    level: number;
    /** Blocks around an event line, not limited like `level`. Only set on event lines, as are the two below. */
    depth: number;
    opens: boolean;
    closes: boolean;
    event: string;
}

/**
 * Visit every line with its nesting level, whether or not the log is indented, until `visit` returns false.
 * The same object is passed each time, to avoid an allocation per line.
 */
export function walk(log: Buffer, visit: (line: Line) => boolean): void {
    const stack: Block[] = [];
    const line: Line = {
        start: 0,
        textStart: 0,
        next: 0,
        blank: true,
        isEvent: false,
        level: 0,
        depth: 0,
        opens: false,
        closes: false,
        event: '',
    };

    for (let start = 0; start < log.length; start = line.next) {
        const newline = log.indexOf(NEWLINE, start);
        let end = newline < 0 ? log.length : newline;
        line.next = newline < 0 ? log.length : newline + 1;
        let textStart = start;
        while (textStart < end && isSpace(log[textStart])) {
            textStart++;
        }
        while (end > textStart && isSpace(log[end - 1])) {
            end--;
        }
        line.start = start;
        line.textStart = textStart;
        line.blank = textStart === end;

        const eventStart = eventOffset(log, textStart, end);
        let eventEnd = eventStart;
        while (eventStart >= 0 && eventEnd < end && isEventName(log[eventEnd])) {
            eventEnd++;
        }
        line.isEvent = eventEnd > eventStart && (eventEnd === end || log[eventEnd] === PIPE);
        // Lines without a timestamp (multi-line debug output, limit tables) stay with the event above them
        if (line.isEvent) {
            const event = log.toString('latin1', eventStart, eventEnd);
            const opener = CLOSERS.get(event);
            const opens = OPENERS.has(event);
            const name = opener !== undefined || opens ? lastField(log, eventEnd, end) : '';
            if (opener !== undefined) {
                const index = findBlock(stack, opener, name);
                // Blocks still open above the match never logged their exit (e.g. an exception unwound them).
                // An exit without any entry (the log was cut) is left where it is.
                if (index >= 0) {
                    stack.length = index;
                }
            }
            line.event = event;
            line.depth = stack.length;
            line.opens = opens;
            line.closes = opener !== undefined;
            line.level = Math.min(stack.length, MAX_LEVEL);
            if (opens) {
                stack.push({ event, name });
            }
        }
        if (!visit(line)) {
            return;
        }
    }
}

/** Where the event name starts in `HH:MM:SS.f (nanos)|EVENT`, or -1 for any other line. */
function eventOffset(log: Buffer, start: number, end: number): number {
    let at = start;
    while (at < end && (isDigit(log[at]) || log[at] === COLON || log[at] === DOT)) {
        at++;
    }
    if (at === start || log[at] !== SPACE || log[at + 1] !== OPEN) {
        return -1;
    }
    at += 2;
    while (isDigit(log[at])) {
        at++;
    }
    return log[at] === CLOSE && log[at + 1] === PIPE ? at + 2 : -1;
}

/** Last `|` field after the event name: the method / code unit name. */
function lastField(log: Buffer, eventEnd: number, end: number): string {
    if (eventEnd >= end) {
        return '';
    }
    let at = end;
    while (log[at - 1] !== PIPE) {
        at--;
    }
    return log.toString('latin1', at, end);
}

/** Growing output buffer. */
class Output {
    private buffer: Buffer;
    private length = 0;

    constructor(size: number) {
        this.buffer = Buffer.allocUnsafe(Math.ceil(size * 1.25) + MAX_LEVEL);
    }

    spaces(count: number): void {
        this.reserve(count);
        this.buffer.fill(SPACE, this.length, this.length + count);
        this.length += count;
    }

    copy(source: Buffer, start: number, end: number): void {
        this.reserve(end - start);
        this.length += source.copy(this.buffer, this.length, start, end);
    }

    result(): Buffer {
        return this.buffer.subarray(0, this.length);
    }

    private reserve(extra: number): void {
        if (this.length + extra > this.buffer.length) {
            const bigger = Buffer.allocUnsafe((this.length + extra) * 2);
            this.buffer.copy(bigger, 0, 0, this.length);
            this.buffer = bigger;
        }
    }
}

const isSpace = (byte: number) => byte === SPACE || (byte >= 9 && byte <= 13);
const isDigit = (byte: number) => byte >= 48 && byte <= 57;
const isEventName = (byte: number) => (byte >= 65 && byte <= 90) || byte === 95 || isDigit(byte);

/** The innermost block of this kind with the same name, else the innermost block of this kind. */
function findBlock(stack: Block[], event: string, name: string): number {
    let sameEvent = -1;
    for (let index = stack.length - 1; index >= 0; index--) {
        if (stack[index].event !== event) {
            continue;
        }
        if (stack[index].name === name) {
            return index;
        }
        if (sameEvent < 0) {
            sameEvent = index;
        }
    }
    return sameEvent;
}
