/**
 * The label field's pure model (shared since DLB11): a label's saved text (bracket references,
 * `label-text.ts`) as the badge text field's segments and back, and what a commit writes (nothing
 * for an untouched value or an untouched Mixed). No React here.
 */
import type { BadgeTextSegment } from '../formula-field/text-badge-model'
import { type LabelPart, parseLabelText, serializeLabelParts } from '../../model/annotation-label'

/** The segments of a label's text; each reference a badge named by `nameOf` (else its key). */
export function labelTextSegments(
  text: string,
  nameOf: (key: string) => string | undefined,
): BadgeTextSegment[] {
  return parseLabelText(text).map((part) =>
    part.kind === 'text'
      ? { kind: 'text', text: part.text }
      : { kind: 'badge', key: part.key, label: nameOf(part.key) ?? part.key },
  )
}

/** The saved text of segments: badges as `[key]`, literal brackets escaped (LB14). */
export function labelTextOfSegments(segments: readonly BadgeTextSegment[]): string {
  const parts: LabelPart[] = []
  for (const segment of segments) {
    if (segment.kind === 'badge') {
      parts.push({ kind: 'ref', key: segment.key })
      continue
    }
    if (!segment.text) continue
    const last = parts.at(-1)
    if (last?.kind === 'text') last.text += segment.text
    else parts.push({ kind: 'text', text: segment.text })
  }
  return serializeLabelParts(parts)
}

/**
 * The text a commit of `text` writes over a field showing `state`, or null when it writes nothing:
 * the value unchanged, or a Mixed field left empty.
 */
export function labelFieldCommitText(
  state: { value: string | undefined; mixed: boolean },
  text: string,
): string | null {
  if (state.mixed) return text === '' ? null : text
  return text === (state.value ?? '') ? null : text
}
