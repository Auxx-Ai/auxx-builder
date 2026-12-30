/**
 * The Set's edge rules as the readers take them: which ignores apply to a page, the basis entries
 * are current against, and the edits of the rules.
 */
import { describe, expect, it } from 'vitest'
import { PDF_REGION_SYMBOLS } from '../../config/pdf-policy'
import type { SetRegionEdges } from '../../persistence/set-region-edges'
import {
  ignoreLabel,
  ignoresFor,
  parseLayerNames,
  regionEdgeInputFor,
  regionEdgesBasis,
  signatureLabel,
  withAnnotationLayers,
  withIgnore,
  withoutIgnore,
} from './region-edges'

const at = '2026-10-21T10:00:00.000Z'
const rules: SetRegionEdges = {
  ignores: [
    { id: 'i1', documentId: 'pdf-a', pageId: 'p1', segments: [7, 3], createdAt: at },
    { id: 'i2', documentId: 'pdf-a', pageId: 'p1', signature: 'shape:ab12', createdAt: at },
    { id: 'i3', signature: 'style:0.08:#000000:-:solid', createdAt: at },
    { id: 'i4', documentId: 'pdf-b', pageId: 'p1', segments: [1], createdAt: at },
  ],
}

describe('the edge rules of a page', () => {
  it('takes the page’s ignores and the set-wide ones, not another PDF’s', () => {
    expect(ignoresFor(rules, 'pdf-a', 'p1').map((ignore) => ignore.id)).toEqual(['i1', 'i2', 'i3'])
    expect(ignoresFor(rules, 'pdf-a', 'p2').map((ignore) => ignore.id)).toEqual(['i3'])
    expect(regionEdgeInputFor(rules, 'pdf-a', 'p1').ignore).toEqual({
      segments: [3, 7],
      signatures: ['shape:ab12', 'style:0.08:#000000:-:solid'],
    })
    expect(regionEdgeInputFor(undefined, 'pdf-a', 'p1')).toEqual({})
    expect(regionEdgeInputFor(rules, 'pdf-c', 'p9', { oc1: 'S-ANNO' })).toEqual({
      ignore: { segments: [], signatures: ['style:0.08:#000000:-:solid'] },
      layerNames: { oc1: 'S-ANNO' },
    })
  })

  it('is current against a basis: empty without rules, changed by each rule, not by the file’s layers', () => {
    expect(regionEdgesBasis({})).toBe('')
    expect(
      regionEdgesBasis({ annotationLayers: [...PDF_REGION_SYMBOLS.annotationLayerNames] }),
    ).toBe('')
    expect(regionEdgesBasis({ layerNames: { oc1: 'X' } })).toBe('')
    const page = regionEdgesBasis(regionEdgeInputFor(rules, 'pdf-a', 'p1'))
    const other = regionEdgesBasis(regionEdgeInputFor(rules, 'pdf-a', 'p2'))
    expect(page).not.toBe('')
    expect(other).not.toBe(page)
    expect(regionEdgesBasis({ annotationLayers: ['ANNO'] })).not.toBe('')
    // A set-wide ignore removed changes every page's basis.
    const fewer = withoutIgnore(rules, 'i3')
    expect(regionEdgesBasis(regionEdgeInputFor(fewer, 'pdf-a', 'p2'))).toBe('')
  })
})

describe('editing the edge rules', () => {
  it('adds an ignore once per scope and signature, removes one by id', () => {
    const similar = { id: 'n1', signature: 'shape:ab12', createdAt: at }
    const once = withIgnore(rules, similar)
    expect(once.ignores).toHaveLength(5)
    expect(withIgnore(once, { ...similar, id: 'n2' }).ignores).toHaveLength(5)
    // The same signature on a page is another scope.
    expect(
      withIgnore(once, { ...similar, id: 'n3', documentId: 'pdf-b', pageId: 'p2' }).ignores,
    ).toHaveLength(6)
    expect(withIgnore(undefined, similar)).toEqual({ ignores: [similar] })
    expect(withoutIgnore(once, 'n1').ignores).toEqual(rules.ignores)
  })

  it('sets and resets the annotation layer names from typed text', () => {
    expect(parseLayerNames(' anno, SYMB;tag\n anno ,, ')).toEqual(['ANNO', 'SYMB', 'TAG'])
    expect(withAnnotationLayers(rules, ['ANNO']).annotationLayers).toEqual(['ANNO'])
    expect(withAnnotationLayers({ annotationLayers: ['ANNO'] }, null)).toEqual({})
  })

  it('names ignores and signatures in words', () => {
    expect(signatureLabel('shape:ab12')).toBe('Symbols of this shape')
    expect(signatureLabel('style:0.08:#000000:-:dash')).toBe('Lines 0.08 mm, #000000, dashed')
    const page = () => 'S-201.pdf, page 2'
    expect(ignoreLabel(rules.ignores![0], page)).toBe('Line (2 lines), S-201.pdf, page 2')
    expect(ignoreLabel(rules.ignores![2], page)).toBe('Lines 0.08 mm, #000000, every page')
  })
})
