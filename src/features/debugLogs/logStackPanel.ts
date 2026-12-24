/** Panel beside an Apex debug log showing how execution got to the line the cursor is on. */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { isApexLog } from '../../services/apexLogFormatter';
import { buildStackIndex, countUntil, shiftIndex, StackIndex } from '../../services/apexLogStack';
import {
    buildView,
    debugLines,
    debugRows,
    DEFAULT_SCOPES,
    LogView,
    SCOPED_SECTIONS,
    Scopes,
    SourceTarget,
    sourceTarget,
} from '../../services/apexLogView';
import { fileVersion, indentModule, onDidRewriteLog, Rewritten } from './indentedLogView';
import { runLogWorker } from '../../services/apexLogWorkerClient';
import { Logger } from '../../utils/logger';
import { WebviewUtils } from '../../utils/webview';

const SOURCE = 'ApexLogStack';
const WORKER_TIMEOUT_MS = 10000;
const DEBOUNCE_MS = 80;
/** As many as the page asks for at once. */
const ROWS_PER_PAGE = 200;
const MAX_SEARCH = 200;

interface Message {
    command?: unknown;
    line?: unknown;
    text?: unknown;
    section?: unknown;
    wholeLog?: unknown;
    from?: unknown;
    version?: unknown;
}

/** What the panel shows: the path, or why there is none. */
interface View {
    file?: string;
    /** Cursor line, 1 based as the editor shows it. */
    at?: number;
    data?: LogView;
    note?: string;
}

class LogStackPanel implements vscode.Disposable {
    private readonly disposables: vscode.Disposable[] = [];
    private timer: NodeJS.Timeout | undefined;
    private editor: vscode.TextEditor | undefined;
    private view: View = {};
    /** Text the debug statements are filtered by. */
    private search = '';
    /** Which sections cover the whole log. */
    private scopes: Scopes = { ...DEFAULT_SCOPES };
    /** File version and search the page's debug list was made for: it does not change with the cursor. */
    private debugsShown: string | undefined;
    /** Lines of the debug list. The page only asks for the rows it shows; `version` tells a new list from an old one. */
    private debugs: { version: number; index: StackIndex; lines: Int32Array } | undefined;
    private cached: { key: string; index: Promise<StackIndex> } | undefined;
    /** Only the answer for the latest cursor position is shown. */
    private latest = 0;
    private closed = false;

    constructor(
        private readonly panel: vscode.WebviewPanel,
        private readonly extensionPath: string,
        onClosed: () => void,
    ) {
        panel.webview.onDidReceiveMessage(
            (message: Message) => void this.receive(message),
            undefined,
            this.disposables,
        );
        // Listening starts first, so no early message is lost
        void this.load();
        panel.onDidDispose(
            () => {
                onClosed();
                this.dispose();
            },
            undefined,
            this.disposables,
        );
        this.disposables.push(
            vscode.window.onDidChangeTextEditorSelection((event) => {
                if (event.textEditor === this.editor) {
                    this.schedule();
                }
            }),
            onDidRewriteLog((change) => this.carryOver(change)),
            // Also covers a log reopened after indenting. Focus on the panel itself keeps the last log
            vscode.window.onDidChangeActiveTextEditor((editor) => {
                if (editor && isLog(editor.document)) {
                    this.follow(editor);
                }
            }),
        );
    }

    /** The React app of the other webviews, told to show the stack trace component. */
    private async load(): Promise<void> {
        const html = await WebviewUtils.getWebviewContent(this.panel.webview, this.extensionPath);
        // Closed while the file was read
        if (!this.closed) {
            this.panel.webview.html = html;
        }
    }

    follow(editor: vscode.TextEditor): void {
        this.editor = editor;
        this.schedule();
    }

    reveal(): void {
        this.panel.reveal(undefined, true);
    }

    dispose(): void {
        this.closed = true;
        clearTimeout(this.timer);
        this.disposables.splice(0).forEach((disposable) => disposable.dispose());
    }

