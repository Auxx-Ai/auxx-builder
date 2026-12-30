/**
 * Where a set's members may live (agent documents plan; owner decision 5 of October 15): an
 * organization set accepts only documents of its organization; a local set accepts both local and
 * organization documents. Moving a local set to an organization offers Move members to organization
 * (`CloudDocuments.moveToOrganization` with `members: 'move'`). Pure.
 *
 * "Place" is the organization a library entry is the working copy of (`LibraryEntry.cloud`), or
 * null for a local document. A member the library does not have (deleted, on another device, not
 * downloaded yet) is not checked: nothing tells where it is.
 */

/** A member as the rule needs it: its name and its place (null: on this device). */
export interface SetMemberPlace {
  documentId: string
  name: string
  /** The organization it belongs to; null: a local document. */
  orgId: string | null
}

/**
 * Why a set of place `setOrgId` (null: a local set) cannot take `members`, or null when it can.
 */
export function setMembershipRefusal(
  setOrgId: string | null,
  members: readonly SetMemberPlace[],
): string | null {
  if (setOrgId === null) return null
  const outside = members.filter((member) => member.orgId !== setOrgId)
  if (!outside.length) return null
  const names = outside.map((member) => `“${member.name}”`).join(', ')
  const local = outside.every((member) => member.orgId === null)
  return local
    ? `A workspace project holds only documents of its workspace, and ${names} ${outside.length === 1 ? 'is' : 'are'} on this device. Move ${outside.length === 1 ? 'it' : 'them'} to the workspace first.`
    : `A workspace project holds only documents of its workspace, and ${names} ${outside.length === 1 ? 'is' : 'are'} not in it.`
}

/**
 * The members a local set would have to take along to move to organization `orgId`: those on
 * this device (`local`) and those of another organization (`elsewhere`, which cannot move).
 */
export function membersOutsideOrganization(
  orgId: string,
  members: readonly SetMemberPlace[],
): { local: SetMemberPlace[]; elsewhere: SetMemberPlace[] } {
  return {
    local: members.filter((member) => member.orgId === null),
    elsewhere: members.filter((member) => member.orgId !== null && member.orgId !== orgId),
  }
}

/**
 * `Error.name` of the refusal to move a local set to an organization while some of its members are
 * on this device (agent documents plan; owner decision 5 of October 15): an organization set holds
 * only its organization's documents. The error carries `members` (`{ id, kind, name }`); the
 * library offers Move members to organization, which moves them with the set
 * (`moveToOrganization(…, { members: 'move' })`).
 */
export const SET_MEMBERS_ON_DEVICE_ERROR = 'SetMembersOnDevice'

/** A member a set would take along to its organization. */
export interface SetMemberOnDevice {
  id: string
  /** `project`: a board's clips show sheet files its register holds. */
  kind: 'pdf' | 'design' | 'estimate' | 'board' | 'project'
  name: string
}

/** How a refusal names a source: a PDF by its name, a project as its sheets. */
const sourceOnDeviceName = (source: Pick<SetMemberOnDevice, 'kind' | 'name'>): string =>
  source.kind === 'project' ? `the sheets of project “${source.name}”` : `“${source.name}”`

/**
 * A board's sources only on this device in words, with the verb: "the PDF “A”, which is", "the
 * sheets of project “P”, which are", "2 PDFs, “A”, “B”, which are" (a project's sheet files are
 * offered as its project).
 */
export function boardSourcesPhrase(sources: readonly Pick<SetMemberOnDevice, 'kind' | 'name'>[]) {
  const names = sources.map(sourceOnDeviceName).join(', ')
  if (sources.length === 1)
    return sources[0]!.kind === 'project' ? `${names}, which are` : `the PDF ${names}, which is`
  const pdfs = sources.every((source) => source.kind !== 'project')
  return `${sources.length} ${pdfs ? 'PDFs' : 'sources'}, ${names}, which are`
}

/** The members of the refusal `SET_MEMBERS_ON_DEVICE_ERROR`, or null for another error. */
export function setMembersOnDevice(error: unknown): readonly SetMemberOnDevice[] | null {
  if (!(error instanceof Error) || error.name !== SET_MEMBERS_ON_DEVICE_ERROR) return null
  const members = (error as Error & { members?: unknown }).members
  return Array.isArray(members) ? (members as SetMemberOnDevice[]) : []
}

/**
 * `Error.name` of the refusal to move a detail board to an organization while PDFs its clips show
 * are only on this device (owner answer Q5). The error carries `pdfs` (`{ id, kind: 'pdf', name
 * }`); Move to organization offers to move them along in the same step (`moveToOrganization(…, {
 * sources: 'move' })`) or the board alone (`sources: 'skip'`), whose clips then show "Source PDF
 * not in the cloud" to everyone else.
 */
export const BOARD_SOURCES_ON_DEVICE_ERROR = 'BoardSourcesOnDevice'

/** The refusal `BOARD_SOURCES_ON_DEVICE_ERROR` for `pdfs`. */
export function boardSourcesOnDeviceError(pdfs: readonly SetMemberOnDevice[]): Error {
  const error = new Error(
    `This board shows ${boardSourcesPhrase(pdfs)} only on this device.`,
  ) as Error & { pdfs?: readonly SetMemberOnDevice[] }
  error.name = BOARD_SOURCES_ON_DEVICE_ERROR
  error.pdfs = pdfs
  return error
}

/** The PDFs of the refusal `BOARD_SOURCES_ON_DEVICE_ERROR`, or null for another error. */
export function boardSourcesOnDevice(error: unknown): readonly SetMemberOnDevice[] | null {
  if (!(error instanceof Error) || error.name !== BOARD_SOURCES_ON_DEVICE_ERROR) return null
  const pdfs = (error as Error & { pdfs?: unknown }).pdfs
  return Array.isArray(pdfs) ? (pdfs as SetMemberOnDevice[]) : []
}
