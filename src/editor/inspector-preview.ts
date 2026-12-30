import type { SemanticReference } from '../model/relationships/types'

/** Inspector feedback is transient and never enters selection, saved geometry or history. */
export interface InspectorPreviewParticipant {
  role: 'subject' | 'target' | 'axis' | 'connection' | 'downstream'
  target:
    | { kind: 'selection'; selectionId: string }
    | { kind: 'reference'; reference: SemanticReference }
}

export interface InspectorPreview {
  /** Identifies the row so late blur/leave cannot clear a different row's preview. */
  key: string
  participants: readonly InspectorPreviewParticipant[]
}

export interface InspectorPreviewState {
  context: string
  preview: InspectorPreview
}

export function updateInspectorPreview(
  current: InspectorPreviewState | null,
  context: string,
  preview: InspectorPreview,
  active: boolean,
): InspectorPreviewState | null {
  if (active) return { context, preview }
  return current?.context === context && current.preview.key === preview.key ? null : current
}

export function contextualInspectorPreview(
  current: InspectorPreviewState | null,
  context: string,
): InspectorPreview | null {
  return current?.context === context ? current.preview : null
}
