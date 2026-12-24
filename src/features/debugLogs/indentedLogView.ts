import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { hasIndentNote, isApexLog, isIndented } from '../../services/apexLogFormatter';
import { prepareRewrite, RewriteMode } from '../../services/apexLogRewrite';
import { CompiledWasm, compileWasm } from '../../services/apexLogWasm';
import { rewriteInWorker } from '../../services/apexLogWorkerClient';
import { Logger } from '../../utils/logger';

const LANGUAGE = 'apexlog';
const HEAD_LINES = 20;
/** The indent note goes below the header line of the log. */
const NOTE_LINE = 1;
/** Enough to reach the first nested line, past the source that anonymous Apex logs start with. */
const INDENT_CHECK_LINES = 5000;
const INDENTED_CONTEXT = 'salesforceMultitools.logIndented';
const SOURCE = 'ApexLogView';
/** A 20 MB log takes well under a second, so a worker silent for this long is stuck. */
const WORKER_TIMEOUT_MS = 5000;

type Request = 'opened' | 'indent' | 'unindent';

/**
 * `opened` only highlights the log: it is indented when the user asks for it, never by opening it.
 */
async function updateLog(editor: vscode.TextEditor | undefined, request: Request) {
    const document = editor?.document;
    const askedFor = request !== 'opened';
    const isLog = document?.uri.scheme === 'file' && /\.log$/i.test(document.uri.path);
    if (!document || !isLog || !isApexDocument(document)) {
        if (document && isLog) {
            Logger.debug(`${path.basename(document.uri.fsPath)}: not an Apex debug log, leaving it`, SOURCE);
        }
        await vscode.commands.executeCommand('setContext', INDENTED_CONTEXT, false);
        if (askedFor) {
            vscode.window.showInformationMessage('Open an Apex debug log (.log file) first.');
        }
        return;
    }

    const name = path.basename(document.uri.fsPath);
    if (askedFor) {
        Logger.info(`${name}: ${request} requested`, SOURCE);
    }
    const enabled = vscode.workspace.getConfiguration('salesforceMultitools-3').get('indentDebugLogs', true);
    // Feature switched off: opened logs are left alone. The commands still work when run by hand
    if (!enabled && !askedFor) {
        Logger.info(`${name}: left as it is, the indentDebugLogs setting is off`, SOURCE);
        return;
    }

    try {
        if (document.languageId !== LANGUAGE) {
            await vscode.languages.setTextDocumentLanguage(document, LANGUAGE);
            Logger.debug(`${name}: highlighting switched on`, SOURCE);
        }
        let indented = showsIndented(document);
        if (request !== 'opened') {
            if (document.isDirty) {
                // Never overwrite edits that are not saved yet
                Logger.warn(`${name}: not ${request}ed, it has unsaved changes`, SOURCE);
                vscode.window.showWarningMessage('Save or revert this log first: it has unsaved changes.');
            } else {
                indented = await rewrite(document, request);
            }
        }
        await vscode.commands.executeCommand('setContext', INDENTED_CONTEXT, indented);
    } catch (error) {
        // The log stays readable as it is, so this is only worth a message when the user asked
        Logger.warn(`${name}: could not be ${askedFor ? `${request}ed` : 'highlighted'}: ${String(error)}`, SOURCE);
        if (askedFor) {
            vscode.window.showWarningMessage('This log could not be changed. It may be read-only or too large.');
        }
    }
}

function showsIndented(document: vscode.TextDocument): boolean {
    const head = headText(document, INDENT_CHECK_LINES);
    return hasIndentNote(head) || isIndented(head);
}

/**
 * Rewrites of one file run one after the other, so a tab switch and a button press never work on it at once.
 * Different files each get their own thread and run in parallel.
 */
const queues = new Map<string, Promise<unknown>>();

/** Compiled on first use and kept for the session, so each new thread gets it ready made. */
let compiled: CompiledWasm | undefined;

export function indentModule(): CompiledWasm | undefined {
    if (vscode.workspace.getConfiguration('salesforceMultitools-3').get('indentMethod', 'wasm') !== 'wasm') {
        return undefined;
    }
    try {
        compiled ??= compileWasm(fs.readFileSync(path.join(__dirname, 'apexlog.wasm')));
    } catch (error) {
        Logger.warn(`WASM could not be loaded, using JavaScript: ${String(error)}`, SOURCE);
    }
    return compiled;
}

/** A log was indented or unindented: which lines moved, between which versions of the file. */
export interface Rewritten {
    filePath: string;
    before: string;
    after: string;
    /** Line the note was added at or taken from, and 1, -1 or 0. */
    noteLine: number;
    moved: number;
}

