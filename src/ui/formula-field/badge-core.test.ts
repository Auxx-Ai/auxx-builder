import { type Command, EditorState, NodeSelection, TextSelection } from 'prosemirror-state'
import { describe, expect, it } from 'vitest'
import { deleteBadge, deleteLineBreak, insertLineBreak } from './badge-core'
import type { BadgeTextSegment } from './text-badge-model'
import { docOfSegments, segmentsOfDoc, textBadgeSchema } from './text-badge-editor'

const type = textBadgeSchema.nodes.badge
const BADGE: BadgeTextSegment = { kind: 'badge', key: 'value', label: 'Value' }
const text = (value: string): BadgeTextSegment => ({ kind: 'text', text: value })

/** An editor state over `segments` with the cursor at document position `at`. */
const stateAt = (segments: readonly BadgeTextSegment[], at: number) => {
  const doc = docOfSegments(segments)
  return EditorState.create({ doc, selection: TextSelection.create(doc, at) })
}

/** What `command` makes of `state`: the segments and the cursor, null when it passes. */
function run(state: EditorState, command: Command) {
  let next = state
  const handled = command(state, (tr) => {
    next = state.apply(tr)
  })
  return handled ? { segments: segmentsOfDoc(next.doc), head: next.selection.head } : null
}

describe('deleteBadge on a line break touching a badge', () => {
  it('Backspace at the start of a badge line joins it to the line above', () => {
    const backspace = deleteBadge(type, -1)
    expect(run(stateAt([text('\n'), BADGE], 2), backspace)).toEqual({
      segments: [BADGE],
      head: 1,
    })
    expect(run(stateAt([text('Wall\n'), BADGE], 6), backspace)).toEqual({
      segments: [text('Wall'), BADGE],
      head: 5,
    })
  })

  it('Delete at the end of the line above takes the line break and keeps the badge', () => {
    expect(run(stateAt([text('\n'), BADGE], 1), deleteBadge(type, 1))).toEqual({
      segments: [BADGE],
      head: 1,
    })
  })

  it('joins a badge line to a badge above', () => {
    expect(run(stateAt([BADGE, text('\n'), BADGE], 3), deleteBadge(type, -1))).toEqual({
      segments: [BADGE, BADGE],
      head: 2,
    })
  })

  it('still removes a badge next to the cursor whole', () => {
    expect(run(stateAt([text('a'), BADGE], 3), deleteBadge(type, -1))).toEqual({
      segments: [text('a')],
      head: 2,
    })
  })
})

describe('deleteLineBreak', () => {
  it('leaves what the browser deletes itself to the browser', () => {
    const backspace = deleteLineBreak(type, -1)
    // A plain character before a badge.
    expect(run(stateAt([text('ab'), BADGE], 3), backspace)).toBeNull()
    // A line break with text on both sides, and one away from the badge.
    expect(run(stateAt([text('a\nb')], 3), backspace)).toBeNull()
    expect(run(stateAt([text('\nb'), BADGE], 2), backspace)).toBeNull()
    expect(run(stateAt([text('\n\n'), BADGE], 2), backspace)).toBeNull()
  })

  it('passes over a selection', () => {
    const doc = docOfSegments([text('\n'), BADGE])
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, 1, 2) })
    expect(run(state, deleteLineBreak(type, -1))).toBeNull()
  })
})

describe('insertLineBreak', () => {
  it('adds a line at the cursor', () => {
    expect(run(stateAt([BADGE], 1), insertLineBreak)).toEqual({
      segments: [text('\n'), BADGE],
      head: 2,
    })
  })

  it('keeps a selected badge and adds the line after it', () => {
    const doc = docOfSegments([BADGE])
    const state = EditorState.create({ doc, selection: NodeSelection.create(doc, 1) })
    expect(run(state, insertLineBreak)).toEqual({ segments: [BADGE, text('\n')], head: 3 })
  })
})
