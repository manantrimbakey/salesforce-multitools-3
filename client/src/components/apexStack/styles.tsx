import GlobalStyles from '@mui/material/GlobalStyles';

/**
 * Plain class names rather than `sx` per row: hundreds of rows are redrawn on every cursor move. Colors come straight
 * from the VS Code theme.
 */
const STYLES = `
    .stack-root { display: flex; flex-direction: column; height: 100%; font-size: var(--vscode-font-size); }
    .stack-root header { flex: none; display: flex; justify-content: space-between; gap: 8px; padding: 8px 12px;
        border-bottom: 1px solid var(--vscode-panel-border); }
    .stack-file { font-weight: 600; }
    .stack-file, .stack-where, .stack-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .stack-where { flex: none; color: var(--vscode-descriptionForeground); }
    .stack-note { margin: 10px 12px; color: var(--vscode-descriptionForeground); }
    .stack-content { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    .stack-path { flex: none; height: 40%; overflow: auto; }
    .stack-title { padding: 10px 12px 4px; font-size: 11px; font-weight: 600; letter-spacing: 0.04em;
        text-transform: uppercase; color: var(--vscode-descriptionForeground); }
    .stack-path .stack-title { position: sticky; top: 0; background: var(--vscode-editor-background); }
    .stack-divider { flex: none; height: 5px; cursor: row-resize; touch-action: none;
        border-top: 1px solid var(--vscode-panel-border); }
    .stack-divider:hover, .stack-divider:focus-visible, .stack-divider:active { outline: none;
        background: var(--vscode-sash-hoverBorder, var(--vscode-focusBorder)); }
    .stack-lower { flex: 1; min-height: 0; overflow: auto; padding-bottom: 12px; }
    .stack-section + .stack-section { border-top: 1px solid var(--vscode-panel-border); margin-top: 8px; }
    .stack-head { display: flex; align-items: center; padding-right: 12px; }
    .stack-root button { display: flex; align-items: center; gap: 8px; height: 24px; border: 0; padding: 0 12px;
        background: none; color: var(--vscode-foreground); font: inherit; text-align: left; cursor: pointer; }
    .stack-root button:hover { background: var(--vscode-list-hoverBackground); }
    .stack-root button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
    .stack-head > button.stack-title { flex: 1; min-width: 0; height: auto; gap: 4px; font-size: 11px;
        font-weight: 600; color: var(--vscode-descriptionForeground); }
    .stack-count { margin-left: 6px; padding: 0 7px; border-radius: 8px; background: var(--vscode-badge-background);
        color: var(--vscode-badge-foreground); }
    .stack-count.bad { background: var(--vscode-errorForeground); color: var(--vscode-editor-background); }
    .stack-root .stack-scope button { height: 18px; padding: 0 8px; font-size: 10px; justify-content: center;
        border: 1px solid var(--vscode-panel-border); }
    .stack-scope { display: inline-flex; }
    .stack-root .stack-scope button[aria-pressed="true"] { background: var(--vscode-button-background);
        border-color: var(--vscode-button-background); color: var(--vscode-button-foreground); }
    .stack-row { display: flex; align-items: stretch; height: 24px; }
    .stack-root .stack-row > button:first-of-type { flex: 1; min-width: 0; }
    .stack-root .stack-row > button.stack-code { padding: 0 8px; color: var(--vscode-textLink-foreground); }
    .stack-row.current { background: var(--vscode-list-inactiveSelectionBackground);
        box-shadow: inset 2px 0 var(--vscode-focusBorder); }
    .stack-row.later { opacity: 0.55; }
    .stack-guide { flex: none; align-self: stretch; width: 6px;
        border-left: 1px solid var(--vscode-tree-indentGuidesStroke); }
    .stack-number { flex: none; min-width: 3ch; text-align: right; color: var(--vscode-descriptionForeground); }
    .stack-tag { flex: none; width: 6ch; font-size: 10px; font-weight: 600; text-transform: uppercase; }
    .stack-name { flex: 1; font-family: var(--vscode-editor-font-family); }
    .stack-search { box-sizing: border-box; width: calc(100% - 24px); margin: 2px 12px 4px; padding: 3px 6px;
        font: inherit; color: var(--vscode-input-foreground); background: var(--vscode-input-background);
        border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); }
    .stack-debugs { max-height: 45vh; overflow: auto; }
    .stack-root .stack-repeat { width: 100%; }
    .stack-limit { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; padding: 3px 12px; }
    .stack-limit meter { grid-column: 1 / -1; width: 100%; height: 6px; }
`;

export default function StackStyles() {
    return <GlobalStyles styles={STYLES} />;
}
