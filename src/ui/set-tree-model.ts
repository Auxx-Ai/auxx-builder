/**
 * The Set tree of every app (the builder's and the Estimator's Set section, the PDF app's Set
 * panel), pure: one layout of a set's members, the same in each. The members at the top of the
 * set are listed by kind under PDFs, Designs and Estimates, then each folder with its members of
 * every kind, each in the set's order (`setMemberGroups`). Which documents the app finds, and the
 * one open here, are the app's (`SetTreeMemberLookup`, `current`). Rows of the tree are named by
 * `setTreeRowId`, which is also the key of their open state (`useTreeOpen` on `set:<id>`), so a
 * set's groups, folders and PDFs open alike in every app and stay as they were left.
 */
import { PDF_ONLY } from '../config/app-edition'
import type { LibraryEntry } from '../persistence/library-entry'
import {
  type ProjectDocument,
  type ProjectFolder,
  type ProjectMember,
  type ProjectMemberKind,
  projectMemberKind,
} from '../persistence/project-document'
import { setMemberGroups } from '../persistence/set-edits'

/** How the app finds a member now. */
export interface SetTreeMemberFound {
  /** The library's name of the document, else the member's file name. */
  name: string
  /** The document can be opened (in the library and not in Trash, or a file found on desktop). */
  found: boolean
}

/** The app's lookup of a member (`libraryMemberLookup` from the library's entries). */
export type SetTreeMemberLookup = (member: ProjectMember) => SetTreeMemberFound

/** A member as the tree lists it. */
export interface SetTreeMemberRow extends SetTreeMemberFound {
  /** The member's `documentId`: its row's key and selection id. */
  id: string
  kind: ProjectMemberKind
  member: ProjectMember
  /** The document open here (the design, the estimate, the active PDF tab). */
  current: boolean
}

export type SetTreeNode =
  | { type: 'group'; kind: ProjectMemberKind; label: string; rows: SetTreeMemberRow[] }
  | { type: 'folder'; folder: ProjectFolder; rows: SetTreeMemberRow[] }

export interface SetTree {
  nodes: SetTreeNode[]
  /** Every member's id in the tree's order: the order of its selection's Shift-click. */
  order: string[]
}

export const SET_TREE_GROUP_LABELS: Readonly<Record<ProjectMemberKind, string>> = Object.freeze({
  pdf: 'PDFs',
  design: 'Designs',
  estimate: 'Estimates',
  board: 'Boards',
})
const GROUP_ORDER: readonly ProjectMemberKind[] = ['pdf', 'board', 'design', 'estimate']

/** The open-state key of a group, a folder or a member (a PDF opening to its sheets). */
export const setTreeRowId = {
  group: (kind: ProjectMemberKind) => `group:${kind}`,
  folder: (folderId: string) => `folder:${folderId}`,
  member: (documentId: string) => `member:${documentId}`,
}

/** The rows that start collapsed: folders and PDFs; the kind groups start open. */
export const setTreeRowCollapsed = (rowId: string): boolean => !rowId.startsWith('group:')

/** The tree's open-state key of set `setId` (`useTreeOpen`), one per set in every app. */
export const setTreeOpenKey = (setId: string) => `set:${setId}`

/**
 * The tree of `set`: the top of the set by kind (empty kinds left out, unless `allKinds`: the
 * rail's Items, whose kind groups offer their New entries), then every folder (an empty one kept,
 * to drop members into); `current` the id of the document open here.
 */
export function setTree(
  set: ProjectDocument,
  lookup: SetTreeMemberLookup,
  current: string | null,
  allKinds = false,
): SetTree {
  const row = (member: ProjectMember): SetTreeMemberRow => ({
    id: member.documentId,
    kind: projectMemberKind(member),
    member,
    current: current !== null && member.documentId === current,
    ...lookup(member),
  })
  const nodes: SetTreeNode[] = []
  for (const group of setMemberGroups(set)) {
    const rows = group.members.map(row)
    if (group.folder) {
      nodes.push({ type: 'folder', folder: group.folder, rows })
      continue
    }
    for (const kind of GROUP_ORDER) {
      const ofKind = rows.filter((item) => item.kind === kind)
      // Auxx PDF as its own app makes no designs or estimates, so their empty groups offer nothing.
      const empty = allKinds && !(PDF_ONLY && (kind === 'design' || kind === 'estimate'))
      if (ofKind.length || empty)
        nodes.push({ type: 'group', kind, label: SET_TREE_GROUP_LABELS[kind], rows: ofKind })
    }
  }
  return { nodes, order: nodes.flatMap((node) => node.rows.map((item) => item.id)) }
}

/** A lookup from the library's entries (the builder and the Estimator): name, Trash. */
export function libraryMemberLookup(entries: readonly LibraryEntry[]): SetTreeMemberLookup {
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  return (member) => {
    const entry = byId.get(member.documentId)
    return {
      name: entry?.name || member.fileName || 'Untitled',
      found: !!entry && !entry.trashed,
    }
  }
}
