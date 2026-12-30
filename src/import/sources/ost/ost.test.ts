import { describe, expect, it } from 'vitest'
import { takeoffPackageErrors, takeoffQuantities } from '../../takeoff-package'
import { detect, isBackupName } from './detect'
import { ostCalibration, ostGeometry, parsePosition } from './geometry'
import { ostSlot } from './measures'
import { colorRef, OST_REQUIRED, ostBidQuestion, readOstPackage } from './read'
import { type OstRow, arrayTables } from './tables'

const ascii = (text: string) => new TextEncoder().encode(text)

/** A small OST bid: two pages at 1/16" = 1'-0", two areas, a linear, an area and a count. */
function database(extra: Record<string, OstRow[]> = {}) {
  return {
    SchemaRegistry: [{ Version: 23 }, { Version: 79 }],
    Bids: [{ UID: 1, BidNo: 1, JobName: 'Tower', ScaleFactor1: 0.125, ScaleFactor2: 12 }],
    BidPages: [
      {
        UID: 201,
        BidUID: 1,
        Name: 'L2',
        ImagePath: 'X:\\Jobs\\Converted\\Plans(2).tif',
        ScaleFactor1: 0.0625,
        ScaleFactor2: 12,
        Width: 42,
        Height: 30,
        Sequence: 2,
      },
      {
        UID: 200,
        BidUID: 1,
        Name: 'FND/L1',
        ImagePath: 'X:\\Jobs\\Converted\\Plans(1).tif',
        ScaleFactor1: 0.0625,
        ScaleFactor2: 12,
        Width: 42,
        Height: 30,
        Sequence: 1,
      },
    ],
    BidAreas: [
      { UID: 53, BidUID: 1, Name: 'L2', Sequence: 1 },
      { UID: 52, BidUID: 1, Name: 'FND/L1', Sequence: 0 },
    ],
    CdnTypes: [
      { UID: 1, Name: '30 - Mat Foundation' },
      { UID: 2, Name: '34 - Walls' },
      { UID: 3, Name: 'Unused' },
    ],
    BidLayers: [
      {
        UID: 1,
        BidUID: null,
        IsTemplate: true,
        Name: 'Default',
        Show: true,
        IsLocked: true,
        Sequence: 2,
      },
      {
        UID: 6,
        BidUID: 1,
        IsTemplate: false,
        Name: 'Default',
        Show: true,
        IsLocked: true,
        Sequence: 2,
      },
      {
        UID: 10,
        BidUID: 1,
        IsTemplate: false,
        Name: 'Walls',
        Show: true,
        IsLocked: false,
        Sequence: 4,
      },
    ],
    BidConditions: [
      {
        UID: 4,
        BidUID: 1,
        Name: "Grade beam 2'W x 3'D",
        Type: 0,
        Shape: -1,
        CdnTypeUID: 2,
        BidLayerUID: 10,
        ColorFill: 255,
        Height: 36,
        Thickness: 24,
        Quantity1: 1,
        Quantity2: 4,
        Quantity3: 20,
        UOM1: 2,
        UOM2: 5,
        UOM3: 9,
        MatAmount: 0,
        LabAmount: 12.5,
        SubAmount: 0,
        Pattern: 8,
        Notes: ascii('Size?'),
      },
      {
        UID: 2,
        BidUID: 1,
        Name: "Mat Foundation, 4'",
        Type: 1,
        Shape: -1,
        CdnTypeUID: 1,
        BidLayerUID: 99,
        ColorFill: 4259584,
        Thickness: 48,
        Quantity1: 11,
        Quantity2: 21,
        Quantity3: 14,
        UOM1: 5,
        UOM2: 9,
        UOM3: 2,
      },
      {
        UID: 3,
        BidUID: 1,
        Name: 'Pile cap',
        Type: 2,
        Shape: 3,
        CdnTypeUID: 1,
        ColorFill: null,
        Width: 96,
        Depth: 48,
        Height: 0,
        Quantity1: 23,
        Quantity2: 13,
        Quantity3: 0,
        UOM1: 0,
        UOM2: 2,
        UOM3: -1,
      },
    ],
    BidTakeoffs: [
      // 192" real = 1" paper; the trailing 0 is OST's curve flag.
      {
        UID: 1,
        BidUID: 1,
        BidConditionUID: 4,
        BidPageUID: 200,
        BidAreaUID: 52,
        Position: ascii('0;0;192;0;0\n'),
      },
      {
        UID: 2,
        BidUID: 1,
        BidConditionUID: 4,
        BidPageUID: 201,
        BidAreaUID: 53,
        Position: '0;0;0;384;0\n',
      },
      // A 1,920" × 960" rectangle.
      {
        UID: 3,
        BidUID: 1,
        BidConditionUID: 2,
        BidPageUID: 200,
        BidAreaUID: 52,
        Position: '0;0;1920;0;1920;960;0;960\n',
      },
      {
        UID: 4,
        BidUID: 1,
        BidConditionUID: 3,
        BidPageUID: 200,
        BidAreaUID: 52,
        Position: '960;480\n',
        Rotation: -Math.PI / 2,
        Count: 0,
      },
      {
        UID: 5,
        BidUID: 1,
        BidConditionUID: 3,
        BidPageUID: 200,
        BidAreaUID: null,
        Position: '100;100\n',
        Count: 0,
      },
      // Damaged rows: no position, a position that does not parse.
      { UID: 6, BidUID: 1, BidConditionUID: 2, BidPageUID: 200, BidAreaUID: 52, Position: null },
      {
        UID: 7,
        BidUID: 1,
        BidConditionUID: 4,
        BidPageUID: 200,
        BidAreaUID: 52,
        Position: '12;x;3',
      },
    ],
    BidTakeoffTotals: [
      {
        BidUID: 1,
        BidPageUID: 200,
        BidAreaUID: 52,
        BidConditionUID: 4,
        Quantity1: 192,
        Quantity2: 13824,
        Quantity3: 165888,
      },
      {
        BidUID: 1,
        BidPageUID: 200,
        BidAreaUID: 52,
        BidConditionUID: 2,
        Quantity1: 1843200,
        Quantity2: 88473600,
        Quantity3: 5760,
      },
    ],
    BidTexts: [
      {
        UID: 2,
        BidUID: 1,
        BidPageUID: 200,
        BidLayerUID: 6,
        Name: ascii('increase size '),
        FontSize: 8,
        FontColor: 255,
        FontBold: true,
        Position: '192;384;96;24;0\n',
      },
    ],
    BidDimensions: [
      { UID: 47, BidUID: 1, BidPageUID: 200, Position: ascii('0;192;384;192;0\n'), FontSize: 10 },
    ],
    BidLegends: [{ UID: 98, BidUID: 1, BidPageUID: 200, Position: '<Legends/>' }],
    BidZones: [],
    Settings: [{ UID: 1 }],
    OstNewFeature: [{ UID: 1 }],
    ...extra,
  }
}

