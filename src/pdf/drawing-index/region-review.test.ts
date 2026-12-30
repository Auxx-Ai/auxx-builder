/**
 * The review and takeoff of slab regions: proposals, rejections as exclusion findings, "callout
 * without region" Issues, the thickness → condition mapping, and accepting as Area markups in one
 * undo step with void holes and infill as its own Area and a hole (R4).
 */
import { conditionSizeMm } from '../commands/condition-size'
import { pdfDocumentErrors } from '../model/validation'
import { describe, expect, it } from 'vitest'
import type { SetFinding } from '../../persistence/set-findings'
import { runPdfCommand } from '../commands/history'
import { addTakeoffFolderMutation, setTakeoffFamilyMutation } from '../commands/takeoff'
import { markupHistory } from '../commands/test-fixtures'
import { calloutRole } from '../drawing/region-callouts'
import type { PdfDocument } from '../model/document'
import type { PdfField } from '../model/field'
import type { PdfMeasurementMarkup } from '../model/markup'
import { emptyDocumentIndex, type DocumentIndex, type IndexedPageRegion } from './index-view'
import {
  acceptedRegions,
  conditionFor,
  conditionName,
  groupKey,
  proposalKey,
  proposalsOfKeys,
  REGION_REVIEW_NAMES,
  REGION_TINTS,
  regionChecks,
  regionProposals,
  rejectRegions,
  thicknessGroups,
  thicknessText,
} from './region-review'
import { fromStepText } from './region-review'
import { planRegionTakeoff } from './region-takeoff'
import {
  checkedIds,
  type RegionReviewState,
  regionOverlayItems,
  reviewTakeoff,
  selectedProposal,
} from './region-review-strip'

const rect = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
]

const region = (
  id: string,
  text: string,
  role: IndexedPageRegion['role'],
  thicknessMm: number,
  outline: { x: number; y: number }[] | null,
  confidence = 0.9,
): IndexedPageRegion => ({
  id,
  pageId: 'page-1',
  text,
  role,
  thicknessMm,
  boxMm: { minX: 10, minY: 10, maxX: 30, maxY: 13 },
  dot: { x: 50, y: 50 },
  leader: [],
  arrows: [],
  candidates: outline
    ? [{ outline, status: 'closed', closedBy: ['wall'], chords: [], gaps: [] }]
    : [],
  confidence,
})

function indexOf(document: PdfDocument, regions: IndexedPageRegion[]): DocumentIndex {
  return {
    ...emptyDocumentIndex(document),
    regionPages: ['page-1'],
    regions,
    openings: [
      {
        id: 'opening:0:aaa',
        pageId: 'page-1',
        outline: rect(60, 60, 70, 70),
        diagonals: [],
        kind: 'void',
        holeKind: null,
        confidence: 0.6,
      },
      {
        id: 'opening:0:bbb',
        pageId: 'page-1',
        outline: rect(150, 150, 160, 160),
        diagonals: [],
        kind: 'void',
        holeKind: 'opening',
        confidence: 0.9,
      },
    ],
  }
}

/** A holes field with these choices, set up as a template would (HF1, HF16). */
const holesField = (id: string, order: number, choices: string[], usedBy?: string[]): PdfField => ({
  id,
  name: id,
  kind: 'choice',
  order,
  appliesTo: 'holes',
  choices: choices.map((name) => ({ id: `${id}-${name}`, name })),
  ...(usedBy ? { usedBy } : {}),
})

const SLAB = region('region:0:111', '14" CONC SLAB', 'slab', 355.6, rect(20, 20, 120, 120))
const INFILL = region(
  'region:0:222',
  '3" CONC ON 3" STL DECK',
  'infill',
  76.2,
  rect(80, 80, 100, 100),
)
const MAT = region('region:0:333', '8\'-0" THK MAT', 'mat', 2438.4, rect(130, 20, 190, 80), 0.6)
const LOST = region('region:0:444', '16" MILD SLAB', 'slab', 406.4, null, 0.2)
const WALL = region('region:0:555', '12" BSMT WALL', 'ignore', 304.8, null, 0.2)

