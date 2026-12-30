/**
 * The apps' documents put aside on a workspace switch. The shell puts aside its project, split and
 * route (`workspace-landing.ts`); each app puts aside its own open documents of the workspace left
 * and brings back, in the background, those it put aside for the workspace the window comes back
 * to:
 *
 * - **Which workspace a document is in** comes from the library's listing (`workspaceResolver`):
 *   a document on this device or of the personal organization is Personal's (WS2), a cloud
 *   document of a team its organization's. A document the listing does not name, or whose
 *   organization is not known yet (signed out, not listed), is kept: nothing is closed on a guess
 *   (`entryInWorkspace`).
 * - **One memory per app, per workspace** (`createWorkspaceAside`): each document is remembered
 *   under its own workspace (not the one left, which can differ for a document opened while the
 *   window was elsewhere), at most once, so a document put aside by project mode and by a switch is
 *   never brought back twice or in the wrong workspace. In memory only: a reload forgets it, as
 *   project mode's put-aside documents (open point of the plan).
 * - **Not on a move** (WS15): `putsAside` (`workspace-landing.ts`) says a switch with reason
 *   `moved` puts nothing aside; every listener asks it first.
 * - **Sessions kept** (`keepsSessionsAside`): an app that can keep a document's session open
 *   without its tab (the PDF app) keeps it on an ordinary switch, so its undo history survives
 *   (WS3) and its autosave keeps running (WS11); not when signed out or when the workspace was
 *   lost (WS7, WS16), where the document can no longer sync and is saved and closed.
 * - **Signing out and a workspace lost** (WS7, WS16): the listings are emptied before the switch
 *   runs, so a switch for those reasons resolves documents by the personal organizations last
 *   known (`switchWorkspaceResolver`): a team's document leaves even then. And the workspaces
 *   that are no longer the person's are announced (`onWorkspacesGone`, from the session in
 *   `workspace-switcher.ts`), also when the window is in Personal already and no switch runs: each
 *   app drops what it put aside for them and closes the sessions it kept for them.
 *
 * Kind-neutral and design-free (the PDF chunk imports it); no React.
 */
import {
  isForcedSwitch,
  knownPersonalOrganizationIds,
  PERSONAL_WORKSPACE,
  type WorkspaceId,
  type WorkspaceLink,
  type WorkspaceSwitch,
  workspaceOfEntry,
} from './active-workspace'

export { putsAside } from './workspace-landing'

/**
 * Whether the documents put aside on `change` keep their sessions (undo, autosave) while their
 * tabs are gone: every switch but signing out and a workspace lost, whose documents cannot sync.
 */
export const keepsSessionsAside = (change: Pick<WorkspaceSwitch, 'reason'>): boolean =>
  change.reason !== 'signed-out' && change.reason !== 'lost'

/** One open document of an app: its kind as the app names it (`pdf`, `board`, `estimate`, …). */
export interface AsideDocument<Kind extends string = string> {
  kind: Kind
  id: string
}

/** A library row as this module reads it. */
export interface WorkspaceEntry {
  id: string
  cloud?: WorkspaceLink
}

/**
 * The workspace of a library document by id, from the rows `entries`: null for an id the rows do
 * not name or a cloud document whose organization is not known (`personalIds` null).
 */
export function workspaceResolver(
  entries: readonly WorkspaceEntry[],
  personalIds: ReadonlySet<string> | null,
): (id: string) => WorkspaceId | null {
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  return (id) => {
    const entry = byId.get(id)
    return entry ? workspaceOfEntry(entry, personalIds) : null
  }
}

/**
 * The resolver for the documents of switch `change` (`workspaceResolver`). Signing out or losing
 * a workspace (`isForcedSwitch`) may come with `personalIds` already null (the listings emptied),
 * which would keep every team document open: those switches read the personal organizations
 * last known in the page (`known`, `knownPersonalOrganizationIds`) and send every cloud document
 * of another organization to its organization, so it leaves. Without any known, every cloud
 * document leaves (signed out, none of them can sync).
 */
export function switchWorkspaceResolver(
  entries: readonly WorkspaceEntry[],
  personalIds: ReadonlySet<string> | null,
  change: Pick<WorkspaceSwitch, 'reason'>,
  known: ReadonlySet<string> | null = knownPersonalOrganizationIds(),
): (id: string) => WorkspaceId | null {
  if (!isForcedSwitch(change.reason)) return workspaceResolver(entries, personalIds)
  const personal = personalIds ?? known
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  return (id) => {
    const entry = byId.get(id)
    if (!entry) return null
    if (!entry.cloud) return PERSONAL_WORKSPACE
    return personal?.has(entry.cloud.orgId) ? PERSONAL_WORKSPACE : entry.cloud.orgId
  }
}

/** Whether document `id` stays shown in workspace `to` (unknown: kept, `entryInWorkspace`). */
export function staysIn(
  id: string,
  to: WorkspaceId,
  workspaceOf: (id: string) => WorkspaceId | null,
): boolean {
  const workspace = workspaceOf(id)
  return workspace === null || workspace === to
}

