/**
 * Joining a workspace project: what a save of a project in a workspace adds (members, cost books,
 * guides in use) that must move to that workspace in the same action, and what a board of the
 * project shows that is only on this device. Pure: `CloudDocumentsHost` reads the library and moves
 * them.
 */
import type { ProjectDocument } from './project-document'
import { setMembershipRefusal } from './set-membership'

/** The cost books a project names: its own, its markup template's, its takeoff templates'. */
export function projectCostBookIds(
  project: Pick<ProjectDocument, 'costBookIds' | 'markupTemplate' | 'takeoffTemplates'>,
): string[] {
  return [
    ...new Set([
      ...(project.costBookIds ?? []),
      ...(project.markupTemplate ? [project.markupTemplate.bookId] : []),
      ...(project.takeoffTemplates ?? []).map((pick) => pick.bookId),
    ]),
  ]
}

/** The workspace guides a project uses (`guides.used`). */
export const projectGuideIds = (project: Pick<ProjectDocument, 'guides'>): string[] =>
  (project.guides?.used ?? []).map((use) => use.guideId)

/** The documents a project uses beyond its members: they go where it goes (PW10). */
export const projectUsedDocumentIds = (
  project: Pick<ProjectDocument, 'costBookIds' | 'markupTemplate' | 'takeoffTemplates' | 'guides'>,
): string[] => [...projectCostBookIds(project), ...projectGuideIds(project)]

/** The cost books an estimate's stored body names (its body is opaque to the library). */
export function estimateCostBookIds(document: unknown): string[] {
  const { books } = document as { books?: unknown }
  if (!Array.isArray(books)) return []
  return books.flatMap((book: { bookId?: unknown }) =>
    typeof book?.bookId === 'string' ? [book.bookId] : [],
  )
}

/** A library entry as the join reads it. */
export interface ProjectJoinEntry {
  kind: string
  name: string
  trashed: boolean
  /** The workspace it is in; null: only on this device. */
  orgId: string | null
  /** A board's clips' source documents. */
  boardSources?: readonly string[]
  /** An estimate's own cost books. */
  costBooks?: readonly string[]
}

/** A document to move to the project's workspace. */
export interface ProjectJoinMove {
  id: string
  kind: string
  name: string
}

export interface ProjectJoinPlan {
  /** In order: what others show first (a board's PDFs, an estimate's books), boards last. */
  moves: readonly ProjectJoinMove[]
  /** Why the save cannot go on (PW10); nothing has moved then. */
  refusal: string | null
}

const MEMBER_KINDS = new Set(['pdf', 'design', 'estimate', 'board'])

/**
 * What saving `next` over `before`, a project in workspace `orgId`, must move first. Refused only
 * for a document in another workspace, or one of a kind the person cannot write (`refuseKind`'s
 * words, PA13). What comes with a document added (a board's PDFs, an estimate's books) is moved
 * where it can be and never refuses: the chip's Fix… lists the rest. A guide list being resolved
 * for the first time (`before` has none, PG11) is bookkeeping and joins nothing.
 */
export function projectJoinPlan(input: {
  before: ProjectDocument
  next: ProjectDocument
  orgId: string
  entry(id: string): ProjectJoinEntry | undefined
  refuseKind(kind: string): string | null
}): ProjectJoinPlan {
  const { before, next, orgId, entry } = input
  const had = new Set([
    before.documentId,
    ...before.members.map((member) => member.documentId),
    ...projectUsedDocumentIds(before),
  ])
  const added = [
    ...next.members
      .map((member) => member.documentId)
      .filter((id) => MEMBER_KINDS.has(entry(id)?.kind ?? '')),
    ...projectCostBookIds(next),
    ...(before.guides?.used ? projectGuideIds(next) : []),
  ].filter((id) => !had.has(id))
  const moving: ProjectJoinMove[] = []
  const outside: { documentId: string; name: string; orgId: string | null }[] = []
  for (const id of new Set(added)) {
    const found = entry(id)
    if (!found || found.trashed || found.orgId === orgId) continue
    if (found.orgId !== null) {
      outside.push({ documentId: id, name: found.name, orgId: found.orgId })
      continue
    }
    const refused = input.refuseKind(found.kind)
    if (refused) return { moves: [], refusal: refused }
    moving.push({ id, kind: found.kind, name: found.name })
  }
  const refusal = setMembershipRefusal(orgId, outside)
  if (refusal) return { moves: [], refusal }
  const taken = new Set(moving.map((move) => move.id))
  const along: ProjectJoinMove[] = []
  for (const move of moving) {
    const found = entry(move.id)
    for (const id of [...(found?.boardSources ?? []), ...(found?.costBooks ?? [])]) {
      const other = entry(id)
      if (!other || other.trashed || other.orgId !== null || taken.has(id)) continue
      if (input.refuseKind(other.kind)) continue
      taken.add(id)
      along.push({ id, kind: other.kind, name: other.name })
    }
  }
  const boardsLast = (move: ProjectJoinMove) => (move.kind === 'board' ? 1 : 0)
  return {
    moves: [...along, ...moving.sort((a, b) => boardsLast(a) - boardsLast(b))],
    refusal: null,
  }
}

/**
 * The PDFs only on this device that boards of the workspace projects show: a clip added later, or a
 * board moved with its sources left behind (PW10). `tried`: what not to ask for again.
 */
export function boardSourcesToJoin(
  entries: ReadonlyMap<string, ProjectJoinEntry & { members?: readonly string[] }>,
  tried: ReadonlySet<string>,
): (ProjectJoinMove & { orgId: string })[] {
  const moves = new Map<string, ProjectJoinMove & { orgId: string }>()
  for (const project of entries.values()) {
    if (project.kind !== 'project' || project.trashed || project.orgId === null) continue
    for (const memberId of project.members ?? []) {
      const board = entries.get(memberId)
      if (board?.kind !== 'board' || board.trashed || board.orgId !== project.orgId) continue
      for (const id of board.boardSources ?? []) {
        const pdf = entries.get(id)
        if (pdf?.kind !== 'pdf' || pdf.trashed || pdf.orgId !== null) continue
        if (tried.has(id) || moves.has(id)) continue
        moves.set(id, { id, kind: 'pdf', name: pdf.name, orgId: project.orgId })
      }
    }
  }
  return [...moves.values()]
}
