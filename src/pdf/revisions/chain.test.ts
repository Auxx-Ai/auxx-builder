/**
 * Revision alignments on the register: composition across three revisions, chains that stop
 * (failed, missing, stale), the edits that write a record and confirm one from picked points, and
 * records mapped through a transform.
 */
import { describe, expect, it } from 'vitest'
import { createProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import { projectRegisterErrors, type RevisionAlignment } from '../../persistence/project-register'
import type { PdfCalibration } from '../model/calibration'
import type { PdfMarkup } from '../model/markup'
import { applySimilarity, type PdfSimilarityTransform } from '../model/page-alignment'
import {
  confirmRevisionAlignment,
  REVISION_ALIGNMENT_REFUSALS,
  revisionChain,
  withRevisionAlignment,
} from './chain'
import { mappedCalibration, mappedMarkup } from './map-records'

const T1: PdfSimilarityTransform = { scale: 1, rotationDeg: 0, translateMm: { x: 10, y: -5 } }
const T2: PdfSimilarityTransform = { scale: 0.5, rotationDeg: 90, translateMm: { x: 300, y: 20 } }

const record = (
  fromRevision: string,
  transform: PdfSimilarityTransform,
  confidence: RevisionAlignment['confidence'] = 'auto-good',
): RevisionAlignment => ({ fromRevision, transform, method: 'grid', residualMm: 0.1, confidence })

const sheet = (second?: RevisionAlignment, third?: RevisionAlignment) => ({
  revisions: [
    { documentId: 'd1', pageId: 'r1', issueId: 'i1' },
    { documentId: 'd2', pageId: 'r2', issueId: 'i1', ...(second ? { alignment: second } : {}) },
    { documentId: 'd3', pageId: 'r3', issueId: 'i1', ...(third ? { alignment: third } : {}) },
  ],
})

describe('revisionChain', () => {
  it('composes the records across three revisions', () => {
    const s = sheet(record('r1', T1), record('r2', T2, 'auto-poor'))
    const from1 = revisionChain(s, 'r1')
    expect(from1.kind).toBe('mapped')
    if (from1.kind !== 'mapped') return
    expect(from1.confidence).toBe('auto-poor')
    for (const p of [
      { x: 0, y: 0 },
      { x: 120, y: 45 },
      { x: -30, y: 800 },
    ]) {
      const twice = applySimilarity(T2, applySimilarity(T1, p))
      const once = applySimilarity(from1.transform, p)
      expect(once.x).toBeCloseTo(twice.x, 9)
      expect(once.y).toBeCloseTo(twice.y, 9)
    }
    const from2 = revisionChain(s, 'r2')
    expect(from2).toMatchObject({ kind: 'mapped', transform: T2 })
    expect(revisionChain(s, 'r3')).toEqual({ kind: 'current' })
    expect(revisionChain(s, 'nope')).toEqual({ kind: 'unknown' })
  })

  it('stops at a failed, missing or stale record', () => {
    expect(revisionChain(sheet(record('r1', T1, 'failed'), record('r2', T2)), 'r1')).toEqual({
      kind: 'stays',
      reason: 'failed',
      at: 'r2',
    })
    // From r2 the failed link is behind: it maps.
    expect(revisionChain(sheet(record('r1', T1, 'failed'), record('r2', T2)), 'r2').kind).toBe(
      'mapped',
    )
    expect(revisionChain(sheet(record('r1', T1)), 'r1')).toEqual({
      kind: 'stays',
      reason: 'pending',
      at: 'r3',
    })
    expect(revisionChain(sheet(record('r1', T1), record('r1', T2)), 'r1')).toMatchObject({
      reason: 'pending',
      at: 'r3',
    })
  })
})

const project = (): ProjectDocument => ({
  ...createProjectDocument({ name: 'P', documentId: 'p1' }),
  issues: [{ id: 'i1', name: 'Issue 1', date: '2026-09-01', documentIds: ['d1'] }],
  sheets: [{ id: 's1', number: 'A-101', ...sheet() }],
})

describe('withRevisionAlignment and confirmRevisionAlignment', () => {
  it('writes a valid record from the revision before', () => {
    const next = withRevisionAlignment(project(), 's1', 'r3', {
      transform: T2,
      method: 'title-block',
      residualMm: 0.3,
      confidence: 'auto-poor',
    }) as ProjectDocument
    expect(next.sheets![0].revisions[2].alignment).toMatchObject({ fromRevision: 'r2' })
    expect(projectRegisterErrors(next.sheets, next.issues)).toEqual([])
    expect(
      withRevisionAlignment(next, 's1', 'r3', { ...next.sheets![0].revisions[2].alignment! }),
    ).toBe(next)
  })

  it('refuses the first revision, an unknown sheet or revision', () => {
    const alignment = {
      transform: T1,
      method: 'grid' as const,
      residualMm: 0,
      confidence: 'auto-good' as const,
    }
    expect(withRevisionAlignment(project(), 's1', 'r1', alignment)).toBe(
      REVISION_ALIGNMENT_REFUSALS.first,
    )
    expect(withRevisionAlignment(project(), 'x', 'r2', alignment)).toBe(
      REVISION_ALIGNMENT_REFUSALS.noSheet,
    )
    expect(withRevisionAlignment(project(), 's1', 'x', alignment)).toBe(
      REVISION_ALIGNMENT_REFUSALS.noRevision,
    )
  })

  it('confirms from three picked points (Align pages), replacing a failed record', () => {
    const failed = withRevisionAlignment(project(), 's1', 'r2', {
      transform: T1,
      method: 'grid',
      residualMm: 4,
      confidence: 'failed',
    }) as ProjectDocument
    const pairs = [
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 0, y: 300 },
    ].map((older) => ({ older, newer: applySimilarity(T2, older) }))
    const next = confirmRevisionAlignment(failed, {
      sheetId: 's1',
      pageId: 'r2',
      pairs,
      by: 'Ann',
    }) as ProjectDocument
    const alignment = next.sheets![0].revisions[1].alignment!
    expect(alignment).toMatchObject({
      fromRevision: 'r1',
      method: 'points',
      confidence: 'confirmed',
      confirmedBy: 'Ann',
      points: pairs,
    })
    expect(alignment.transform.scale).toBeCloseTo(0.5)
    expect(alignment.residualMm).toBeLessThan(1e-9)
    expect(projectRegisterErrors(next.sheets, next.issues)).toEqual([])
    expect(revisionChain(next.sheets![0], 'r1')).toMatchObject({ kind: 'stays', reason: 'pending' })
    expect(revisionChain(next.sheets![0], 'r1').kind).not.toBe('mapped')
    expect(
      typeof confirmRevisionAlignment(failed, {
        sheetId: 's1',
        pageId: 'r2',
        pairs: pairs.slice(0, 1),
        by: 'Ann',
      }),
    ).toBe('string')
  })
})