describe('a region of no thickness', () => {
  const tagged = (id: string, text: string, x: number, confidence = 0.52): IndexedPageRegion => ({
    ...region(id, text, 'slab', 0, rect(x, 20, x + 50, 70), confidence),
    thicknessMm: null,
    typeTag: { tag: text },
  })
  const ST3 = tagged('region:0:a01', 'ST 3', 20)
  const ST3_AGAIN = tagged('region:0:a02', 'ST3', 80)
  const ST1 = tagged('region:0:a03', 'ST 1', 140)

  it('is proposed, grouped by its tag, never high, and a lost one stays out', () => {
    const history = markupHistory()
    const sure = { ...tagged('region:0:a04', 'ST 2', 200, 0.9) }
    const lost = { ...tagged('region:0:a05', 'ST 4', 260), candidates: [] }
    const index = indexOf(history.document, [ST3, ST3_AGAIN, ST1, sure, lost, SLAB])
    const proposals = regionProposals(index, [], history.document)
    expect(proposals.map((proposal) => proposal.entryId)).toEqual([
      ST3.id,
      ST3_AGAIN.id,
      ST1.id,
      sure.id,
      SLAB.id,
    ])
    expect(proposals.find((proposal) => proposal.entryId === sure.id)?.level).toBe('medium')
    const groups = thicknessGroups(proposals, history.document)
    expect(groups.map((group) => group.label)).toEqual([
      '14" slab',
      'ST 1, no thickness',
      'ST 2, no thickness',
      'ST 3, no thickness',
    ])
    expect(groups[3].proposals).toHaveLength(2)
    expect(groups[3].condition).toEqual({ name: 'ST 3', existing: false })
  })

  it('two callouts of one tag on one face are one proposal, of two tags they stay', () => {
    const history = markupHistory()
    const twin = { ...ST3, id: 'region:0:a06' }
    const other = { ...ST3, id: 'region:0:a07', text: 'ST 9', typeTag: { tag: 'ST 9' } }
    const index = indexOf(history.document, [ST3, twin, other])
    const texts = regionProposals(index, [], history.document).map((proposal) => proposal.text)
    expect(texts).toEqual(['ST 3', 'ST 9'])
  })

  it('accepted untouched: one condition of the tag with no Depth, found again next time', () => {
    const history = markupHistory()
    const index = indexOf(history.document, [ST3, ST3_AGAIN])
    const accept = () =>
      planRegionTakeoff(
        history.document,
        regionProposals(index, [], history.document).map((proposal) => ({ proposal })),
        [],
        { author: 'A', now: '2026-10-30T00:00:00.000Z' },
      )
    const plan = accept()
    expect(plan.report.created).toHaveLength(2)
    expect(plan.report.conditions).toMatchObject([{ name: 'ST 3', thicknessMm: null }])
    expect(runPdfCommand(history, plan.mutate!).status).toBe('committed')
    expect(pdfDocumentErrors(history.document)).toEqual([])
    const type = history.document.records.measurementTypes.find((t) => t.name === 'ST 3')!
    expect(type.kind).toBe('measure-area')
    expect(type.quantities.depthMm ?? null).toBeNull()
    expect(conditionFor(history.document, 'slab', null, 'ST 3')?.id).toBe(type.id)
  })

  it('takes the condition the user maps its group to', () => {
    const history = markupHistory()
    const seed = planRegionTakeoff(
      history.document,
      regionProposals(indexOf(history.document, [SLAB]), [], history.document).map((proposal) => ({
        proposal,
      })),
      [],
      { author: 'A', now: '2026-10-30T00:00:00.000Z' },
    )
    expect(runPdfCommand(history, seed.mutate!).status).toBe('committed')
    const chosen = seed.report.conditions[0].id
    const proposals = regionProposals(
      indexOf(history.document, [SLAB, ST3, ST3_AGAIN]),
      [],
      history.document,
    )
    const key = groupKey('slab', null, 'ST 3')
    const groups = thicknessGroups(proposals, history.document, { [key]: chosen })
    expect(groups.find((group) => group.key === key)?.condition).toMatchObject({
      id: chosen,
      existing: true,
    })
    const plan = reviewTakeoff(
      history.document,
      proposals,
      proposals.filter((proposal) => proposal.thicknessMm === null).map(proposalKey),
      { mapping: { [key]: chosen }, candidateOf: {} } as unknown as RegionReviewState,
      [],
      'A',
    )
    expect(plan.report.created.map((item) => item.conditionId)).toEqual([chosen, chosen])
  })
})