describe('OST measures and geometry', () => {
  it('maps quantity and unit codes by condition kind; unknown codes stay unresolved', () => {
    expect(ostSlot('linear', 1, 2).slot).toEqual({
      measure: 'length',
      dimension: 'length',
      displayUnit: 'ft',
      basis: 'verified',
    })
    expect(ostSlot('linear', 4, 5).slot?.measure).toBe('both-faces-area')
    expect(ostSlot('area', 14, 2).slot?.measure).toBe('perimeter')
    expect(ostSlot('count', 20, 9).slot).toMatchObject({ measure: 'volume', basis: 'assumed' })
    expect(ostSlot('count', 29, 5).slot?.measure).toBe('contact-area')
    expect(ostSlot('area', 0, -1).slot).toBeNull()
    expect(ostSlot('linear', 9, 5)).toEqual({
      slot: { measure: 'unknown:9', dimension: 'area', displayUnit: 'sq ft', basis: 'unresolved' },
      unknownCode: 9,
    })
  })

  it('parses positions and scales real inches to paper inches; damaged ones give null', () => {
    expect(parsePosition('1.5;2;3.25;4;0\n')).toEqual([1.5, 2, 3.25, 4, 0])
    expect(parsePosition(null)).toBeNull()
    expect(parsePosition('')).toBeNull()
    expect(parsePosition('1;;2')).toBeNull()
    const s = 1 / 192
    expect(ostGeometry('linear', [0, 0, 192, 384, 0], s, 0, 0)).toEqual({
      geometry: {
        kind: 'polyline',
        points: [
          [0, 0],
          [1, 2],
        ],
      },
    })
    expect(ostGeometry('linear', [0, 0, 192, 0, 1], s, 0, 0).curveFlag).toBe(1)
    expect(ostGeometry('linear', [0, 0, 0], s, 0, 0).geometry).toBeNull()
    expect(ostGeometry('area', [0, 0, 192, 0, 192, 192], s, 0, 0).geometry).toEqual({
      kind: 'polygon',
      loops: [
        [
          [0, 0],
          [1, 0],
          [1, 1],
        ],
      ],
    })
    expect(ostGeometry('area', [0, 0, 192, 0], s, 0, 0).geometry).toBeNull()
    expect(ostGeometry('count', [384, 192], s, 1.5, 0).geometry).toEqual({
      kind: 'point',
      at: [2, 1],
      rotation: 1.5,
      count: 1,
    })
    expect(ostGeometry('count', null, s, 0, 0).geometry).toBeNull()
  })

  it('writes calibrations as scales', () => {
    expect(ostCalibration(0.0625, 12)).toEqual({ realPerPaper: 192, scaleText: '1/16" = 1\'-0"' })
    expect(ostCalibration(0.125, 12)?.scaleText).toBe('1/8" = 1\'-0"')
    expect(ostCalibration(1.5, 12)?.scaleText).toBe('1 1/2" = 1\'-0"')
    expect(ostCalibration(1, 240)?.scaleText).toBe('1" = 20\'-0"')
    expect(ostCalibration(0.3, 12)?.scaleText).toBe('1:40')
    expect(ostCalibration(0, 12)).toBeNull()
  })

  it('reads COLORREF as #rrggbb', () => {
    expect(colorRef(255)).toBe('#ff0000')
    expect(colorRef(4259584)).toBe('#00ff40')
    expect(colorRef(null)).toBeNull()
  })
})

