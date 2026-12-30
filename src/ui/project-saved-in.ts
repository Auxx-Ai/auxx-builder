/**
 * Where a new project is saved: the **Saved in** choice of New project, remembered per person (the
 * preference `saving.newProjectPlace`, synced to the account when signed in). The first time it is
 * the person's own workspace (Personal) when signed in, else this device. A project made from
 * documents goes where they are: into their one workspace when every one is there, else on this
 * device, so making a project never moves the person's local documents (the location chip's Move…
 * does, with its dialog). Pure; the row is `useProjectSavedIn` (`store-in-row.tsx`).
 *
 * The window's active workspace: in a team workspace a new project starts there when the person can
 * create one in it; in Personal the remembered place counts only when it is Personal or this
 * device, so a project made in Personal never starts in a team workspace left behind.
 */
import { PERSONAL_WORKSPACE } from '../shell/active-workspace'

/** The remembered value for this device (`saving.newProjectPlace`). */
export const SAVED_IN_DEVICE = 'device'

/** A workspace the person can create a project in. */
export interface SavedInWorkspace {
  id: string
  personal: boolean
}

export interface NewProjectPlaceInput {
  /** `saving.newProjectPlace`: `'device'`, a workspace id, or null (no project made yet). */
  remembered: string | null
  /** The workspaces where the person can create a project (writable, not lapsed). */
  workspaces: readonly SavedInWorkspace[]
  signedIn: boolean
  /** A project made from documents: each one's workspace, null for one on this device. */
  documents?: readonly (string | null)[]
  /**
   * The window's active workspace (`PERSONAL_WORKSPACE` or a team workspace's organization id);
   * absent: every workspace counts, as before the switcher.
   */
  active?: string
}

/** The workspace id a new project is saved in by default, or null for this device. */
export function newProjectPlace(input: NewProjectPlaceInput): string | null {
  const offered = (id: string | null | undefined) =>
    !!id && input.workspaces.some((workspace) => workspace.id === id)
  if (input.documents?.length) {
    const [first] = input.documents
    return input.documents.every((orgId) => orgId === first) && offered(first) ? first! : null
  }
  const { active } = input
  // A team workspace: there, when the person can create a project in it.
  if (active !== undefined && active !== PERSONAL_WORKSPACE && offered(active)) return active
  const inPersonal = active !== undefined
  const personal = (id: string | null) =>
    input.workspaces.some((workspace) => workspace.id === id && workspace.personal)
  if (input.remembered === SAVED_IN_DEVICE) return null
  if (offered(input.remembered) && (!inPersonal || personal(input.remembered)))
    return input.remembered
  if (!input.signedIn) return null
  const first =
    input.workspaces.find((w) => w.personal) ?? (inPersonal ? null : input.workspaces[0])
  return first?.id ?? null
}

/** The value remembered after a project was made in `orgId` (null: this device). */
export const rememberedPlace = (orgId: string | null): string => orgId ?? SAVED_IN_DEVICE