/**
 * The documents of `open` that leave on a switch to `to`, each with its own workspace; the rest
 * (in `to`, or of an unknown workspace) stay.
 */
export function documentsLeaving<Kind extends string>(
  open: readonly AsideDocument<Kind>[],
  to: WorkspaceId,
  workspaceOf: (document: AsideDocument<Kind>) => WorkspaceId | null,
): { document: AsideDocument<Kind>; workspace: WorkspaceId }[] {
  const leaving: { document: AsideDocument<Kind>; workspace: WorkspaceId }[] = []
  for (const document of open) {
    const workspace = workspaceOf(document)
    if (workspace !== null && workspace !== to) leaving.push({ document, workspace })
  }
  return leaving
}

/** An app's documents put aside, per workspace (see the module comment). */
export interface WorkspaceAside<Kind extends string = string> {
  /** Puts `documents` aside under `workspace`; one already put aside elsewhere moves here. */
  put(workspace: WorkspaceId, documents: readonly AsideDocument<Kind>[]): void
  /** The documents put aside under `workspace`, forgotten once taken, in the order put aside. */
  take(workspace: WorkspaceId): AsideDocument<Kind>[]
  /** The documents put aside under `workspace`, kept. */
  list(workspace: WorkspaceId): readonly AsideDocument<Kind>[]
  /** The workspace `document` is put aside under, or null. */
  workspaceOf(document: AsideDocument<Kind>): WorkspaceId | null
  /** Forgets `document` (opened again some other way, closed for good). */
  forget(document: AsideDocument<Kind>): void
  /** Every document put aside, in any workspace. */
  all(): AsideDocument<Kind>[]
  clear(): void
}

const keyOf = (document: AsideDocument) => `${document.kind}\u0000${document.id}`

export function createWorkspaceAside<Kind extends string = string>(): WorkspaceAside<Kind> {
  const byWorkspace = new Map<WorkspaceId, AsideDocument<Kind>[]>()
  const where = new Map<string, WorkspaceId>()
  const forget = (document: AsideDocument<Kind>) => {
    const key = keyOf(document)
    const workspace = where.get(key)
    if (workspace === undefined) return
    where.delete(key)
    const rest = (byWorkspace.get(workspace) ?? []).filter((item) => keyOf(item) !== key)
    if (rest.length) byWorkspace.set(workspace, rest)
    else byWorkspace.delete(workspace)
  }
  return {
    put(workspace, documents) {
      for (const document of documents) {
        forget(document)
        const copy = { kind: document.kind, id: document.id }
        byWorkspace.set(workspace, [...(byWorkspace.get(workspace) ?? []), copy])
        where.set(keyOf(copy), workspace)
      }
    },
    take(workspace) {
      const documents = byWorkspace.get(workspace) ?? []
      byWorkspace.delete(workspace)
      for (const document of documents) where.delete(keyOf(document))
      return documents
    },
    list: (workspace) => byWorkspace.get(workspace) ?? [],
    workspaceOf: (document) => where.get(keyOf(document)) ?? null,
    forget,
    all: () => [...byWorkspace.values()].flat(),
    clear() {
      byWorkspace.clear()
      where.clear()
    },
  }
}

// ── Workspaces gone (WS7, WS16) ─────────────────────────────────────────────────────────────

/**
 * Workspaces that are no longer the person's: every team workspace when signed out
 * (`signedOut`), else the ones in `workspaces` (removed from them, or deleted).
 */
export interface WorkspacesGone {
  signedOut: boolean
  workspaces: readonly WorkspaceId[]
}

/** Whether workspace `id` is among `gone` (Personal never is). */
export const isGoneWorkspace = (gone: WorkspacesGone, id: WorkspaceId): boolean =>
  id !== PERSONAL_WORKSPACE && (gone.signedOut || gone.workspaces.includes(id))

const goneListeners = new Set<(gone: WorkspacesGone) => void>()

/**
 * Told when workspaces stop being the person's (the session, `startWorkspaceSession`), after the
 * window left the active one if it was among them; returns the unregister.
 */
export function onWorkspacesGone(listener: (gone: WorkspacesGone) => void): () => void {
  goneListeners.add(listener)
  return () => goneListeners.delete(listener)
}

/** Tells the `onWorkspacesGone` listeners (the session's edges). */
export function notifyWorkspacesGone(gone: WorkspacesGone): void {
  for (const listener of [...goneListeners]) {
    try {
      listener(gone)
    } catch (error) {
      console.error(error)
    }
  }
}

/**
 * Forgets what `aside` put aside for the workspaces `gone`; returns the documents forgotten (the
 * app closes the sessions it kept for them).
 */
export function forgetGoneWorkspaces<Kind extends string>(
  aside: WorkspaceAside<Kind>,
  gone: WorkspacesGone,
): AsideDocument<Kind>[] {
  const forgotten: AsideDocument<Kind>[] = []
  for (const document of aside.all()) {
    const workspace = aside.workspaceOf(document)
    if (workspace !== null && isGoneWorkspace(gone, workspace)) {
      aside.forget(document)
      forgotten.push(document)
    }
  }
  return forgotten
}