describe('callout words', () => {
  it('reads roles and thicknesses, two lines joined', () => {
    expect(calloutRole('14" CONC SLAB')).toMatchObject({ role: 'slab', thicknessMm: 355.6 })
    expect(calloutRole('16" MILD SLAB')).toMatchObject({ role: 'slab', thicknessMm: 406.4 })
    expect(calloutRole('8\'-0" THK MAT')).toMatchObject({ role: 'mat', thicknessMm: 2438.4 })
    expect(calloutRole('3\'-6" MAT')).toMatchObject({ role: 'mat', certainty: 0.85 })
    expect(calloutRole('3" CONC ON 3" STL DECK')).toMatchObject({
      role: 'infill',
      thicknessMm: 76.2,
    })
    expect(calloutRole('12" BSMT WALL')?.role).toBe('ignore')
    expect(calloutRole('12" CONC CURB')?.role).toBe('ignore')
    expect(calloutRole('3/4" SLAB DEPRESSION, TYP')).toBeNull()
    expect(calloutRole('THE STRUCTURAL SLAB IS AN 8-INCH-THICK UNBONDED SLAB')).toBeNull()
    expect(calloutRole('BU SLAB')).toBeNull()
  })

  it('reads a thickness written after the noun, with THK or T=, and metric (R8)', () => {
    expect(calloutRole('SLAB 10" THK')).toMatchObject({ role: 'slab', thicknessMm: 254 })
    expect(calloutRole('PT SLAB 9"')).toMatchObject({
      role: 'slab',
      thicknessMm: 228.6,
      certainty: 0.85,
    })
    expect(calloutRole('250 THK SLAB')).toMatchObject({ role: 'slab', thicknessMm: 250 })
    expect(calloutRole('CONC SLAB T=300')).toMatchObject({ role: 'slab', thicknessMm: 300 })
    expect(calloutRole('MAT 6\'-0" THK')).toMatchObject({ role: 'mat', thicknessMm: 1828.8 })
    expect(calloutRole('SLAB EL 12\'-0"')).toBeNull()
    expect(calloutRole('TOP OF SLAB EL 100\'-0"')).toBeNull()
    // RY10: elsewhere than first, the thickness sits right at SLAB or MAT.
    expect(calloutRole('SLAB DOWELS #4 @ 12"')).toBeNull()
    expect(calloutRole('SLAB 10" THK DOWELS')).toBeNull()
    expect(calloutRole('PT 9" SLAB')).toMatchObject({ role: 'slab', thicknessMm: 228.6 })
    expect(conditionName('slab', 228.6, 'PT SLAB 9"')).toBe('9" Pt slab')
    expect(conditionName('slab', 250, '250 THK SLAB')).toBe('250 mm Slab')
  })

  it('names thicknesses and new conditions as drawings write them', () => {
    expect(thicknessText(355.6)).toBe('14"')
    expect(thicknessText(2438.4)).toBe('8\'-0"')
    expect(thicknessText(88.9)).toBe('3 1/2"')
    expect(thicknessText(250)).toBe('250 mm')
    expect(conditionName('slab', 406.4, '16" MILD SLAB')).toBe('16" Mild slab')
    expect(conditionName('slab', 355.6, '14" SLAB')).toBe('14" Slab')
    expect(conditionName('mat', 2438.4)).toBe('8\'-0" Mat')
    expect(conditionName('infill', 76.2)).toBe('3" Conc on deck')
  })
})