    private schedule(): void {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.update(), DEBOUNCE_MS);
    }

    private async update(): Promise<void> {
        const editor = this.editor;
        if (!editor || editor.document.isClosed) {
            return;
        }
        const request = ++this.latest;
        const view = await this.viewOf(editor, request).catch((error) => {
            Logger.warn(`Stack trace failed: ${String(error)}`, SOURCE);
            return { note: 'The stack trace could not be read from this log.' };
        });
        if (request === this.latest) {
            this.view = view;
            await this.panel.webview.postMessage({ command: 'apexStackShow', view });
        }
    }

    private async viewOf(editor: vscode.TextEditor, request: number): Promise<View> {
        const { document } = editor;
        const file = path.basename(document.uri.fsPath);
        if (document.isDirty) {
            return { file, note: 'Save or revert the log to see its stack trace.' };
        }
        const cursor = editor.selection.active.line;
        const index = await this.index(document.uri.fsPath, request);
        if (document.isClosed) {
            return { file };
        }
        const data = buildView(document, index, cursor, this.scopes);
        // Of the whole log the list is the same wherever the cursor is
        const until = this.scopes.debugs ? undefined : cursor;
        const shown = `${this.cached?.key}|${this.search}|${until === undefined ? '' : countUntil(index.debugs, until)}`;
        if (request === this.latest && shown !== this.debugsShown) {
            this.debugsShown = shown;
            const lines = debugLines(document, index, this.search, until);
            this.debugs = { version: (this.debugs?.version ?? 0) + 1, index, lines };
            const { version } = this.debugs;
            // A list that stops at the cursor is read from its end
            const atEnd = until !== undefined;
            await this.panel.webview.postMessage({
                command: 'apexStackDebugs',
                list: { version, total: lines.length, atEnd },
            });
        }
        const note = data.frames.length
            ? levelHint(document.lineAt(0).text)
            : 'This line is not inside any code unit or method.';
        return { file, at: cursor + 1, data, note };
    }

    /** Indenting only moves lines, so the index of the old version serves the new one: no need to read the log again. */
    private carryOver({ filePath, before, after, noteLine, moved }: Rewritten): void {
        if (this.cached?.key !== `${filePath}:${before}`) {
            return;
        }
        const index = this.cached.index.then((built) => shiftIndex(built, noteLine, moved));
        this.cached = { key: `${filePath}:${after}`, index };
        index.catch(() => (this.cached = undefined));
        Logger.debug(`${path.basename(filePath)}: index kept, lines moved by ${moved}`, SOURCE);
    }

    /** Built once for each version of the file, on a worker thread so a large log does not block VS Code. */
    private async index(filePath: string, request: number): Promise<StackIndex> {
        const key = `${filePath}:${fileVersion(await fs.promises.stat(filePath))}`;
        if (this.cached?.key !== key) {
            if (request === this.latest) {
                await this.panel.webview.postMessage({ command: 'apexStackShow', view: { note: 'Reading the log…' } });
            }
            const started = Date.now();
            const script = path.join(__dirname, 'apexLogWorker.js');
            const index = runLogWorker<StackIndex>(
                script,
                { task: 'stack', filePath, wasm: indentModule() },
                WORKER_TIMEOUT_MS,
            )
                .catch(async (error) => {
                    Logger.warn(`Background thread failed, using the main one: ${String(error)}`, SOURCE);
                    return buildStackIndex(await fs.promises.readFile(filePath));
                })
                .then((built) => {
                    Logger.info(`${path.basename(filePath)}: indexed in ${Date.now() - started} ms`, SOURCE);
                    return built;
                });
            this.cached = { key, index };
            // A failure is tried again on the next cursor move
            index.catch(() => (this.cached = undefined));
        }
        return this.cached.index;
    }

    /** A page of the debug list, for the version of it the page knows. */
    private async sendRows(from: unknown, version: unknown): Promise<void> {
        const document = this.editor?.document;
        const list = this.debugs;
        if (!document || !list || version !== list.version || typeof from !== 'number') {
            return;
        }
        if (Number.isInteger(from) && from >= 0 && from < list.lines.length) {
            const items = debugRows(document, list.index, list.lines, from, ROWS_PER_PAGE);
            await this.panel.webview.postMessage({ command: 'apexStackRows', version, from, items });
        }
    }

    private async receive({ command, line, text, section, wholeLog, from, version }: Message): Promise<void> {
        if (command === 'ready') {
            // The app asks which component to show
            await this.panel.webview.postMessage({ command: 'setActiveComponent', component: 'apexStack' });
            return;
        }
        if (command === 'apexStackRows') {
            await this.sendRows(from, version);
            return;
        }
        if (command === 'apexStackScope') {
            const known = SCOPED_SECTIONS.find((name) => name === section);
            if (known) {
                this.scopes[known] = wholeLog === true;
                this.schedule();
            }
            return;
        }
        if (command === 'apexStackReady') {
            // Whatever was posted before the page listened is lost
            this.debugsShown = undefined;
            this.schedule();
            await this.panel.webview.postMessage({ command: 'apexStackShow', view: this.view });
            return;
        }
        if (command === 'apexStackSearch' && typeof text === 'string') {
            this.search = text.slice(0, MAX_SEARCH);
            this.schedule();
            return;
        }
        const document = this.editor?.document;
        if (
            !document ||
            typeof line !== 'number' ||
            !Number.isInteger(line) ||
            line < 0 ||
            line >= document.lineCount
        ) {
            return;
        }
        const viewColumn =
            vscode.window.visibleTextEditors.find((editor) => editor.document === document)?.viewColumn ??
            vscode.ViewColumn.One;
        if (command === 'apexStackOpen') {
            const selection = new vscode.Range(line, 0, line, 0);
            await vscode.commands.executeCommand('vscode.open', document.uri, { viewColumn, selection });
        } else if (command === 'apexStackSource' && this.cached) {
            const target = sourceTarget(document, await this.cached.index, line);
            if (target) {
                await openSource(target, viewColumn);
            }
        }
    }
}

