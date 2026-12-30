/**
 * New sizes…: a pasted list reads as names and sizes, each size becomes a condition of the family
 * with the family's values and a color of its own, in one undo step; and a family names the
 * schedules whose conditions land in it.
 */
import { conditionSizes } from '../model/measurement-type'
import { describe, expect, it } from 'vitest'
import { scheduleFamilyFolder } from '../model/condition-family'
import { pdfDocumentErrors } from '../model/validation'
import {
  addFamilySizesMutation,
  familySizeSides,
  familySizeValues,
  parseSizeList,
  parseSizeText,
  sizeInName,
} from './family-sizes'
import { type PdfHistory, runPdfCommand } from './history'
import { addTakeoffFolderMutation, setTakeoffFamilyMutation } from './takeoff'
import { markupHistory, T0, testId } from './test-fixtures'

const opts = { newId: testId, now: T0 }
const run = (history: PdfHistory, mutation: Parameters<typeof runPdfCommand>[1]) => {
  const result = runPdfCommand(history, mutation)
  if (result.status !== 'committed')
    throw new Error(result.status === 'rejected' ? result.errors[0] : result.status)
}
const FAMILY_HIDES = [3] as (1 | 2 | 3)[]

function beams() {
  const history = markupHistory()
  let folder = ''
  run(history, addTakeoffFolderMutation('Beams', null, { ...opts, onAdded: (id) => (folder = id) }))
  run(history, setTakeoffFamilyMutation(folder, { hiddenQuantities: FAMILY_HIDES }))
  return { history, folder }
}

describe('sizeInName (WB80)', () => {
  const inches = (...sizes: number[]) => sizes.map((side) => Math.round(side * 25400) / 1000)
  const sides = (name: string) => sizeInName(name)?.sides ?? null

  it('reads the names seen on the job: first side, then second, bare numbers in inches', () => {
    expect(sides('Beam B14 12×24')).toEqual(inches(12, 24))
    expect(sides('Beam B5 24×38')).toEqual(inches(24, 38))
    expect(sides(`Beam B62 4'-0"×2'-0"`)).toEqual(inches(48, 24))
    expect(sides(`Beam B41 4'-0"×1'-10.5"`)).toEqual(inches(48, 22.5))
    expect(sides('Beam VB1 8×42')).toEqual(inches(8, 42))
    expect(sides(`Column C4 2'-6"×4'-0"`)).toEqual(inches(30, 48))
    expect(sides('18"x48"')).toEqual(inches(18, 48))
  })

  it('says what it read', () => {
    expect(sizeInName(`Beam B41 4'-0"×1'-10.5" typ.`)?.text).toBe(`4'-0"×1'-10.5"`)
    expect(sizeInName('Beam B14 12 x 24')?.text).toBe('12 x 24')
  })

  it('takes a typed prime or curly quote as a foot and inch mark', () => {
    expect(sides('Column 2′-6″×4′-0″')).toEqual(inches(30, 48))
    expect(sides('Column 2’-6”×4’-0”')).toEqual(inches(30, 48))
  })

  it('reads one side only when it says it is a length', () => {
    expect(sides('8" PT Deck')).toEqual(inches(8))
    expect(sides(`Shotcrete 1'-0"`)).toEqual(inches(12))
    expect(sides('Beam B14')).toBeNull()
    expect(sides('Level 8 deck')).toBeNull()
  })

  it('never takes a mark for a size', () => {
    expect(sides('B14x24')).toBeNull()
    expect(sides('Beam B14')).toBeNull()
    expect(sides('Column C4')).toBeNull()
    expect(sides('Mark 5A-3')).toBeNull()
  })

  it('leaves a name it cannot read one way', () => {
    expect(sides('Spread footing 6x6x18')).toBeNull()
    expect(sides('Spread footing 6 x 6 x 18')).toBeNull()
    expect(sides('Beam 12×24 or 18×30')).toBeNull()
    expect(sides('Beam 12x24, 12×24')).toEqual(inches(12, 24))
    expect(sides('')).toBeNull()
  })
})

describe('parseSizeList', () => {
  it('reads a comma list, lines, spaced sizes, names of several words and spreadsheet cells', () => {
    const { sizes, errors } = parseSizeList(
      'B1 24×30, B2 18 x 36\nBeam B3 12 16\nB4\t10\t20\nG1 600x900',
      null,
    )
    expect(errors).toEqual([])
    expect(sizes).toEqual([
      { name: 'B1', sides: [609.6, 762] },
      { name: 'B2', sides: [457.2, 914.4] },
      { name: 'Beam B3', sides: [304.8, 406.4] },
      { name: 'B4', sides: [254, 508] },
      { name: 'G1', sides: [600, 900] },
    ])
    expect(parseSizeList('S1 200', 'mm').sizes).toEqual([{ name: 'S1', sides: [200] }])
    expect(parseSizeList('B9 wide', null).errors).toEqual(['B9 wide'])
  })

  it('gives each kind its sides', () => {
    expect(familySizeValues('measure-polylength', [600, 900])).toMatchObject({
      drawAs: 'band',
      thicknessMm: 600,
      quantities: { heightMm: 900 },
    })
    expect(familySizeValues('measure-count', [500])).toEqual({
      countShape: 'round',
      countDiameterMm: 500,
    })
    expect(familySizeValues('measure-area', [200])).toEqual({ quantities: { depthMm: 200 } })
  })
})