describe('proposals, rejections and Issues', () => {
  const history = markupHistory()
  const document = history.document
  const index = indexOf(document, [SLAB, INFILL, MAT, LOST, WALL])

  it('proposes callouts with a region, not look-alikes or callouts without one', () => {
    const proposals = regionProposals(index, [], document)
    expect(proposals.map((proposal) => proposal.entryId)).toEqual([SLAB.id, INFILL.id, MAT.id])
    expect(proposals.map((proposal) => proposal.level)).toEqual(['high', 'high', 'medium'])
  })

  it('a rejection is an exclusion naming the callout: not proposed again, no Issue', () => {
    const change = rejectRegions([], [MAT, LOST], document.documentId)
    expect('refusal' in change && change.refusal).toBeFalsy()
    const findings = (change as { findings: SetFinding[] }).findings
    expect(findings).toHaveLength(2)
    expect(findings[0]).toMatchObject({ kind: 'exclusion', source: 'user', confirmed: true })
    expect(
      regionProposals(index, findings, document).find((p) => p.entryId === MAT.id)?.rejected,
    ).toBe(true)
    // Rejecting again adds nothing.
    expect(
      (rejectRegions(findings, [MAT], document.documentId) as { findings: SetFinding[] }).findings,
    ).toHaveLength(2)
    expect(regionChecks([index], findings)).toEqual([])
  })

  it('a rejection holds on its own page only: a twin sheet file’s same entry id stays (R9)', () => {
    // Two sheet files: every page is sourceIndex 0, so twin floors read the same entry ids.
    const twin = { ...MAT, pageId: 'sf-b-p0' }
    const own = { ...MAT, pageId: 'sf-a-p0' }
    const both: DocumentIndex = {
      ...index,
      regionPages: ['sf-a-p0', 'sf-b-p0'],
      regions: [own, twin],
    }
    const change = rejectRegions([], [own], 'sf-a') as { findings: SetFinding[] }
    const proposals = regionProposals(both, change.findings, document)
    expect(proposals.map((p) => [p.pageId, p.rejected])).toEqual([
      ['sf-a-p0', true],
      ['sf-b-p0', false],
    ])
    // Rejecting the twin adds its own finding.
    const again = rejectRegions(change.findings, [twin], 'sf-b') as { findings: SetFinding[] }
    expect(again.findings).toHaveLength(2)
    // A finding without a page still rejects the id anywhere.
    const unscoped = change.findings.map((finding) =>
      finding.kind === 'exclusion' ? { ...finding, scope: {} } : finding,
    )
    expect(regionProposals(both, unscoped, document).every((p) => p.rejected)).toBe(true)
  })

  it('a callout without region is an Issue (R5); an ignored look-alike is none', () => {
    const checks = regionChecks([index], [])
    expect(checks.map((check) => check.entryIds[0])).toEqual([LOST.id])
    expect(checks[0]).toMatchObject({ kind: 'callout-without-region', pageId: 'page-1' })
  })

  it('groups by role and thickness: mats first, a new condition named from the callout', () => {
    const groups = thicknessGroups(regionProposals(index, [], document), document)
    expect(groups.map((group) => group.label)).toEqual(['8\'-0" mat', '14" slab', '3" infill'])
    expect(groups[1].condition).toEqual({ name: '14" Conc slab', existing: false })
  })
})

