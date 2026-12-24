import { randomBytes } from 'crypto';
import * as fs from 'fs';
import { addIndentNote, indentBytes, removeIndentNote, unindentBytes } from './apexLogFormatter';

export type RewriteMode = 'indent' | 'unindent';

export interface RewriteResult {
    /** The rewritten log, waiting to replace the original. Missing when nothing has to change. */
    tempPath?: string;
    /** Whether the log is indented once `tempPath` (if any) is in place. */
    indented: boolean;
}

/** Write the indented / unindented log next to the original, which is not touched. */
export async function prepareRewrite(
    filePath: string,
    mode: RewriteMode,
    transform: (log: Buffer) => Buffer = mode === 'indent' ? indentBytes : unindentBytes,
): Promise<RewriteResult> {
    const bytes = await fs.promises.readFile(filePath);
    const changed = transform(bytes);
    const result = mode === 'indent' ? addIndentNote(changed) : removeIndentNote(changed);
    if (result === bytes) {
        return { indented: mode === 'indent' };
    }
    const tempPath = `${filePath}.${randomBytes(6).toString('hex')}.tmp`;
    try {
        const { mode: permissions } = await fs.promises.stat(filePath);
        await fs.promises.writeFile(tempPath, result, { mode: permissions });
    } catch (error) {
        await fs.promises.rm(tempPath, { force: true }).catch(() => undefined);
        throw error;
    }
    return { tempPath, indented: mode === 'indent' };
}
