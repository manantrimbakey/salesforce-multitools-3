[← Back to Documentation Home](../index.md)

# Last Modified Details

The Last Modified Details feature allows Salesforce developers to track who last modified components and when, directly within VS Code.

## Feature Navigation

- [Component File Switcher](./component-file-switcher.md)
- **Last Modified Details** (current page)
- [Salesforce Connection Management](./connection-management.md)

## Overview

The Last Modified Details feature provides important metadata about when Salesforce components were last modified and by whom. This information is displayed directly in VS Code through CodeLens, helping developers understand the history of the components they're working with.

## Key Features

- **CodeLens Integration**: Shows last modified information directly above component files
- **User Attribution**: Displays which user last modified the component
- **Timestamp Information**: Shows when the component was last changed
- **Automatic Refresh**: Information is automatically refreshed at configurable intervals

## Supported files

| Files                                                                                                                        | What is shown                                           |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Apex classes, triggers, Visualforce pages and components, LWC, Aura, custom objects                                          | Who last changed the item                               |
| Object fields, validation rules, record types, list views, web links, field sets and other object children                   | Who last changed that one item                          |
| Flows, permission sets, profiles, layouts, Lightning pages, apps, tabs, custom metadata records and other `*-meta.xml` files | Who last changed the item                               |
| Static resources (the resource file or any file inside its folder), email templates, documents, content assets               | Who last changed the item                               |
| Reports and dashboards                                                                                                       | Who last changed the item (looked up in its folder)     |
| Workflow, sharing, assignment, auto-response, escalation and matching rule files, custom labels                              | The newest change among the rules or labels in the file |

A file is recognized by its folder and suffix, as in a Salesforce project (`flows/My_Flow.flow-meta.xml`).

Custom metadata records have no "last modified" fields. The date shown is the record's system timestamp
(`SystemModstamp`), which Salesforce itself can also move, for example during an upgrade.

## When there is nothing to show

The status bar says "No last modified info"; hover it for the reason:

- **Not found in this org**: not deployed yet, deleted or renamed.
- **No last modified date**: Salesforce records none, for example standard objects and fields, settings, translations, or a
  rule file without rules.

## Limits

- Apart from Apex, LWC, Aura and custom objects, your org user needs the "Modify Metadata Through Metadata API
  Functions" or "Modify All Data" permission.
- Nothing is shown for images and other binary files, which VS Code does not open as text. Open the `-meta.xml` file
  next to them instead.
- Not covered: bundle types other than LWC, Aura and static resources (such as Experience and digital experience
  bundles), and files that hold a child of a non-object type (such as bot versions).

## When the org is asked

When you open a file, when you save it, when the window gets focus again, and on the refresh interval (15 seconds).
Requests made at the same moment share one call. One request is one API call for most files; a workflow file takes
three, and a custom metadata record two the first time and after a change.

## Configuration

`salesforceMultitools-3.lastModifiedAutoRefreshInterval`: seconds between refreshes, default 15, `0` turns it off.
Refreshing pauses while the window is not focused.

## Related Features

- [Component File Switcher](./component-file-switcher.md): Navigate between related Salesforce component files
- [Salesforce Connection Management](./connection-management.md): Manage Salesforce org connections

---

[← Back to Documentation Home](../index.md)