describe('accepting regions', () => {
  const author = 'Tester'
  const now = '2026-10-16T12:00:00.000Z'

  it('makes Areas in one undo step: folders, conditions with Depth, the column, holes, infill', () => {
    const history = markupHistory()
    const index = indexOf(history.document, [SLAB, INFILL, MAT])
    const proposals = regionProposals(index, [], history.document)
    const plan = planRegionTakeoff(
      history.document,
      proposals.map((proposal) => ({ proposal })),
      index.openings ?? [],
      { author, now },
    )
    expect(plan.report.skipped).toEqual([])
    expect(plan.report.created).toHaveLength(3)
    const result = runPdfCommand(history, plan.mutate!)
    expect(result.status).toBe('committed')
    const document = history.document
    expect(history.canUndo).toBe(true)
    const folders = document.records.takeoffFolders.map((folder) => folder.name).sort()
    expect(folders).toEqual([REGION_REVIEW_NAMES.matFolder, REGION_REVIEW_NAMES.deckFolder])
    const conditions = document.records.measurementTypes.filter((type) =>
      plan.report.conditions.some((item) => item.id === type.id),
    )
    expect(
      conditions
        .map((type) => [type.name, conditionSizeMm(history.document, type, 'depthMm')])
        .sort(),
    ).toEqual([
      ['14" Conc slab', 355.6],
      ['3" Conc on deck', 76.2],
      ['8\'-0" Mat', 2438.4],
    ])
    const accepted = acceptedRegions(document)
    expect([...accepted.keys()].sort()).toEqual([SLAB.id, INFILL.id, MAT.id].sort())
    const slab = document.records.markups.find(
      (markup) => markup.id === accepted.get(SLAB.id),
    ) as PdfMeasurementMarkup
    // The void inside and the infill are holes in the slab; the void outside is not.
    expect((slab.geometry as { loops: unknown[] }).loops).toHaveLength(3)
    expect(document.layers.some((layer) => layer.name === REGION_REVIEW_NAMES.layer)).toBe(true)
    // Proposals now read as accepted.
    expect(regionProposals(index, [], document).every((proposal) => proposal.markupId)).toBe(true)
  })

  it('puts mats and decks in the families the template names, or in a family asked for (CF-5)', () => {
    const history = markupHistory()
    let decks = ''
    runPdfCommand(
      history,
      addTakeoffFolderMutation('Decks', null, { onAdded: (id) => (decks = id) }),
    )
    runPdfCommand(
      history,
      setTakeoffFamilyMutation(decks, { hiddenQuantities: [3], scheduleKinds: ['deck'] }),
    )
    const index = indexOf(history.document, [SLAB, MAT])
    const proposals = regionProposals(index, [], history.document)
    const plan = planRegionTakeoff(
      history.document,
      proposals.map((proposal) => ({ proposal })),
      [],
      { author, now },
    )
    expect(runPdfCommand(history, plan.mutate!).status).toBe('committed')
    const slab = history.document.records.measurementTypes.find((t) => t.name === '14" Conc slab')!
    expect([slab.folderId, slab.hiddenQuantities]).toEqual([decks, [3]])
    const mat = history.document.records.measurementTypes.find((t) => t.name === '8\'-0" Mat')!
    const matFolder = history.document.records.takeoffFolders.find((f) => f.id === mat.folderId)
    expect(matFolder?.name).toBe(REGION_REVIEW_NAMES.matFolder)
    // A family named by the agent takes everything new; one missing is made.
    const other = markupHistory()
    const named = planRegionTakeoff(
      other.document,
      regionProposals(indexOf(other.document, [SLAB, MAT]), [], other.document).map((proposal) => ({
        proposal,
      })),
      [],
      { author, now, family: 'Concrete' },
    )
    expect(runPdfCommand(other, named.mutate!).status).toBe('committed')
    expect(other.document.records.takeoffFolders.map((f) => f.name)).toEqual(['Concrete'])
  })

  it('a new condition takes its group’s tint; a group on an existing condition shows its colour', () => {
    const history = markupHistory()
    const index = indexOf(history.document, [SLAB, INFILL, MAT])
    const proposals = regionProposals(index, [], history.document)
    const groups = thicknessGroups(proposals, history.document)
    expect(groups.map((group) => group.tint)).toEqual(REGION_TINTS.slice(0, 3))
    const tintOf = new Map(groups.map((group) => [group.key, group.tint]))
    const plan = planRegionTakeoff(
      history.document,
      proposals.map((proposal) => ({
        proposal,
        tint: tintOf.get(groupKey(proposal.role, proposal.thicknessMm))!,
      })),
      index.openings ?? [],
      { author, now },
    )
    expect(runPdfCommand(history, plan.mutate!).status).toBe('committed')
    const after = thicknessGroups(proposals, history.document)
    for (const group of after) {
      expect(group.condition.existing).toBe(true)
      const type = history.document.records.measurementTypes.find(
        (t) => group.condition.existing && t.id === group.condition.id,
      )!
      expect(type.style).toMatchObject({ strokeColor: group.tint, fillColor: group.tint })
      expect(group.tint).toBe(tintOf.get(group.key))
    }
  })

  it('writes an opening’s suggestion by name to the holes field holding that choice (HF16)', () => {
    const history = markupHistory()
    runPdfCommand(history, (candidate) => {
      candidate.records.fields = [holesField('Hole type', 0, ['Opening', 'Blockout'])]
    })
    const big = region('region:0:666', '14" CONC SLAB', 'slab', 355.6, rect(20, 20, 200, 200))
    const index = indexOf(history.document, [big])
    const plan = planRegionTakeoff(
      history.document,
      regionProposals(index, [], history.document).map((proposal) => ({ proposal })),
      index.openings ?? [],
      { author, now },
    )
    expect(runPdfCommand(history, plan.mutate!).status).toBe('committed')
    const slab = history.document.records.markups.find(
      (markup) => markup.id === plan.report.created[0].markupId,
    ) as PdfMeasurementMarkup
    // The unlabelled void plain, the OPEN one the field's Opening; no fixed kind is saved.
    expect(slab.geometry).toMatchObject({
      holeFields: [null, null, { 'Hole type': 'Opening' }],
    })
    expect(slab.geometry).not.toHaveProperty('holeKinds')
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })

  it('leaves a suggested hole plain when no holes field of the family holds the choice (HF16)', () => {
    const history = markupHistory()
    runPdfCommand(history, (candidate) => {
      candidate.records.fields = [
        holesField('Other words', 0, ['Shaft']),
        // Used by another family, so it does not reach this condition's.
        holesField('Elsewhere', 1, ['Opening'], ['another-family']),
        // Holds the name, for no other family: the choice does not reach it either.
        {
          ...holesField('Limited', 2, []),
          choices: [{ id: 'limited', name: 'Opening', usedBy: ['another-family'] }],
        },
      ]
      candidate.records.takeoffFolders.push({ id: 'another-family', name: 'Another' } as never)
    })
    const big = region('region:0:666', '14" CONC SLAB', 'slab', 355.6, rect(20, 20, 200, 200))
    const index = indexOf(history.document, [big])
    const plan = planRegionTakeoff(
      history.document,
      regionProposals(index, [], history.document).map((proposal) => ({ proposal })),
      index.openings ?? [],
      { author, now },
    )
    expect(runPdfCommand(history, plan.mutate!).status).toBe('committed')
    const slab = history.document.records.markups.find(
      (markup) => markup.id === plan.report.created[0].markupId,
    ) as PdfMeasurementMarkup
    expect((slab.geometry as { loops: unknown[] }).loops).toHaveLength(3)
    expect(slab.geometry).not.toHaveProperty('holeFields')
    expect(slab.geometry).not.toHaveProperty('holeKinds')
  })

  it('takes the first holes field holding the choice, in list order; a tags field as a list (HF16)', () => {
    const history = markupHistory()
    runPdfCommand(history, (candidate) => {
      candidate.records.fields = [
        holesField('No such choice', 0, ['Blockout']),
        { ...holesField('Tags', 1, ['Opening']), several: 'tags' },
        holesField('Later', 2, ['Opening']),
      ]
    })
    const big = region('region:0:666', '14" CONC SLAB', 'slab', 355.6, rect(20, 20, 200, 200))
    const index = indexOf(history.document, [big])
    const plan = planRegionTakeoff(
      history.document,
      regionProposals(index, [], history.document).map((proposal) => ({ proposal })),
      index.openings ?? [],
      { author, now },
    )
    expect(runPdfCommand(history, plan.mutate!).status).toBe('committed')
    const slab = history.document.records.markups.find(
      (markup) => markup.id === plan.report.created[0].markupId,
    ) as PdfMeasurementMarkup
    expect(slab.geometry).toMatchObject({ holeFields: [null, null, { Tags: ['Opening'] }] })
  })

  it('a stepped slab inside the main slab is its own Area and an "other slab" hole in it (SYM-3, S4)', () => {
    const history = markupHistory()
    runPdfCommand(history, (candidate) => {
      candidate.records.fields = [holesField('Hole type', 0, ['Opening', 'Other slab'])]
    })
    const main = region('region:0:777', '10" SLAB', 'slab', 254, rect(20, 20, 200, 200))
    const stepped = region('region:0:888', '8" SLAB', 'slab', 203.2, rect(100, 100, 140, 140))
    // A face given its thickness across a step: medium confidence, not pre-checked.
    const across: IndexedPageRegion = {
      ...region('region:0:999', '8" SLAB', 'slab', 254, rect(110, 30, 130, 50), 0.6),
      fromStep: {
        text: '8" SLAB',
        thicknessMm: 203.2,
        depthMm: 50.8,
        depthText: '2"',
        side: 'high',
        steps: 1,
      },
    }
    const index = { ...indexOf(history.document, [main, stepped, across]), openings: [] }
    const proposals = regionProposals(index, [], history.document)
    // Named with its own thickness; medium, so not pre-checked.
    expect(proposals.find((p) => p.entryId === across.id)).toMatchObject({
      level: 'medium',
      text: '10" SLAB',
    })
    expect(fromStepText(across.fromStep!)).toContain('across a 2" step, on its high side')
    const plan = planRegionTakeoff(
      history.document,
      proposals.map((proposal) => ({ proposal })),
      [],
      { author, now },
    )
    expect(plan.report.holesLeftOut).toEqual([])
    expect(runPdfCommand(history, plan.mutate!).status).toBe('committed')
    const accepted = acceptedRegions(history.document)
    const area = (id: string) =>
      history.document.records.markups.find(
        (markup) => markup.id === accepted.get(id),
      ) as PdfMeasurementMarkup
    // The main slab keeps its outer outline; both stepped parts are holes, written by name.
    expect(area(main.id).geometry).toMatchObject({
      holeFields: [null, { 'Hole type': 'Other slab' }, { 'Hole type': 'Other slab' }],
    })
    expect(area(main.id).geometry).not.toHaveProperty('holeKinds')
    expect((area(main.id).geometry as { loops: unknown[] }).loops).toHaveLength(3)
    expect((area(stepped.id).geometry as { loops: unknown[] }).loops).toHaveLength(1)
    const depth = (id: string) =>
      conditionSizeMm(history.document, { id: area(id).typeId! }, 'depthMm')
    expect(depth(main.id)).toBe(254)
    expect(depth(stepped.id)).toBe(203.2)
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })

  it('prefers an existing condition of that depth in its folder; accepting again updates the Area', () => {
    const history = markupHistory()
    const first = planRegionTakeoff(
      history.document,
      [{ proposal: regionProposals(indexOf(history.document, [SLAB]), [], history.document)[0] }],
      [],
      { author, now },
    )
    runPdfCommand(history, first.mutate!)
    const made = history.document.records.measurementTypes.find(
      (type) => type.name === '14" Conc slab',
    )!
    // WE8: no condition is "priced first"; one of the same depth in the role's folder wins over
    // one elsewhere, so the condition made moved out loses to another in the folder.
    const other = { ...structuredClone(made), id: 'other', name: 'Slab 14 in (other)' }
    const added = runPdfCommand(history, (candidate) => {
      const own = candidate.records.measurementTypes.find((type) => type.id === made.id)!
      delete own.folderId
      delete own.order
      candidate.records.measurementTypes.push(structuredClone(other))
    })
    expect(added.status).toBe('committed')
    expect(conditionFor(history.document, 'slab', 355.6)?.id).toBe('other')
    const moved = {
      ...SLAB,
      candidates: [{ ...SLAB.candidates[0], outline: rect(20, 20, 110, 110) }],
    }
    const again = planRegionTakeoff(
      history.document,
      [{ proposal: regionProposals(indexOf(history.document, [moved]), [], history.document)[0] }],
      [],
      { author, now },
    )
    expect(again.report.created).toEqual([])
    expect(again.report.updated[0].changed.sort()).toEqual(['condition', 'geometry'])
  })

  it('accepting again keeps a hole’s own value and suggests only for a hole with none (HF16)', () => {
    const history = markupHistory()
    runPdfCommand(history, (candidate) => {
      candidate.records.fields = [holesField('Hole type', 0, ['Opening', 'Blockout'])]
    })
    const big = region('region:0:666', '14" CONC SLAB', 'slab', 355.6, rect(20, 20, 200, 200))
    const index = indexOf(history.document, [big])
    const first = planRegionTakeoff(
      history.document,
      regionProposals(index, [], history.document).map((proposal) => ({ proposal })),
      index.openings ?? [],
      { author, now },
    )
    runPdfCommand(history, first.mutate!)
    const id = first.report.created[0].markupId
    // A person calls the suggested Opening a Blockout.
    runPdfCommand(history, (candidate) => {
      const area = candidate.records.markups.find((markup) => markup.id === id)!
      ;(
        area as PdfMeasurementMarkup & { geometry: { holeFields: unknown[] } }
      ).geometry.holeFields[2] = { 'Hole type': 'Blockout' }
    })
    const moved = {
      ...big,
      candidates: [{ ...big.candidates[0], outline: rect(20, 20, 205, 205) }],
    }
    const movedIndex = indexOf(history.document, [moved])
    const again = planRegionTakeoff(
      history.document,
      regionProposals(movedIndex, [], history.document).map((proposal) => ({ proposal })),
      movedIndex.openings ?? [],
      { author, now },
    )
    expect(again.report.updated[0].changed).toContain('geometry')
    expect(runPdfCommand(history, again.mutate!).status).toBe('committed')
    const slab = history.document.records.markups.find(
      (markup) => markup.id === id,
    ) as PdfMeasurementMarkup
    expect(slab.geometry).toMatchObject({ holeFields: [null, null, { 'Hole type': 'Blockout' }] })
  })

  it('two callouts into one face are one proposal and one Area', () => {
    const history = markupHistory()
    const twin = { ...region('region:0:121', '14" CONC SLAB', 'slab', 355.6, null, 0.95) }
    twin.candidates = [{ ...SLAB.candidates[0], outline: rect(20.1, 20, 120, 120.2) }]
    const index = { ...indexOf(history.document, [SLAB, twin]), openings: [] }
    const proposals = regionProposals(index, [], history.document)
    // The more confident one stays.
    expect(proposals.map((p) => p.entryId)).toEqual([twin.id])
    // Accepted together anyway (an agent naming both): one Area, the second skipped.
    const plan = planRegionTakeoff(
      history.document,
      [SLAB, twin].map((entry) => ({
        proposal: { ...proposals[0], entryId: entry.id, region: entry },
      })),
      [],
      { author, now },
    )
    expect(plan.report.created).toHaveLength(1)
    expect(plan.report.skipped.map((item) => item.entryId)).toEqual([twin.id])
    // A different thickness on the same face stays for the user to choose.
    const thicker = region('region:0:131', '16" CONC SLAB', 'slab', 406.4, rect(20, 20, 120, 120))
    expect(
      regionProposals({ ...index, regions: [SLAB, thicker] }, [], history.document),
    ).toHaveLength(2)
  })

  it('a page read again (new entry ids) finds its Area by face: updated, not added', () => {
    const history = markupHistory()
    const first = planRegionTakeoff(
      history.document,
      [{ proposal: regionProposals(indexOf(history.document, [SLAB]), [], history.document)[0] }],
      [],
      { author, now },
    )
    runPdfCommand(history, first.mutate!)
    const reread = {
      ...SLAB,
      id: 'region:0:fff',
      boxMm: { minX: 11, minY: 10, maxX: 31, maxY: 13 },
    }
    const index = { ...indexOf(history.document, [reread]), openings: [] }
    const proposal = regionProposals(index, [], history.document)[0]
    expect(proposal.markupId).toBe(first.report.created[0].markupId)
    const again = planRegionTakeoff(history.document, [{ proposal }], [], { author, now })
    expect(again.report.created).toEqual([])
    expect(again.report.updated[0].changed).toEqual(['callout'])
    runPdfCommand(history, again.mutate!)
    const areas = history.document.records.markups.filter((m) => m.kind === 'measure-area')
    expect(areas).toHaveLength(1)
    // Its cell now names the new entry.
    expect([...acceptedRegions(history.document).keys()]).toEqual([reread.id])
  })

  it('skips a missing candidate and an outline that is no region', () => {
    const history = markupHistory()
    const proposal = regionProposals(indexOf(history.document, [SLAB]), [], history.document)[0]
    const plan = planRegionTakeoff(
      history.document,
      [
        { proposal, candidate: 3 },
        {
          proposal: { ...proposal, entryId: 'region:0:999' },
          outline: [
            { x: 0, y: 0 },
            { x: 10, y: 10 },
            { x: 10, y: 0 },
            { x: 0, y: 10 },
          ],
        },
      ],
      [],
      { author, now },
    )
    expect(plan.report.skipped.map((item) => item.entryId)).toEqual([SLAB.id, 'region:0:999'])
    expect(plan.mutate).toBeNull()
  })
})