const rewritten = new vscode.EventEmitter<Rewritten>();
export const onDidRewriteLog = rewritten.event;

/** Changes with every write of the file. */
export const fileVersion = ({ mtimeMs, size }: fs.Stats) => `${mtimeMs}:${size}`;

/**
 * Write the changed log in a worker thread, swap it in and reload the editor.
 * @returns whether the file is now indented
 */
function rewrite(document: vscode.TextDocument, mode: RewriteMode): Promise<boolean> {
    const key = document.uri.fsPath;
    const run = (queues.get(key) ?? Promise.resolve()).then(async () => {
        const filePath = document.uri.fsPath;
        const name = path.basename(filePath);
        const started = Date.now();
        const before = await fs.promises.stat(filePath);
        const sizeBefore = before.size;
        Logger.info(`${name}: ${mode}ing (${megabytes(sizeBefore)})`, SOURCE);

        const wasm = indentModule();
        let thread = `background thread (${wasm ? 'WASM' : 'JavaScript'})`;
        const script = path.join(__dirname, 'apexLogWorker.js');
        const { tempPath, indented } = await rewriteInWorker(script, filePath, mode, WORKER_TIMEOUT_MS, wasm).catch(
            (error) => {
                Logger.warn(`${name}: background thread failed, using the main one: ${String(error)}`, SOURCE);
                thread = 'main thread (JavaScript)';
                return prepareRewrite(filePath, mode);
            },
        );
        if (!tempPath) {
            Logger.info(`${name}: nothing to change`, SOURCE);
            return indented;
        }
        const prepared = Date.now();
        let sizeAfter: number;
        // Read before the swap: VS Code may notice the new file on its own and move the cursor
        const position = viewPosition(document);
        // The note is added or removed above, so the lines below it move by one
        const moved = Number(mode === 'indent') - Number(hasIndentNote(headText(document, HEAD_LINES)));
        try {
            // Typed into while the file was being prepared: keep what the user has
            if (document.isDirty) {
                Logger.warn(`${name}: not ${mode}ed, it was edited meanwhile`, SOURCE);
                return !indented;
            }
            // Written by someone else meanwhile: what is known about the old file does not hold for the new one
            const untouched = fileVersion(await fs.promises.stat(filePath)) === fileVersion(before);
            await fs.promises.rename(tempPath, filePath);
            const after = await fs.promises.stat(filePath);
            sizeAfter = after.size;
            if (untouched) {
                const versions = { before: fileVersion(before), after: fileVersion(after) };
                rewritten.fire({ filePath, ...versions, noteLine: NOTE_LINE, moved });
            }
        } finally {
            await fs.promises.rm(tempPath, { force: true }).catch(() => undefined);
        }
        const how = await reload(document, position && shifted(position, moved), indented);
        Logger.info(
            `${name}: ${mode}ed, now ${megabytes(sizeAfter)}, in ${Date.now() - started} ms ` +
                `(file ${prepared - started} ms on the ${thread}, editor ${how} ${Date.now() - prepared} ms)`,
            SOURCE,
        );
        return indented;
    });
    const settled = run
        .catch(() => undefined)
        .then(() => {
            // Forget the file once nothing else is waiting for it
            if (queues.get(key) === settled) {
                queues.delete(key);
            }
        });
    queues.set(key, settled);
    return run;
}

/** Files being reloaded: their tab is reopened, which must not look like a newly opened log. */
const reloading = new Set<string>();

/**
 * Show the rewritten file at once, instead of waiting for VS Code to notice the change. Only the active editor can be
 * handled. Its tab is closed and opened again, so VS Code does not compare every changed line with the old text; where
 * that is not possible, the editor is reverted. Every line changes, so the cursor is put back afterwards.
 * @returns what was done, for the log
 */
async function reload(
    document: vscode.TextDocument,
    position: ViewPosition | undefined,
    indented: boolean,
): Promise<string> {
    const key = document.uri.toString();
    if (vscode.window.activeTextEditor?.document !== document || document.isDirty) {
        Logger.debug(`${path.basename(document.uri.fsPath)}: not in front, VS Code reloads it itself`, SOURCE);
        return 'left to VS Code';
    }
    let how = 'reopen';
    reloading.add(key);
    try {
        const reopened = await reopenTab(document.uri);
        // VS Code can keep a closed document for a while (e.g. another extension holds it) and show the old text
        const current = vscode.window.activeTextEditor?.document;
        if (current?.uri.toString() === key) {
            if (!reopened || showsIndented(current) !== indented) {
                how = 'reload';
                await revert(current);
            }
            const shown = vscode.window.activeTextEditor?.document;
            if (shown && shown.languageId !== LANGUAGE) {
                await vscode.languages.setTextDocumentLanguage(shown, LANGUAGE);
            }
        }
    } finally {
        reloading.delete(key);
    }
    const editor = vscode.window.activeTextEditor;
    if (position && editor?.document.uri.toString() === key) {
        editor.selection = position.selection;
        editor.revealRange(
            new vscode.Range(position.topLine, 0, position.topLine, 0),
            vscode.TextEditorRevealType.AtTop,
        );
    }
    return how;
}

