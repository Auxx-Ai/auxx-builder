import { describe, expect, it } from 'vitest'
import { detectFormFields, tableFillProposals } from '../forms/detect'
import { testGrid, testRun } from '../forms/detect-test-fixtures'
import { testFileForm } from '../forms/form-test-fixtures'
import {
  dropFormProposals,
  formFieldsFromProposals,
  formProposalsStatus,
  formProposalsInMarquee,
  setTableColumnKind,
} from '../forms/proposals'
import { acceptFormProposalsMutation, NO_PROPOSALS_MESSAGE } from './form-detect'
import type { FormAuthoringContext } from './form-authoring'
import { runPdfCommand } from './history'
import { markupHistory } from './test-fixtures'

let n = 0
const context = (): FormAuthoringContext => ({ fileFields: testFileForm(), newId: () => `d${++n}` })

const formPage = () =>
  detectFormFields({
    pageId: 'page-1',
    runs: [
      testRun('Project: ______________________', 20, 250),
      testRun('Phone: ____________', 20, 240),
      testRun('Occupancy:', 10, 99),
      testRun('Owner', 45, 99),
      testRun('Tenant', 75, 99),
    ],
    segments: [],
    circles: [
      { center: { x: 41, y: 100 }, radiusMm: 1.75 },
      { center: { x: 71, y: 100 }, radiusMm: 1.75 },
    ],
  })

describe('proposals (FA30, FA31)', () => {
  it('drops by id and picks by marquee (window and crossing)', () => {
    const proposals = formPage()
    expect(proposals.map((p) => p.name)).toEqual(['project', 'phone', 'occupancy', 'occupancy'])
    const radios = formProposalsInMarquee(proposals, 'page-1', {
      minX: 30,
      minY: 90,
      maxX: 80,
      maxY: 110,
    })
    expect(radios).toEqual([proposals[2].id, proposals[3].id])
    expect(
      formProposalsInMarquee(proposals, 'page-1', { minX: 40, minY: 90, maxX: 41, maxY: 110 }),
    ).toEqual([])
    expect(
      formProposalsInMarquee(
        proposals,
        'page-1',
        { minX: 40, minY: 90, maxX: 41, maxY: 110 },
        'crossing',
      ),
    ).toEqual([proposals[2].id])
    expect(
      formProposalsInMarquee(proposals, 'page-2', { minX: 0, minY: 0, maxX: 999, maxY: 999 }),
    ).toEqual([])
    expect(dropFormProposals(proposals, radios).map((p) => p.name)).toEqual(['project', 'phone'])
  })

  it('switches a Table fill column between text and checkbox', () => {
    const grid = testGrid(20, 200, [60, 20], [8, 7, 7])
    const result = tableFillProposals(
      {
        pageId: 'page-1',
        runs: [testRun('Item', 22, 194), testRun('Notes', 82, 194)],
        segments: grid.segments,
      },
      { x: 50, y: 190 },
    )
    if (!result.ok) throw new Error(result.reason)
    expect(result.proposals.map((p) => p.kind)).toEqual(['text', 'text', 'text', 'text'])
    const switched = setTableColumnKind(result.proposals, 1, 'checkbox')
    expect(switched.map((p) => p.kind)).toEqual(['text', 'checkbox', 'text', 'checkbox'])
    const box = switched[1].box
    expect(box.maxX - box.minX).toBeCloseTo(box.maxY - box.minY)
    expect(setTableColumnKind(switched, 1, 'text')[1].box).toEqual(result.proposals[1].box)
  })

  it('makes one field per proposal and one radio field per group, renamed against taken names', () => {
    const fields = formFieldsFromProposals(formPage(), ['phone'], () => `f${++n}`)
    expect(fields.map((f) => [f.name, f.kind, f.widgets.length])).toEqual([
      ['project', 'text', 1],
      ['phone_2', 'text', 1],
      ['occupancy', 'radio', 2],
    ])
    expect(fields[2].widgets.map((w) => w.onValue)).toEqual(['Owner', 'Tenant'])
    expect(fields[0].tooltip).toBe('Project')
    const [notes] = formFieldsFromProposals([{ ...formPage()[0], multiline: true }], [])
    expect(notes.text?.multiline).toBe(true)
  })

  it('says no fields were found only when the run proposed none', () => {
    const none = formProposalsStatus(0, 0)
    expect(formProposalsStatus(0, 11)).not.toBe(none)
    expect(formProposalsStatus(3, 11)).toContain('3')
  })
})

describe('acceptFormProposalsMutation', () => {
  it('adopts the file’s form and adds every field in one undo step, in reading order', () => {
    const history = markupHistory()
    const result = runPdfCommand(history, acceptFormProposalsMutation(formPage(), context()))
    expect(result.status).toBe('committed')
    const form = history.document.records.form
    const names = form?.fields.map((f) => f.name) ?? []
    // The file's own fields first (adopted), then the accepted ones; `project` was the file's.
    expect(names.slice(0, 3)).toEqual(['project', 'kind', 'trades'])
    expect(names.slice(3)).toEqual(['project_2', 'phone', 'occupancy'])
    const order = form?.tabOrder['page-1'] ?? []
    const added = form?.fields.slice(3).flatMap((f) => f.widgets.map((w) => w.id)) ?? []
    expect(order.slice(-added.length)).toEqual(added)
    history.undo()
    expect(history.document.records).not.toHaveProperty('form')
  })

  it('refuses an empty accept', () => {
    const history = markupHistory()
    const result = runPdfCommand(history, acceptFormProposalsMutation([], context()))
    expect(result).toMatchObject({ status: 'rejected', errors: [NO_PROPOSALS_MESSAGE] })
  })
})