describe('the review strip on twin floors (R9)', () => {
  const author = 'Tester'
  // Two pages whose regions read the same entry id (twin floors of two sheet files).
  const history = markupHistory()
  const document = history.document
  const twin = { ...SLAB, pageId: 'page-2' }
  const index = { ...indexOf(document, [SLAB, twin]), regionPages: ['page-1', 'page-2'] }
  const proposals = regionProposals(index, [], document)
  const state: RegionReviewState = {
    open: true,
    pageIds: ['page-1', 'page-2'],
    checked: null,
    selectedId: null,
    candidateOf: {},
    mapping: {},
    message: null,
    picking: false,
    drawingEdge: false,
    edgeStart: null,
    pick: null,
    showEdges: false,
  }

  it('keys each row by its page: checks, selection and overlay items stay apart', () => {
    expect(proposals.map((p) => p.pageId)).toEqual(['page-1', 'page-2'])
    const keys = proposals.map(proposalKey)
    expect(new Set(keys).size).toBe(2)
    expect([...checkedIds(state, proposals)]).toEqual(keys)
    expect(selectedProposal(proposals, { selectedId: keys[1]! })?.pageId).toBe('page-2')
    expect(proposalsOfKeys(proposals, [keys[1]!]).map((p) => p.pageId)).toEqual(['page-2'])
    const items = regionOverlayItems(proposals, [], state, [])
    expect(items.get('page-1')?.[0]?.id).toBe(keys[0])
    expect(items.get('page-2')?.[0]?.id).toBe(keys[1])
  })

  it('accepting one twin takes off its page only, with its own candidate', () => {
    const key = proposalKey(proposals[1]!)
    const plan = reviewTakeoff(document, proposals, [key], state, [], author)
    expect(plan.report.created).toHaveLength(1)
    runPdfCommand(history, plan.mutate!)
    const areas = history.document.records.markups.filter((m) => m.kind === 'measure-area')
    expect(areas.map((area) => area.pageId)).toEqual(['page-2'])
    // Accepted on its page only: the other twin's row stays open.
    expect(
      regionProposals(index, [], history.document).map((p) => [p.pageId, !!p.markupId]),
    ).toEqual([
      ['page-1', false],
      ['page-2', true],
    ])
    // A candidate chosen for one twin is not the other's.
    const chosen = { ...state, candidateOf: { [key]: 3 } }
    const other = reviewTakeoff(
      document,
      proposals,
      [proposalKey(proposals[0]!)],
      chosen,
      [],
      author,
    )
    expect(other.report.skipped).toEqual([])
  })
})