/** Open the class or trigger a log row ran, from the workspace. */
async function openSource({ names, extension, method, line }: SourceTarget, viewColumn: vscode.ViewColumn) {
    for (const name of names) {
        // `name` is letters, digits and `_` only, so it is safe in the pattern
        const [uri] = await vscode.workspace.findFiles(`**/${name}.${extension}`, '**/node_modules/**', 1);
        if (!uri) {
            continue;
        }
        const source = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
        const target = line ? line - 1 : method ? declarationLine(source, method) : 0;
        const selection = new vscode.Range(target, 0, target, 0);
        await vscode.commands.executeCommand('vscode.open', uri, { viewColumn, selection });
        return;
    }
    vscode.window.showInformationMessage(
        `${names[names.length - 1]}.${extension} is not in this workspace. ` +
            'It may belong to a managed package, be declared in anonymous Apex, or not be retrieved yet.',
    );
}

/** Line (0 based) that declares the method, or the first line when it cannot be told. */
function declarationLine(source: string, method: string): number {
    const lines = source.split(/\r?\n/);
    const call = new RegExp(`\\b${method}\\s*\\(`, 'i');
    const declared = new RegExp(`\\b(public|private|global|protected|static|void)\\b.*${call.source}`, 'i');
    const found = lines.findIndex((text) => declared.test(text));
    return Math.max(0, found >= 0 ? found : lines.findIndex((text) => call.test(text)));
}

/** Method calls are only logged from FINE up; say so when this log was taken below that. */
function levelHint(header: string): string | undefined {
    const level = (category: string) => new RegExp(`${category},([A-Z]+)`).exec(header)?.[1] ?? '';
    const hints = [];
    if (['NONE', 'ERROR', 'WARN', 'INFO', 'DEBUG'].includes(level('APEX_CODE'))) {
        hints.push(`Apex Code is ${level('APEX_CODE')}: method calls are only logged at FINE or higher.`);
    }
    if (['NONE', 'ERROR', 'WARN'].includes(level('DB'))) {
        hints.push(`Database is ${level('DB')}: queries and DML are only logged at INFO or higher.`);
    }
    return hints.join(' ') || undefined;
}

function isLog(document: vscode.TextDocument): boolean {
    return (
        document.uri.scheme === 'file' &&
        /\.log$/i.test(document.uri.path) &&
        isApexLog(document.getText(new vscode.Range(0, 0, 20, 0)))
    );
}

export function registerLogStackPanel(context: vscode.ExtensionContext): void {
    let current: LogStackPanel | undefined;
    /** The user closed the panel: it stays closed until they ask for it again. */
    let dismissed = false;

    const open = (editor: vscode.TextEditor) => {
        const panel = vscode.window.createWebviewPanel(
            'salesforceApexStack',
            'Apex Stack Trace',
            { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
            {
                enableScripts: true,
                localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview')],
            },
        );
        current = new LogStackPanel(panel, context.extensionUri.fsPath, () => {
            current = undefined;
            dismissed = true;
        });
        current.follow(editor);
    };

    /** Open the panel along with a log. Not for a diff or another special editor. */
    const openWithLog = (editor: vscode.TextEditor | undefined) => {
        const enabled = vscode.workspace
            .getConfiguration('salesforceMultitools-3')
            .get('openApexStackAutomatically', true);
        const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
        if (
            enabled &&
            !current &&
            !dismissed &&
            editor &&
            input instanceof vscode.TabInputText &&
            isLog(editor.document)
        ) {
            open(editor);
        }
    };

    context.subscriptions.push(
        // Not each panel as it opens: the list would keep every closed one, with its index, until VS Code quits
        { dispose: () => current?.dispose() },
        vscode.window.onDidChangeActiveTextEditor(openWithLog),
        vscode.commands.registerCommand('salesforce-multitools-3.showApexStack', () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor || !isLog(editor.document)) {
                vscode.window.showInformationMessage('Open an Apex debug log (.log file) first.');
                return;
            }
            dismissed = false;
            if (current) {
                current.reveal();
                current.follow(editor);
            } else {
                open(editor);
            }
        }),
    );
    openWithLog(vscode.window.activeTextEditor);
}
