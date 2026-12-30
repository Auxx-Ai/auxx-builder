/**
 * Project folders on disk as the renderer sees them: the platform-neutral host on
 * `Platform.projectFolders`. Present only in the desktop app with a preload that has the bridge's
 * `projectFolders` group (`src/platform/desktop/project-folders-host.ts`); absent on the web and in
 * the Shopify embed, where Project settings shows Folders only for the project's folder hints,
 * read-only. Types only.
 *
 * The calls are the bridge's (`AuxxDesktopProjectFolders`, the contract), so the desktop host passes
 * them through; only `onChanged` is shared, one bridge subscription for every listener.
 */
import type { AuxxDesktopProjectFolders } from './desktop/bridge-types'

export type ProjectFolderHost = AuxxDesktopProjectFolders
