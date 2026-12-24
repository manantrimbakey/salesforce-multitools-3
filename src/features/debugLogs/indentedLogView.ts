import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { isApexLog, isIndented } from '../../services/apexLogFormatter';
import { prepareRewrite, RewriteMode } from '../../services/apexLogRewrite';
import { Logger } from '../../utils/logger';

const LANGUAGE = 'apexlog';
const HEAD_LINES = 20;
/** Enough to reach the first nested line, past the source that anonymous Apex logs start with. */
const INDENT_CHECK_LINES = 5000;
/** Workspace state: files the user unindented, which opening them must not indent again. */
const KEPT_RAW_KEY = 'apexLogsKeptRaw';
const KEPT_RAW_LIMIT = 500;
const INDENTED_CONTEXT = 'salesforceMultitools.logIndented';
const SOURCE = 'ApexLogView';

type Request = 'opened' | 'indent' | 'unindent';

/**
 * Indents an opened Apex `.log` file in place and highlights it, or removes that indent again. Only leading spaces
 * change; VS Code reloads the editor from the rewritten file.
 */
async function updateLog(state: vscode.Memento, editor: vscode.TextEditor | undefined, request: Request) {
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

    const filePath = document.uri.fsPath;
    const name = path.basename(filePath);
    if (askedFor) {
        Logger.info(`${name}: ${request} requested`, SOURCE);
    }
    const enabled = vscode.workspace.getConfiguration('salesforceMultitools-3').get('indentDebugLogs', true);
    // Feature switched off: opened logs are left alone. The commands still work when run by hand
    if (!enabled && !askedFor) {
        Logger.info(`${name}: left as it is, the indentDebugLogs setting is off`, SOURCE);
        return;
    }
    const keptRaw = state.get<string[]>(KEPT_RAW_KEY, []);
    const mode: RewriteMode | undefined =
        request === 'unindent'
            ? 'unindent'
            : request === 'indent' || !keptRaw.includes(filePath)
              ? 'indent'
              : undefined;

    try {
        if (document.languageId !== LANGUAGE) {
            await vscode.languages.setTextDocumentLanguage(document, LANGUAGE);
            Logger.debug(`${name}: highlighting switched on`, SOURCE);
        }
        let indented = isIndented(headText(document, INDENT_CHECK_LINES));
        // Remember the choice made with the buttons, so opening the log again respects it
        if (askedFor && !document.isDirty) {
            const others = keptRaw.filter((kept) => kept !== filePath);
            const next = request === 'unindent' ? [...others, filePath] : others;
            await state.update(KEPT_RAW_KEY, next.slice(-KEPT_RAW_LIMIT));
        }
        if (!mode) {
            Logger.info(`${name}: left unindented, as you chose earlier. "Indent Apex Log" indents it again`, SOURCE);
        } else if (indented === (mode === 'indent')) {
            Logger.debug(`${name}: already ${mode}ed, nothing to do`, SOURCE);
        } else if (document.isDirty) {
            // Never overwrite edits that are not saved yet
            Logger.warn(`${name}: not ${mode}ed, it has unsaved changes`, SOURCE);
            if (askedFor) {
                vscode.window.showWarningMessage('Save or revert this log first: it has unsaved changes.');
            }
        } else {
            indented = await rewrite(document, mode);
        }
        await vscode.commands.executeCommand('setContext', INDENTED_CONTEXT, indented);
    } catch (error) {
        // The log stays readable as it is, so this is only worth a message when the user asked
        Logger.warn(`${name}: could not be ${mode ?? 'indent'}ed: ${String(error)}`, SOURCE);
        if (askedFor) {
            vscode.window.showWarningMessage('This log could not be changed. It may be read-only or too large.');
        }
    }
}

/** Rewrites run one after the other, so a tab switch and a button press never work on the same file at once. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Write the changed log, swap it in and reload the editor.
 * @returns whether the file is now indented
 */
function rewrite(document: vscode.TextDocument, mode: RewriteMode): Promise<boolean> {
    const run = queue.then(async () => {
        const filePath = document.uri.fsPath;
        const name = path.basename(filePath);
        const started = Date.now();
        const sizeBefore = (await fs.promises.stat(filePath)).size;
        Logger.info(`${name}: ${mode}ing (${megabytes(sizeBefore)})`, SOURCE);

        const { tempPath, indented } = await prepareRewrite(filePath, mode);
        if (!tempPath) {
            Logger.info(`${name}: nothing to change`, SOURCE);
            return indented;
        }
        const prepared = Date.now();
        let sizeAfter: number;
        // Read before the swap: VS Code may notice the new file on its own and move the cursor
        const position = viewPosition(document);
        try {
            // Typed into while the file was being prepared: keep what the user has
            if (document.isDirty) {
                Logger.warn(`${name}: not ${mode}ed, it was edited meanwhile`, SOURCE);
                return !indented;
            }
            await fs.promises.rename(tempPath, filePath);
            sizeAfter = (await fs.promises.stat(filePath)).size;
        } finally {
            await fs.promises.rm(tempPath, { force: true }).catch(() => undefined);
        }
        await reload(document, position);
        Logger.info(
            `${name}: ${mode}ed, now ${megabytes(sizeAfter)}, in ${Date.now() - started} ms ` +
                `(file ${prepared - started} ms, editor reload ${Date.now() - prepared} ms)`,
            SOURCE,
        );
        return indented;
    });
    queue = run.catch(() => undefined);
    return run;
}

/** Files being reloaded: they are plain text for a moment, which must not look like a newly opened log. */
const reloading = new Set<string>();

/**
 * Reload at once instead of waiting for VS Code to notice the change. Only the active editor can be reverted.
 *
 * The log is plain text while it reloads: with highlighting on, VS Code takes 40 s or more to reload some large logs
 * (those just under its 20 MB / 300,000 line limits); as plain text it takes about a second.
 * Every indented line counts as changed, which would leave the cursor at the end, so it is put back.
 */
async function reload(document: vscode.TextDocument, position: ViewPosition | undefined): Promise<void> {
    const key = document.uri.toString();
    if (vscode.window.activeTextEditor?.document !== document || document.isDirty) {
        Logger.debug(`${path.basename(document.uri.fsPath)}: not in front, VS Code reloads it itself`, SOURCE);
        return;
    }
    reloading.add(key);
    try {
        const plain = await vscode.languages.setTextDocumentLanguage(document, 'plaintext');
        try {
            await vscode.commands.executeCommand('workbench.action.files.revert');
        } finally {
            await vscode.languages.setTextDocumentLanguage(plain, LANGUAGE);
        }
    } finally {
        reloading.delete(key);
    }
    const editor = vscode.window.activeTextEditor;
    if (position && editor?.document.uri.toString() === key) {
        editor.selection = position.selection;
        // Indenting keeps every line, so the same line numbers show the same text
        editor.revealRange(
            new vscode.Range(position.topLine, 0, position.topLine, 0),
            vscode.TextEditorRevealType.AtTop,
        );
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
    /** Files being handled because they were opened: switching the language fires the same event again. */
    const opening = new Set<string>();
    const update = async (request: Request) => {
        const editor = vscode.window.activeTextEditor;
        const key = request === 'opened' ? editor?.document.uri.toString() : undefined;
        if (key !== undefined && (opening.has(key) || reloading.has(key))) {
            return;
        }
        if (key !== undefined) {
            opening.add(key);
        }
        try {
            await updateLog(context.workspaceState, editor, request);
        } finally {
            if (key !== undefined) {
                opening.delete(key);
            }
        }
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
