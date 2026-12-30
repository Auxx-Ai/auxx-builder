/**
 * The member bookkeeping of a per-face text batch (`FaceTextBatch` in `face-text-batch.tsx`): one
 * troika `Text` per laid-out line, kept by the line's key across rebuilds and added to one
 * `BatchedText` block. Written against the few calls it needs so it is unit-tested without troika
 * or WebGL.
 */
import { Color } from 'three'
import { parseTextFaceKey, type TextFaceKey } from '../../geometry/text-fonts'
import { drawableText } from '../../geometry/text-layout'
import type { TextBatchLine } from './types'

/**
 * The text a batch member of `faceKey` draws for a run: characters that face lacks become the
 * missing-glyph mark, checked against the batch's own face (a symbol-face run keeps ⌀ ≤ ≥ ∠ ℄ ✓,
 * which Inter lacks).
 */
export function batchRunText(text: string, faceKey: TextFaceKey): string {
  const { family, face } = parseTextFaceKey(faceKey)
  return drawableText(text, family, face)
}

/**
 * The colour to give a batch member for `color` (a CSS colour) so it draws as `color`, as a
 * material's own colour does. troika's `BatchedText` packs a member's colour with `getHex()`, which
 * encodes three's working (linear) colour as sRGB bytes, and its shader hands those bytes to the
 * material as linear `diffuse`, which the output encodes again: every colour but black and white
 * drew lighter (a grey grid head's name paler than its circle). The value returned encodes to the
 * linear bytes of `color`, so only the output encodes it.
 */
export function batchMemberColor(color: string): Color {
  return new Color(color).convertSRGBToLinear()
}

/** The part of a troika `Text` the bookkeeping touches. */
export interface TextBatchMember {
  dispose(): void
}

/** The part of a troika `BatchedText` the bookkeeping touches. */
export interface TextBatchBlock<M extends TextBatchMember> {
  addText(member: M): void
  removeText(member: M): void
}

/**
 * The members for `lines` (except `hiddenItemId`'s): kept ones by key, new ones from `create`,
 * each written by `write` and added to `block`; members no line asks for leave `block` and are
 * disposed. Returns the new member map.
 */
export function syncTextBatchMembers<M extends TextBatchMember>(
  block: TextBatchBlock<M>,
  members: ReadonlyMap<string, M>,
  lines: readonly TextBatchLine[],
  hiddenItemId: string | null,
  create: () => M,
  write: (member: M, line: TextBatchLine) => void,
): Map<string, M> {
  const kept = new Map<string, M>()
  for (const line of lines) {
    if (line.itemId === hiddenItemId) continue
    const member = members.get(line.key) ?? create()
    write(member, line)
    kept.set(line.key, member)
  }
  for (const [key, member] of members)
    if (!kept.has(key)) {
      block.removeText(member)
      member.dispose()
    }
  for (const member of kept.values()) block.addText(member)
  return kept
}

/**
 * Every member leaves `block` and is disposed. The block can outlive this (React runs an effect's
 * cleanup and the effect again on the same instance under StrictMode in development): a member
 * disposed but left in the block keeps its packed glyphs drawn where they were, a ghost no edit
 * reaches, beside the new members the next sync adds.
 */
export function releaseTextBatchMembers<M extends TextBatchMember>(
  block: TextBatchBlock<M>,
  members: ReadonlyMap<string, M>,
): void {
  for (const member of members.values()) {
    block.removeText(member)
    member.dispose()
  }
}
