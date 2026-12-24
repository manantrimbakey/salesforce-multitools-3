import { randomBytes } from 'crypto';
import * as fs from 'fs';
import { indentBytes, isIndentedBytes, unindentBytes } from './apexLogFormatter';

export type RewriteMode = 'indent' | 'unindent';

export interface RewriteResult {
    /** The rewritten log, waiting to replace the original. Missing when nothing has to change. */
    tempPath?: string;
    /** Whether the log is indented once `tempPath` (if any) is in place. */
    indented: boolean;
}

/** Write the indented / unindented log next to the original, which is not touched. */
export async function prepareRewrite(filePath: string, mode: RewriteMode): Promise<RewriteResult> {
    const bytes = await fs.promises.readFile(filePath);
    const result = (mode === 'indent' ? indentBytes : unindentBytes)(bytes);
    if (result === bytes) {
        return { indented: isIndentedBytes(bytes) };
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