describe('addFamilySizesMutation', () => {
  it('adds every size with the family’s values, in distinct colors, as one undo step', () => {
    const { history, folder } = beams()
    const before = history.document.records.measurementTypes.length
    const { sizes } = parseSizeList('B1 24x30, B2 18x36', null)
    run(history, addFamilySizesMutation(folder, 'measure-polylength', sizes, opts))
    const made = history.document.records.measurementTypes.filter((t) => t.folderId === folder)
    expect(made.map((t) => t.name)).toEqual(['B1', 'B2'])
    expect(made.map((t) => t.hiddenQuantities)).toEqual([FAMILY_HIDES, FAMILY_HIDES])
    expect(made[0].thicknessMm).toBe(609.6)
    expect(conditionSizes(made[1]).heightMm).toBe(914.4)
    expect(made[0].style.strokeColor).not.toBe(made[1].style.strokeColor)
    expect(pdfDocumentErrors(history.document)).toEqual([])
    history.undo()
    expect(history.document.records.measurementTypes.length).toBe(before)
  })

  it('gives a perimeter size its Height (schema 57: its Wall area)', () => {
    const { history, folder } = beams()
    run(
      history,
      addFamilySizesMutation(folder, 'measure-perimeter', [{ name: 'W1', sides: [3000] }], opts),
    )
    const made = history.document.records.measurementTypes.find((t) => t.folderId === folder)!
    expect(made.kind).toBe('measure-perimeter')
    expect(conditionSizes(made).heightMm).toBe(3000)
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })

  it('refuses a name the kind already has', () => {
    const { history, folder } = beams()
    run(history, addFamilySizesMutation(folder, 'measure-polylength', [{ name: 'B1', sides: [] }]))
    const result = runPdfCommand(
      history,
      addFamilySizesMutation(folder, 'measure-polylength', [{ name: 'b1', sides: [] }]),
    )
    expect(result.status).toBe('rejected')
  })
})

describe('schedule families', () => {
  it('saves the schedule kinds on the family and finds the family by kind', () => {
    const { history, folder } = beams()
    run(
      history,
      setTakeoffFamilyMutation(folder, { hiddenQuantities: FAMILY_HIDES, scheduleKinds: ['beam'] }),
    )
    const folders = history.document.records.takeoffFolders
    expect(scheduleFamilyFolder(folders, 'beam')?.id).toBe(folder)
    expect(scheduleFamilyFolder(folders, 'column')).toBeUndefined()
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })
})

describe('parseSizeText', () => {
  it('reads a length with a fraction as one side', () => {
    for (const text of [`4'-4 1/2"`, `4'-4 1/2`, `4' 4 1/2"`, `4′-4 1/2″`, `4 ft 4 1/2 in`])
      expect(parseSizeText(text, null)).toEqual([1333.5])
    expect(parseSizeText(`4 1/2"`, null)).toEqual([114.3])
    expect(parseSizeText('4 1/2', null)).toEqual([114.3])
  })
  it('still parts two sides', () => {
    expect(parseSizeText('24 30', null)).toEqual([609.6, 762])
    expect(parseSizeText('24 x 30', null)).toEqual([609.6, 762])
    expect(parseSizeText('10 1/2 x 12 1/4', null)).toEqual([266.7, 311.15])
    expect(parseSizeText(`3'-4 1/2"×4'-4 1/2"`, null)).toEqual([1028.7, 1333.5])
    expect(parseSizeText(`2'-0" 3'-0"`, null)).toEqual([609.6, 914.4])
  })
  it('leaves what is no size', () => {
    expect(parseSizeText('24 30 1/2', null)).toBeNull()
    expect(parseSizeText('600', null)).toEqual([600])
  })
})

describe('the sides of a size by kind (PO14)', () => {
  it('names a Linear’s second side Height, which it always wrote', () => {
    expect(familySizeSides('measure-polylength')).toEqual(['Width', 'Height'])
    expect(familySizeValues('measure-polylength', [600, 750])).toMatchObject({
      thicknessMm: 600,
      quantities: { heightMm: 750 },
    })
  })

  it('names an Area’s one side Thickness, the fixed depthMm', () => {
    expect(familySizeSides('measure-area')).toEqual(['Thickness'])
    expect(familySizeValues('measure-area', [200])).toEqual({ quantities: { depthMm: 200 } })
  })
})
