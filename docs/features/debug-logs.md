[← Back to Documentation Home](../index.md)

# Debug Logs

Command **Salesforce Multitool: Open Debug Logs** opens a webview panel (`DebugLogWebviewPanel`) with the React app
in `client/src/components/debugLogFetcher`.

## Capabilities

- List the latest 200 ApexLogs, filter by user (typeahead) and by size (above / below N bytes).
- Download a log into `<workspace>/.sfdx/_multi-tool/debug-logs/<org host>/<logId>.log` and open it; repeat opens use the
  cached copy.
- Method name column: the entry point (class.method, trigger, flow) parsed from the first 10 KB of the body (50 KB when
  the log is already stored). Lookups are LRU-cached and limited to 5 concurrent requests.
- Delete one log, all logs, or all logs of one user (pages through every match, 200 per request). Bulk delete also
  removes the cached local copies. The webview asks for confirmation first.
- Start / stop logging (TraceFlag) for a user, with a **debug level picker**.

## Indented logs

Opening an Apex `.log` file in a Salesforce project highlights debug statements, entries, queries, DML, flows and
errors. The file is not changed until you press **Indent Apex Log** (editor title button), which rewrites it with one
space of indent per code unit, method, query and DML block, so blocks fold, and adds a second line saying it is indented.

- Only leading spaces and that one line are added.
- **Unindent Apex Log** removes both and restores the original text exactly. Do this before using Apex Replay
  Debugger, which may not read an indented log.
- Setting `salesforceMultitools-3.indentDebugLogs` (on by default) switches the feature. Off: opened logs are not
  highlighted and the buttons are hidden; the two commands still work from the command palette.
- Which blocks appear depends on the debug level: method entries need Apex Code `FINE` or higher.
- Blocks fold in the editor. VS Code keeps only 5,000 foldable blocks in a file by default, too few for a large log,
  so the extension raises that for Apex logs (`editor.foldingMaximumRegions`). VS Code still limits highlighting and
  folding above 20 MB or 300,000 lines.
- Indenting, and reading the log for the stack trace panel, run in a worker thread. Setting `salesforceMultitools-3.indentMethod` picks the engine: `wasm` (default;
  `wasm/indent.c`, built with `scripts/dev/build-wasm.sh`, the built file is committed) or `javascript`
  (`apexLogFormatter.ts`, also used if WASM cannot be loaded). Change both together: `apexLogWasm.test.ts` compares
  them. Every build checks that the
  `.wasm` matches its source: a development build rebuilds it, a production build fails.

## Stack trace of a log line

Opening an Apex log opens a panel beside it (setting `salesforceMultitools-3.openApexStackAutomatically`, on by
default; once closed it stays closed until **Show Apex Stack Trace**, in the editor title or right-click menu) with the blocks around the
cursor line, outermost first. It follows the cursor; a row jumps to its line. Method rows need Apex Code `FINE` or
higher, and the panel says so when the log was taken below that. It works on indented and unindented logs and does not
change the file.

The divider below the call stack drags to give it more or less height. Below it (each opens on click):

- **Errors**: exceptions, fatal errors, flow and validation failures.
- Each list below has **To line** / **All** in its header: up to the cursor line, or the whole log (rows after the
  cursor are dimmed). Errors and debug statements start on **All**, the others on **To line**.
- **Repeated queries**: the same query run more than once up to the cursor, usually a query inside a loop.
- **SOQL queries** (with rows returned) and **DML statements**. Needs Database `INFO` or higher.
- **Debug statements**, all of them (the list scrolls), with a search over the whole message. Click one
  to jump to it.
- **Governor limits** that were used: the total from the log's limit summary and, with Apex Profiling `FINE` or higher,
  the count at the cursor line. Savepoints and rollbacks count as DML statements, so that number can exceed the list.

The other lists show at most 100 entries. **`{ }`** on a row opens the source from the workspace: a method or trigger row at its
declaration, any other row at its Apex line in the class that was running. Anonymous Apex has no file. The source may
have changed since the log was written.

The log is indexed once per file version on the worker thread (`apexLogStack.ts`: start, end and parent of each block,
about 0.2 s for 20 MB); each cursor move is then a binary search.

## Debug level when starting logging

The picker next to the start button lists **"Default (Multitools)"** plus the org's existing `DebugLevel` records
(label shown, developer name as tooltip). The selection is remembered in webview state across sessions; a saved level
that no longer exists falls back to the default.

Flow: `LogToolbar` → `useDebugLevels` / `useTraceFlags.start(user, level)` → `api.startTraceFlag(userId, debugLevelId?)`
→ `POST /api/traceFlags/start` → `DebugLogService.createTraceFlag(userId, debugLevelId?)`.

- `GET /api/debugLevels` → `DebugLogService.listDebugLevels()` (tooling query, max 200, ordered by label; the managed
  default level is excluded).
- `debugLevelId` is optional; absent / `null` / `''` means the managed default level, which is found or created
  (`SF_Multitools_Debug_v2`). A malformed id is a `BAD_REQUEST` and never reaches Salesforce.
- Active flags report their level: `searchUsers` selects `DebugLevel.DeveloperName` and returns `TraceFlagDebugLevel`;
  the UI shows it in the toolbar and the user dropdown.
- Rejected on purpose: starting logging for a user that already has an active flag.

Verified against a real developer org (flag created with the chosen level, correct user, `USER_DEBUG`, 60 min, reported
back by the service, cleaned up) using `scripts/dev/org-check.js`. Not yet seen end to end in a real VS Code window.

## Where things live

| Concern              | File                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------- |
| Routes + validation  | `src/rpc/routes.ts`                                                                          |
| Org operations       | `src/services/debugLogService.ts`                                                            |
| Streaming log bodies | `src/services/logBodyClient.ts`                                                              |
| Local cache          | `src/services/logStorage.ts`                                                                 |
| Log parsing          | `src/services/apexLogParser.ts`                                                              |
| Indented logs        | `src/features/debugLogs/indentedLogView.ts`, `src/services/apexLogFormatter.ts`, `syntaxes/` |
| UI                   | `client/src/components/debugLogFetcher/`                                                     |
| API client + types   | `client/src/api/`                                                                            |