describe('reading an OST bid', () => {
  it('reads pages, areas, folders, layers, conditions, markups, annotations and totals', () => {
    const pkg = readOstPackage('Tower.mdb', arrayTables(database()))
    expect(takeoffPackageErrors(pkg)).toEqual([])
    expect(pkg.source).toEqual({ id: 'ost', vendor: 'On-Screen Takeoff', version: 'schema 79' })
    expect(pkg.project).toEqual({ key: 'bid:1', name: 'Tower' })
    expect(pkg.pages.map((page) => page.name)).toEqual(['FND/L1', 'L2'])
    expect(pkg.pages[0]).toMatchObject({
      drawingKey: 'drawing:1',
      drawingPageIndex: 0,
      sizeIn: { width: 42, height: 30 },
      calibration: { realPerPaper: 192, scaleText: '1/16" = 1\'-0"' },
    })
    expect(pkg.drawings[0]).toEqual({
      key: 'drawing:1',
      path: 'X:\\Jobs\\Converted\\Plans(1).tif',
      fileName: 'Plans(1).tif',
    })
    expect(pkg.categorySets).toEqual([
      {
        key: 'area',
        name: 'Area',
        values: [
          { key: 'area:52', name: 'FND/L1' },
          { key: 'area:53', name: 'L2' },
        ],
      },
    ])
    expect(pkg.folders.map((folder) => folder.name)).toEqual(['34 - Walls', '30 - Mat Foundation'])
    expect(pkg.layers.map((layer) => [layer.key, layer.name, layer.locked])).toEqual([
      ['layer:6', 'Default', true],
      ['layer:10', 'Walls', false],
    ])
    const [beam, mat, cap] = pkg.conditions
    expect(beam).toMatchObject({
      kind: 'linear',
      color: '#ff0000',
      layerKey: 'layer:10',
      heightIn: 36,
      thicknessIn: 24,
      prices: { material: 0, labor: 12.5, sub: 0 },
      notes: 'Size?',
    })
    expect(beam?.quantities.map((slot) => slot?.measure)).toEqual([
      'length',
      'both-faces-area',
      'volume',
    ])
    expect(mat).toMatchObject({ kind: 'area', layerKey: null, color: '#00ff40' })
    expect(mat?.prices).toBeUndefined()
    expect(cap).toMatchObject({
      kind: 'count',
      countShape: 'rectangular',
      widthIn: 96,
      depthIn: 48,
      color: '#808080',
    })
    expect(cap?.quantities.map((slot) => slot?.measure ?? null)).toEqual([
      'count',
      'unknown:13',
      null,
    ])

    expect(pkg.markups).toHaveLength(5)
    expect(pkg.markups[0]).toEqual({
      key: 'takeoff:1',
      conditionKey: 'condition:4',
      pageKey: 'page:200',
      layerKey: 'layer:10',
      categories: { area: 'area:52' },
      negative: false,
      geometry: {
        kind: 'polyline',
        points: [
          [0, 0],
          [1, 0],
        ],
      },
    })
    expect(pkg.markups[3]?.geometry).toEqual({
      kind: 'point',
      at: [5, 2.5],
      rotation: -Math.PI / 2,
      count: 1,
    })
    expect(pkg.markups[4]?.categories).toEqual({})

    expect(pkg.annotations).toEqual([
      {
        kind: 'text',
        key: 'text:2',
        pageKey: 'page:200',
        layerKey: 'layer:6',
        text: 'increase size',
        box: { x: 1, y: 2, width: 0.5, height: 0.125 },
        fontSizePt: 8,
        color: '#ff0000',
        bold: true,
        italic: false,
        underline: false,
      },
      {
        kind: 'dimension',
        key: 'dimension:47',
        pageKey: 'page:200',
        layerKey: null,
        from: [0, 1],
        to: [2, 1],
        fontSizePt: 10,
        color: null,
      },
    ])
    expect(pkg.statedTotals).toHaveLength(2)
    expect(pkg.statedTotals[0]).toEqual({
      conditionKey: 'condition:4',
      pageKey: 'page:200',
      categories: { area: 'area:52' },
      values: [192, 13824, 165888],
    })

    expect(pkg.warnings.map((warning) => warning.code)).toEqual([
      'unknown-measure',
      'damaged-takeoff',
    ])
    expect(pkg.warnings[1]?.message).toMatch(/^2 takeoff rows/)
    expect(pkg.notRecoverable).toEqual([
      'Condition fill patterns (OST pattern codes); conditions keep their color.',
      expect.stringMatching(/^2 takeoff rows with no readable position/),
      'Legends (1 in “BidLegends”).',
      'The table “OstNewFeature” (1 row) is not read.',
    ])
  })

  it('measures markups back to the stated totals', () => {
    const pkg = readOstPackage('Tower.mdb', arrayTables(database()))
    for (const total of pkg.statedTotals) {
      const condition = pkg.conditions.find((c) => c.key === total.conditionKey)
      if (!condition) throw new Error('no condition')
      const markups = pkg.markups.filter(
        (m) =>
          m.conditionKey === total.conditionKey &&
          m.pageKey === total.pageKey &&
          m.categories.area === total.categories.area,
      )
      expect(takeoffQuantities(pkg, condition, markups)).toEqual(total.values)
    }
  })

  it('asks which bid when a database holds several, and reads the chosen one', () => {
    const one = arrayTables(database())
    expect(ostBidQuestion('Tower.mdb', one)).toBeNull()
    const tables = arrayTables(
      database({
        Bids: [
          { UID: 1, JobName: 'Tower' },
          { UID: 2, BidNo: 7, JobName: null },
        ],
      }),
    )
    expect(ostBidQuestion('Tower.mdb', tables)).toEqual({
      id: 'ost-bid:Tower.mdb',
      kind: 'choice',
      file: 'Tower.mdb',
      label: 'Bid to import from “Tower.mdb”',
      options: [
        { value: '1', label: 'Tower' },
        { value: '2', label: 'Bid 7' },
      ],
      default: '1',
    })
    const second = readOstPackage('Tower.mdb', tables, 2)
    expect(second.project).toEqual({ key: 'bid:2', name: 'Bid 7' })
    expect(second.pages).toEqual([])
    expect(second.markups).toEqual([])
  })

  it('reads the 1-based page of a multi-page drawing as 0-based', () => {
    const base = database()
    const pages = base.BidPages.map((page, index) => ({
      ...page,
      ImagePath: 'X:\\Jobs\\Stairs - A500-A509.pdf',
      MultiPageCount: 11,
      Index1: index === 0 ? 3 : 1,
    }))
    const pkg = readOstPackage('Tower.mdb', arrayTables({ ...base, BidPages: pages }))
    expect(pkg.drawings).toHaveLength(1)
    // Sorted by Sequence: UID 200 (Index1 1) first, then UID 201 (Index1 3).
    expect(pkg.pages.map((page) => page.drawingPageIndex)).toEqual([0, 2])
  })

  it('refuses a database without a required table or column, naming it', () => {
    const { BidTakeoffs: _, ...noTakeoffs } = database()
    const refused = readOstPackage('Old.mdb', arrayTables(noTakeoffs))
    expect(refused.warnings).toEqual([
      expect.objectContaining({
        code: 'refused',
        kind: 'error',
        message: expect.stringContaining('“BidTakeoffs”'),
      }),
    ])
    expect(refused.conditions).toEqual([])
    const noPosition = readOstPackage(
      'Old.mdb',
      arrayTables(database(), { BidTakeoffs: ['UID', 'BidUID', 'BidConditionUID', 'BidPageUID'] }),
    )
    expect(noPosition.warnings[0]?.message).toContain('“BidTakeoffs.Position”')
  })

  it('reads a template database with conditions and no takeoff', () => {
    const tables = arrayTables(
      database({
        BidPages: [
          {
            UID: 300,
            BidUID: 1,
            Name: 'Page 1',
            ImagePath: null,
            ScaleFactor1: 0,
            ScaleFactor2: 0,
            Width: 42,
            Height: 30,
          },
        ],
        BidTakeoffs: [],
        BidTakeoffTotals: [],
        BidTexts: [],
        BidDimensions: [],
        BidLegends: [],
      }),
      // An empty table still has its columns.
      { BidTakeoffs: OST_REQUIRED.BidTakeoffs },
    )
    const pkg = readOstPackage('OST Database Template.mdb', tables)
    expect(takeoffPackageErrors(pkg)).toEqual([])
    expect(pkg.conditions).toHaveLength(3)
    expect(pkg.categorySets[0]?.values).toHaveLength(2)
    expect(pkg.markups).toEqual([])
    expect(pkg.drawings).toEqual([])
    // No page scale: the bid's default.
    expect(pkg.pages[0]).toMatchObject({ drawingKey: null, calibration: { realPerPaper: 96 } })
  })
})

