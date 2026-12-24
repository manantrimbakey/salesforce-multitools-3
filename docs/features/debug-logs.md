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
- VS Code limits highlighting and folding in very large files.
- Indenting runs in a worker thread. Setting `salesforceMultitools-3.indentMethod` picks the engine: `wasm` (default;
  `wasm/indent.c`, built with `scripts/dev/build-wasm.sh`, the built file is committed) or `javascript`
  (`apexLogFormatter.ts`, also used if WASM cannot be loaded). Change both together: `apexLogWasm.test.ts` compares
  them. Every build checks that the
  `.wasm` matches its source: a development build rebuilds it, a production build fails.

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
