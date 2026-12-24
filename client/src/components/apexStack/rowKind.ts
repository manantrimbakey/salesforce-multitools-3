/** Short kind shown before the name of a row, and the theme color it takes. */
export function rowKind(event: string): [tag: string, color: string] {
    if (/EXCEPTION|FATAL|ERROR|VALIDATION_FAIL/.test(event)) return ['error', 'var(--vscode-errorForeground)'];
    if (/^SO[QS]L/.test(event)) return [event.slice(0, 4), 'var(--vscode-charts-green)'];
    if (event.startsWith('DML')) return ['dml', 'var(--vscode-charts-orange)'];
    if (event === 'USER_DEBUG') return ['debug', 'var(--vscode-charts-yellow)'];
    if (event === 'VARIABLE_ASSIGNMENT') return ['set', 'var(--vscode-charts-red)'];
    if (event === 'VARIABLE_SCOPE_BEGIN') return ['var', 'var(--vscode-charts-red)'];
    const other = 'var(--vscode-charts-foreground)';
    if (event === 'HEAP_ALLOCATE') return ['heap', other];
    if (event === 'STATEMENT_EXECUTE') return ['stmt', other];
    if (event === 'LIMIT_USAGE') return ['limit', other];
    if (event.startsWith('CODE_UNIT')) return ['unit', 'var(--vscode-charts-purple)'];
    if (event.startsWith('EXECUTION')) return ['run', 'var(--vscode-charts-purple)'];
    if (event.includes('CONSTRUCTOR')) return ['new', 'var(--vscode-charts-blue)'];
    if (event.includes('METHOD')) return ['method', 'var(--vscode-charts-blue)'];
    if (event.startsWith('FLOW') || event.startsWith('WF_')) return ['flow', other];
    return ['event', other];
}
