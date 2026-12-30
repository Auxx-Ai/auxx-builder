/** The Summary's checkbox: one step of the project's history. */
import { describe, expect, it } from 'vitest'
import { createProjectDocument, type ProjectDocument } from '../persistence/project-document'
import { SetEditor } from '../persistence/set-editor'
import type { ProjectTakeoffTotal } from '../project-records/takeoff-totals'
import { createTakeoffTotalsPort } from './total-writes'

const TOTALS: ProjectTakeoffTotal[] = [
  { id: 'a', name: 'Slab', formula: '[Area]', shown: true },
  {
    id: 'b',
    name: 'Deck',
    formula: '[Area]',
    shown: true,
    templateLink: { bookId: 'k', templateId: 'tb' },
    fromBook: { name: 'Deck', formula: '[Area]', shown: true },
  },
]

function setup(refusal: string | null = null) {
  let held: ProjectDocument = {
    ...createProjectDocument({ name: 'Job', documentId: 'j' }),
    takeoff: { totals: TOTALS },
  }
  const editor = new SetEditor(
    {
      readProject: async () => structuredClone(held),
      saveProject: async (next: ProjectDocument) => {
        held = next
      },
    } as never,
    () => null,
  )
  let changes = 0
  const port = createTakeoffTotalsPort({
    editor,
    refusal: () => (refusal ? { code: 'role', message: refusal } : null),
    changed: () => changes++,
  })
  const totals = () => held.takeoff?.totals as ProjectTakeoffTotal[]
  return { port, editor, totals, changes: () => changes }
}

describe('whether the Summary lists a total', () => {
  it('is one step, undone in one, heard by the reader', async () => {
    const { port, editor, totals, changes } = setup()
    const outcome = await port.setShown('j', 'a', false)
    expect(outcome).toMatchObject({ ok: true, undo: { kind: 'project', projectId: 'j' } })
    expect(totals()[0]!.shown).toBe(false)
    expect(changes()).toBe(1)
    await editor.undo('j')
    expect(totals()[0]!.shown).toBe(true)
  })

  it('on a linked copy stays the project’s own, with what the book said kept', async () => {
    const { port, totals } = setup()
    await port.setShown('j', 'b', false)
    expect(totals()[1]).toMatchObject({
      shown: false,
      templateLink: { bookId: 'k', templateId: 'tb' },
      fromBook: { shown: true },
    })
  })

  it('takes no step when nothing differs', async () => {
    const { port, changes } = setup()
    expect(await port.setShown('j', 'a', true)).toEqual({ ok: true, undo: null })
    expect(changes()).toBe(0)
  })

  it('answers a total gone and this person’s role, writing nothing', async () => {
    const gone = setup()
    expect(await gone.port.setShown('j', 'nope', false)).toMatchObject({
      ok: false,
      refusal: { code: 'conflict' },
    })
    const viewer = setup('Viewers read.')
    expect(await viewer.port.setShown('j', 'a', false)).toMatchObject({
      ok: false,
      refusal: { code: 'role', message: 'Viewers read.' },
    })
    expect(viewer.totals()[0]!.shown).toBe(true)
  })
})