/**
 * Close the active tab and open the file again in the same place.
 * @returns false when the active tab is not a plain editor of this file (e.g. a diff, which closing would lose)
 */
async function reopenTab(uri: vscode.Uri): Promise<boolean> {
    const group = vscode.window.tabGroups.activeTabGroup;
    const tab = group.activeTab;
    if (!(tab?.input instanceof vscode.TabInputText) || tab.input.uri.toString() !== uri.toString()) {
        return false;
    }
    const index = group.tabs.indexOf(tab);
    const { viewColumn } = group;
    const { isPreview: preview, isPinned } = tab;
    // Closing the only tab of one column among several removes that column, and the log would move to another one
    // (e.g. into the stack trace panel's). A blank tab of the same name holds the column meanwhile
    const holder =
        group.tabs.length === 1 && vscode.window.tabGroups.all.length > 1
            ? vscode.window.createWebviewPanel(
                  'salesforceApexLogReload',
                  tab.label,
                  { viewColumn, preserveFocus: true },
                  {},
              )
            : undefined;
    try {
        if (!(await vscode.window.tabGroups.close(tab, true))) {
            return false;
        }
        // Not openTextDocument: a document opened by an extension stays alive after its tab is closed
        await vscode.commands.executeCommand('vscode.open', uri, { viewColumn, preview });
        if (isPinned) {
            await vscode.commands.executeCommand('workbench.action.pinEditor');
        }
        await vscode.commands.executeCommand('moveActiveEditor', { to: 'position', by: 'tab', value: index + 1 });
    } finally {
        holder?.dispose();
    }
    return true;
}

/**
 * Reload in place. The log is plain text while it does: with highlighting on, VS Code takes 40 s or more to reload
 * some large logs (those just under its 20 MB / 300,000 line limits); as plain text it takes about a second.
 */
async function revert(document: vscode.TextDocument): Promise<void> {
    const plain = await vscode.languages.setTextDocumentLanguage(document, 'plaintext');
    try {
        await vscode.commands.executeCommand('workbench.action.files.revert');
    } finally {
        await vscode.languages.setTextDocumentLanguage(plain, LANGUAGE);
    }
}

interface ViewPosition {
    selection: vscode.Selection;
    topLine: number;
}

function viewPosition(document: vscode.TextDocument): ViewPosition | undefined {
    const editor = vscode.window.activeTextEditor;
    if (editor?.document !== document) {
        return undefined;
    }
    return { selection: editor.selection, topLine: editor.visibleRanges[0]?.start.line ?? 0 };
}

/** The same place in the text after `by` lines were added near the top. */
function shifted({ selection, topLine }: ViewPosition, by: number): ViewPosition {
    const line = (at: number) => (at > 0 ? Math.max(0, at + by) : at);
    const point = (at: vscode.Position) => new vscode.Position(line(at.line), at.character);
    return {
        selection: new vscode.Selection(point(selection.anchor), point(selection.active)),
        topLine: line(topLine),
    };
}

function megabytes(bytes: number): string {
    return `${(bytes / 1e6).toFixed(1)} MB`;
}

function headText(document: vscode.TextDocument, lines: number): string {
    return document.getText(new vscode.Range(0, 0, lines, 0));
}

function isApexDocument(document: vscode.TextDocument): boolean {
    return isApexLog(headText(document, HEAD_LINES));
}

export function registerIndentedLogView(context: vscode.ExtensionContext): void {
    const update = async (request: Request) => {
        const editor = vscode.window.activeTextEditor;
        if (request === 'opened' && editor && reloading.has(editor.document.uri.toString())) {
            return;
        }
        await updateLog(editor, request);
    };
    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor(() => void update('opened')),
        vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration('salesforceMultitools-3.indentDebugLogs')) {
                Logger.info('indentDebugLogs setting changed', SOURCE);
                void update('opened');
            }
        }),
        vscode.commands.registerCommand('salesforce-multitools-3.indentApexLog', () => update('indent')),
        vscode.commands.registerCommand('salesforce-multitools-3.unindentApexLog', () => update('unindent')),
    );
    void update('opened');
}
