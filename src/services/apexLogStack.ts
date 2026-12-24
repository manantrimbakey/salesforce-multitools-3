/**
 * Call path of a line in an Apex debug log. The log is indexed once (start, end and parent of every code unit, method,
 * query... block); after that, finding the path of any line only looks at the blocks around it.
 */
import { walk } from './apexLogFormatter';

const CR = 13;
const NEWLINE = 10;

/** One entry per block, ordered by starting line. Line numbers are 0 based, as in the editor. */
export interface StackIndex {
    start: Int32Array;
    end: Int32Array;
    /** Index of the enclosing block, or -1. */
    parent: Int32Array;
    /** Lines where a SOQL query starts, in order. */
    soql: Int32Array;
    /** For each of `soql`, the line where it returned (which has the row count), or -1. */
    soqlEnd: Int32Array;
    /** Lines where a DML statement starts, in order. */
    dml: Int32Array;
    /** Lines of System.debug output, exceptions, running limit counts and limit summaries, each in order. */
    debugs: Int32Array;
    errors: Int32Array;
    usage: Int32Array;
    limits: Int32Array;
}

export function buildStackIndex(log: Buffer): StackIndex {
    const start: number[] = [];
    const end: number[] = [];
    const parent: number[] = [];
    const soql: number[] = [];
    const dml: number[] = [];
    const soqlEnd: number[] = [];
    const debugs: number[] = [];
    const errors: number[] = [];
    const usage: number[] = [];
    const limits: number[] = [];
    /** Queries that have not returned yet, as positions in `soql`. */
    const running: number[] = [];
    const lists: Record<string, number[] | undefined> = {
        DML_BEGIN: dml,
        USER_DEBUG: debugs,
        EXCEPTION_THROWN: errors,
        FATAL_ERROR: errors,
        FLOW_ELEMENT_ERROR: errors,
        VALIDATION_FAIL: errors,
        LIMIT_USAGE: usage,
        LIMIT_USAGE_FOR_NS: limits,
    };
    /** Blocks still open, outermost first. */
    const open: number[] = [];
    let lineNumber = 0;
    let carriage = log.indexOf(CR);

    walk(log, (line) => {
        if (line.isEvent) {
            if (line.event === 'SOQL_EXECUTE_BEGIN') {
                running.push(soql.length);
                soql.push(lineNumber);
                soqlEnd.push(-1);
            } else if (line.event === 'SOQL_EXECUTE_END' && running.length) {
                soqlEnd[running.pop() as number] = lineNumber;
            } else {
                lists[line.event]?.push(lineNumber);
            }
            if (line.closes) {
                // Blocks above the closed one never logged their exit: they end on the line before
                while (open.length > line.depth) {
                    const block = open.pop() as number;
                    end[block] = open.length === line.depth ? lineNumber : lineNumber - 1;
                }
            }
            if (line.opens) {
                parent.push(open.length ? open[open.length - 1] : -1);
                open.push(start.length);
                start.push(lineNumber);
                end.push(-1);
            }
        }
        lineNumber++;
        // The editor also breaks lines at a carriage return on its own
        while (carriage >= 0 && carriage < line.next) {
            if (log[carriage + 1] !== NEWLINE) {
                lineNumber++;
            }
            carriage = log.indexOf(CR, carriage + 1);
        }
        return true;
    });
    for (const block of open) {
        end[block] = lineNumber;
    }
    return {
        start: Int32Array.from(start),
        end: Int32Array.from(end),
        parent: Int32Array.from(parent),
        soql: Int32Array.from(soql),
        dml: Int32Array.from(dml),
        soqlEnd: Int32Array.from(soqlEnd),
        debugs: Int32Array.from(debugs),
        errors: Int32Array.from(errors),
        usage: Int32Array.from(usage),
        limits: Int32Array.from(limits),
    };
}

/**
 * The index after a line without an event was added at `at` (`by` 1) or taken from there (`by` -1), as indenting and
 * unindenting do with their note. Nothing else they change matters to it: blocks and events stay the same.
 */
