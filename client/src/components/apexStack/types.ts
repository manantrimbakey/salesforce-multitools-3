/** What the host sends the Apex stack trace panel. Mirrors src/services/apexLogView.ts. */

export interface Row {
    /** Line of the log, 0 based. */
    line: number;
    event: string;
    label: string;
    /** Line in the Apex source, when the log has it. */
    apexLine?: number;
    /** Rows a query returned. */
    rows?: number;
    /** Whether there is Apex source to open for this row. */
    source?: boolean;
}

export interface Statements {
    total: number;
    items: Row[];
    /** How many come before the first of `items`. */
    skipped: number;
}

export interface Repeat {
    query: string;
    times: number;
    rows: number;
    line: number;
}

export interface Limit {
    namespace: string;
    name: string;
    used: number;
    allowed: number;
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

/** The path of the cursor line, or why there is none. */
export interface View {
    file?: string;
    /** Cursor line, 1 based as the editor shows it. */
    at?: number;
    data?: LogView;
    note?: string;
}

/** A new debug list. Its rows are asked for page by page, with its `version`. */
export interface DebugList {
    version: number;
    total: number;
    /** Read from its end, as a list that stops at the cursor is. */
    atEnd: boolean;
}

export type Section = 'errors' | 'repeated' | 'soql' | 'dml' | 'debugs';
/** True for a section that covers the whole log. */
export type Scopes = Record<Section, boolean>;
