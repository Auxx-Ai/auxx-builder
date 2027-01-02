/** A document added to a set from a library row or an open document. */
export interface SetCandidate {
  id: string
  name: string
  kind: 'pdf' | 'design' | 'estimate' | 'board'
}

/** Whether a library document of `kind` can join a set (Add to set…). */
export const isSetCandidateKind = (kind: string): kind is SetCandidate['kind'] =>
  kind === 'pdf' || kind === 'design' || kind === 'estimate' || kind === 'board'