export function shiftIndex(index: StackIndex, at: number, by: number): StackIndex {
    const move = (lines: Int32Array) => lines.map((line) => (line >= at ? line + by : line));
    return {
        start: move(index.start),
        end: move(index.end),
        parent: index.parent,
        soql: move(index.soql),
        soqlEnd: move(index.soqlEnd),
        dml: move(index.dml),
        debugs: move(index.debugs),
        errors: move(index.errors),
        usage: move(index.usage),
        limits: move(index.limits),
    };
}

/** How many of the ordered line numbers are at or before `line`. */
export function countUntil(lines: Int32Array, line: number): number {
    let low = 0;
    let high = lines.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if (lines[middle] <= line) {
            low = middle + 1;
        } else {
            high = middle;
        }
    }
    return low;
}

/** Starting lines of the blocks around a line, outermost first. */
export function stackAt({ start, end, parent }: StackIndex, line: number): number[] {
    // The last block starting above the line is inside every block around the line
    let block = countUntil(start, line) - 1;
    while (block >= 0 && end[block] < line) {
        block = parent[block];
    }
    const lines: number[] = [];
    for (; block >= 0; block = parent[block]) {
        lines.push(start[block]);
    }
    return lines.reverse();
}

export interface Frame {
    /** Line of the log, 0 based. */
    line: number;
    event: string;
    label: string;
    /** Line in the Apex source, when the log has it. */
    apexLine?: number;
}

const EVENT = /^\s*\d{1,2}:\d{2}:\d{2}\.\d+ \(\d+\)\|([A-Z0-9_]+)(?:\|(.*))?$/;
const SALESFORCE_ID = /^(?:[a-zA-Z0-9]{15}|[a-zA-Z0-9]{18})$/;
const MAX_LABEL = 200;

/** The fields that say something to a reader: not ids, and not the level of a debug statement. */
function names(fields: string[], event: string): string {
    return fields
        .filter((field, position) => {
            const level = event === 'USER_DEBUG' && position === 0 && /^[A-Z]+$/.test(field);
            const id = SALESFORCE_ID.test(field) && /\d/.test(field);
            const internal = field.startsWith('Aggregations:') || field.startsWith('__sfdc_');
            return field && !internal && !level && !id;
        })
        .join(' ');
}

/** Events whose fields read better as a sentence than side by side. */
const LABELS: Record<string, ((fields: string[]) => string) | undefined> = {
    // name|value|address: the value may hold `|` itself, and the address says nothing
    VARIABLE_ASSIGNMENT: ([name = '', ...rest]) => {
        const value = /^0x[0-9a-f]+$/.test(rest[rest.length - 1] ?? '') ? rest.slice(0, -1) : rest;
        return `${name} = ${value.join('|')}`;
    },
    // name|type|...
    VARIABLE_SCOPE_BEGIN: ([name = '', type = '']) => `${type} ${name}`.trim(),
    // kind|used|allowed
    LIMIT_USAGE: ([kind = '', used = '', allowed = '']) => `${kind} ${used} of ${allowed}`,
    HEAP_ALLOCATE: ([bytes = '']) => bytes.replace(/^Bytes:(\d+)$/, '$1 bytes'),
    STATEMENT_EXECUTE: () => 'Statement',
};

/** A readable row for a log line, or undefined when it is not an event line. */
export function describeLine(text: string, line: number): Frame | undefined {
    const match = EVENT.exec(text.slice(0, 2000));
    if (!match) {
        return undefined;
    }
    let apexLine: number | undefined;
    const fields: string[] = [];
    for (const field of match[2]?.split('|') ?? []) {
        const source = /^\[(\d+)\]$/.exec(field);
        // Only the first such field is the source line: a later one can be an assigned value
        if (source && apexLine === undefined && !fields.length) {
            apexLine = Number(source[1]);
        } else if (field !== '[EXTERNAL]') {
            fields.push(field);
        }
    }
    const label = (LABELS[match[1]] ?? names)(fields, match[1]);
    return { line, event: match[1], label: label.slice(0, MAX_LABEL), apexLine };
}
