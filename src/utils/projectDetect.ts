/**
 * Files whose presence in the workspace root marks a Salesforce project (path segments below the root).
 * `sfdx-project.json` is what defines a project. The org config files are listed too, because a project can be
 * opened without `sfdx-project.json` next to them (for example a sub-folder with its own `.sf` config).
 */
export const PROJECT_MARKER_FILES: ReadonlyArray<readonly string[]> = [
    ['sfdx-project.json'],
    ['.sf', 'config.json'],
    ['.sfdx', 'sfdx-config.json'],
];

/** True when the workspace root holds any project marker. `exists` gets the path segments below the root. */
export async function isSalesforceProject(exists: (segments: readonly string[]) => Promise<boolean>): Promise<boolean> {
    const results = await Promise.all(PROJECT_MARKER_FILES.map((segments) => exists(segments).catch(() => false)));
    return results.some(Boolean);
}