describe('records mapped through a transform', () => {
  it('maps a calibration’s outline and points and divides its ratio by the scale', () => {
    const calibration: PdfCalibration = {
      id: 'c',
      pageId: 'r1',
      region: {
        name: 'Detail',
        outline: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
      },
      ratio: 48,
      source: { kind: 'points', a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, realMm: 480 },
      format: {} as PdfCalibration['format'],
    }
    const mapped = mappedCalibration(calibration, T2, 'r2')
    expect(mapped.pageId).toBe('r2')
    expect(mapped.ratio).toBe(96)
    expect(mapped.region!.outline[1]).toEqual(applySimilarity(T2, { x: 10, y: 0 }))
    expect(mapped.source).toMatchObject({ a: applySimilarity(T2, { x: 0, y: 0 }), realMm: 480 })
  })

  it('maps a markup and a measurement’s own scale', () => {
    const markup = {
      id: 'm',
      kind: 'line',
      pageId: 'r1',
      geometry: { start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
      ownScale: { ratio: 10, source: { kind: 'preset', presetId: 'x' }, format: {} },
    } as unknown as PdfMarkup
    const mapped = mappedMarkup(markup, T2, 'r2') as unknown as {
      pageId: string
      geometry: { end: { x: number; y: number } }
      ownScale: { ratio: number }
    }
    expect(mapped.pageId).toBe('r2')
    expect(mapped.geometry.end.x).toBeCloseTo(applySimilarity(T2, { x: 10, y: 0 }).x)
    expect(mapped.ownScale.ratio).toBe(20)
  })
})