describe('takeoffPackageErrors', () => {
  it('finds duplicate keys, dangling references and numbers that are not finite', () => {
    const pkg = readOstPackage('Tower.mdb', arrayTables(database()))
    const [first] = pkg.markups
    if (!first) throw new Error('no markup')
    pkg.markups.push({ ...first, pageKey: 'page:9', categories: { area: 'area:1' } })
    pkg.conditions[0] = {
      ...(pkg.conditions[0] as (typeof pkg.conditions)[number]),
      heightIn: Number.NaN,
    }
    pkg.statedTotals.push({
      conditionKey: 'condition:9',
      pageKey: 'page:200',
      categories: {},
      values: [1, null, null],
    })
    expect(takeoffPackageErrors(pkg)).toEqual([
      'Markup: the key “takeoff:1” is used twice.',
      'Condition “condition:4”: a number is not finite.',
      'Markup “takeoff:1”: the page “page:9” is not in the package.',
      'Markup “takeoff:1”: “area:1” is not a value of the category set “area”.',
      'Stated total of “condition:9” on “page:200”: the condition “condition:9” is not in the package.',
    ])
  })
})

describe('OST detection', () => {
  const jet = (tables: string[]) => {
    const bytes = new Uint8Array(4096)
    bytes.set([0, 1, 0, 0], 0)
    bytes.set(ascii('Standard Jet DB\0'), 4)
    let at = 2048
    for (const name of tables) {
      for (let i = 0; i < name.length; i++) bytes[at + i * 2] = name.charCodeAt(i)
      at += name.length * 2 + 8
    }
    return bytes
  }
  it('claims OST databases by content, other .mdb by extension, refuses lock files, warns on backups', () => {
    const detection = detect([
      { name: 'Tower.mdb', bytes: jet(['Bids', 'BidConditions', 'BidTakeoffs']) },
      { name: 'Other.mdb', bytes: jet(['Customers']) },
      { name: 'Tower1.mdb', bytes: jet(['Bids', 'BidConditions']) },
      { name: 'Tower.ldb', bytes: new Uint8Array(64) },
      { name: 'notes.txt', bytes: ascii('Bids BidConditions') },
    ])
    expect(detection.claims).toEqual([
      { file: 'Tower.mdb', confidence: 'content' },
      { file: 'Other.mdb', confidence: 'extension' },
      { file: 'Tower1.mdb', confidence: 'content' },
    ])
    expect(detection.refusals?.map((refusal) => refusal.file)).toEqual(['Tower.ldb'])
    expect(detection.summary).toBe(
      '3 On-Screen Takeoff databases; Tower1.mdb may be an automatic backup, not the working database',
    )
    expect(isBackupName('Backup of Tower.mdb')).toBe(true)
    expect(isBackupName('Block 12E - MK - OST 2013.04.08.mdb')).toBe(false)
  })
})
