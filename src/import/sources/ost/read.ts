/**
 * The OST database reader: one bid of an On-Screen Takeoff database as a takeoff package
 * (`../../takeoff-package.ts`).
 *
 * Tables and columns are read **by name** (`tables.ts`), so newer databases with more columns
 * read alike: a missing required table or column refuses the file with its name, a missing
 * optional one leaves its part out with a warning, and tables the reader does not import are
 * listed in `notRecoverable` when they hold rows for the bid.
 *
 * - Pages (`BidPages`) keep OST's paper size and scale; their image paths become drawings.
 * - Areas (`BidAreas`) become one category set "Area" (OI2); condition types (`CdnTypes`) become
 *   folders (OI3); the bid's layers (`BidLayers` with its `BidUID`; the program's template rows
 *   left out) become layers.
 * - Conditions carry their kind, color (`ColorFill`, a Windows `COLORREF`), count shape and
 *   sizes, their three quantity slots (`measures.ts`) and their prices when non-zero (OI11).
 * - Takeoff rows become markups in paper inches (`geometry.ts`); rows with no readable position
 *   are skipped and counted. Texts and dimensions become annotations (OI9); legends are reported.
 * - `BidTakeoffTotals` become stated totals, raw inches as OST saves them.
 */
import { type ImportFile, extensionOf } from '../../contract'
import {
  type PkgAnnotation,
  type PkgCondition,
  type PkgCountShape,
  type PkgMarkup,
  type TakeoffPackage,
  emptyTakeoffPackage,
} from '../../takeoff-package'
import { ostBox, ostCalibration, ostGeometry, ostSegment, parsePosition } from './geometry'
import { OST_CONDITION_KIND, ostSlot } from './measures'
import { type OstRow, type OstTables, flag, num, text } from './tables'

export const OST_SOURCE = {
  id: 'ost',
  vendor: 'On-Screen Takeoff',
  label: 'On-Screen Takeoff project (.mdb)',
  extensions: ['.mdb'],
  produces: 'takeoff',
} as const

/** The columns a database must have; the reader refuses it without them. */
export const OST_REQUIRED: Readonly<Record<string, readonly string[]>> = {
  Bids: ['UID'],
  BidPages: ['UID', 'BidUID', 'Name', 'ScaleFactor1', 'ScaleFactor2', 'Width', 'Height'],
  BidConditions: ['UID', 'BidUID', 'Name', 'Type', 'Quantity1', 'Quantity2', 'Quantity3'],
  BidTakeoffs: ['UID', 'BidUID', 'BidConditionUID', 'BidPageUID', 'Position'],
}

/** Optional columns, by table; a missing one reads as empty. */
const OPTIONAL: Readonly<Record<string, readonly string[]>> = {
  Bids: [
    'BidNo',
    'JobName',
    'ScaleFactor1',
    'ScaleFactor2',
    'PageWidth',
    'PageHeight',
    'BidProjectUID',
  ],
  BidPages: [
    'ImagePath',
    'MultiPageCount',
    'Index1',
    'Sequence',
    'Rotation',
    'DeskewRotation',
    'FlipX',
    'FlipY',
    'OverlayImagePath',
  ],
  BidConditions: [
    'BidLayerUID',
    'CdnTypeUID',
    'BidConditionFolderUID',
    'Notes',
    'Shape',
    'Pattern',
    'ColorLine',
    'ColorFill',
    'Width',
    'Height',
    'Depth',
    'Thickness',
    'UOM1',
    'UOM2',
    'UOM3',
    'MatAmount',
    'LabAmount',
    'SubAmount',
    'Backout',
    'RoundUp',
    'Curve',
  ],
  BidTakeoffs: [
    'BidAreaUID',
    'Count',
    'Rotation',
    'IsNegativeQuantity',
    'ParentUID',
    'TypGroupUID',
  ],
  BidTakeoffTotals: [
    'BidUID',
    'BidPageUID',
    'BidAreaUID',
    'BidConditionUID',
    'Quantity1',
    'Quantity2',
    'Quantity3',
  ],
  BidAreas: ['UID', 'BidUID', 'Name', 'Sequence', 'ParentUID'],
  CdnTypes: ['UID', 'Name'],
  BidLayers: ['UID', 'BidUID', 'IsTemplate', 'Name', 'Show', 'IsLocked', 'Sequence'],
  BidTexts: [
    'UID',
    'BidUID',
    'BidPageUID',
    'BidLayerUID',
    'Name',
    'FontColor',
    'FontSize',
    'FontBold',
    'FontItalic',
    'FontUnderline',
    'Position',
  ],
  BidDimensions: ['UID', 'BidUID', 'BidPageUID', 'Position', 'FontColor', 'FontSize'],
  SchemaRegistry: ['Version'],
}

/** Tables the reader leaves out, with what they hold; reported when they have rows for the bid. */
const NOT_IMPORTED: Readonly<Record<string, string>> = {
  BidLegends: 'Legends',
  BidTypAreas: 'Typical areas',
  BidTypAreaCounts: 'Typical area counts',
  BidTypicalGroupTotals: 'Typical group totals',
  BidTypGroupViews: 'Typical group views',
  BidZones: 'Zones',
  BidLaborCostCodes: 'Labor cost codes',
  BidLaborActivity: 'Labor activities',
  BidLaborCostCodeTotals: 'Labor cost code totals',
  BidPercents: 'Percent complete',
  BidTimeCards: 'Time cards',
  BidTimeCardStates: 'Time card states',
  BidEmployees: 'Bid employees',
  BidHotLinks: 'Hot links',
  BidNamedViews: 'Named views',
  BidHighlights: 'Highlights',
  BidConditionFolders: 'Condition folders',
  BidAreaTranslations: 'Area translations',
  BidNotes: 'Bid notes',
  BidConditionUser: 'Custom condition fields',
  BidPageFolders: 'Page folders',
  UserMasterConditions: 'Master conditions',
  ConditionSets: 'Condition sets',
  ConditionSetStyles: 'Condition set styles',
}

/** Tables the reader reads, and program or database state that is not part of a takeoff. */
const KNOWN = new Set([
  ...Object.keys(OST_REQUIRED),
  ...Object.keys(OPTIONAL),
  'AccessLevels',
  'BidDPCSubscribers',
  'BidPageSettings',
  'BidPlanRooms',
  'BidProjects',
  'BidSettings',
  'BidTransactionsHistory',
  'CostCodes',
  'Employees',
  'JobStatuses',
  'Locking',
  'PayClasses',
  'Settings',
  'STSTransactionHistory',
  'Transactions',
])

/** OST `Shape` on counts. */
const COUNT_SHAPES: Readonly<Record<number, PkgCountShape>> = {
  0: 'square',
  1: 'round',
  3: 'rectangular',
}

/** A Windows `COLORREF` (`0x00BBGGRR`) as `#rrggbb`. */
export function colorRef(value: number | null): string | null {
  if (value === null || value < 0 || value > 0xffffff) return null
  const hex = (n: number) => n.toString(16).padStart(2, '0')
  return `#${hex(value & 0xff)}${hex((value >> 8) & 0xff)}${hex((value >> 16) & 0xff)}`
}

const DEFAULT_COLOR = '#808080'

export interface OstBid {
  uid: number
  name: string
}

/** The required tables or columns the database lacks, as one message, or null. */
export function ostMissing(tables: OstTables): string | null {
  const names = new Set(tables.names())
  const missing: string[] = []
  for (const [table, columns] of Object.entries(OST_REQUIRED)) {
    if (!names.has(table)) {
      missing.push(`the table “${table}”`)
      continue
    }
    const have = new Set(tables.columns(table))
    for (const column of columns) if (!have.has(column)) missing.push(`“${table}.${column}”`)
  }
  return missing.length
    ? `This database is not an On-Screen Takeoff database this version reads: it has no ${missing.join(', ')}.`
    : null
}

/** The rows of `table` with the required and optional columns it has; none without the table. */
function rowsOf(tables: OstTables, table: string): readonly OstRow[] {
  if (!tables.names().includes(table)) return []
  const have = new Set(tables.columns(table))
  const wanted = [...(OST_REQUIRED[table] ?? []), ...(OPTIONAL[table] ?? [])].filter((c) =>
    have.has(c),
  )
  return tables.rows(table, wanted)
}

/** The bids of the database, in table order. */
export function ostBids(tables: OstTables): OstBid[] {
  return rowsOf(tables, 'Bids').flatMap((row) => {
    const uid = num(row.UID)
    if (uid === null) return []
    const name = text(row.JobName)?.trim() || `Bid ${num(row.BidNo) ?? uid}`
    return [{ uid, name }]
  })
}

/** The question id of a database's bid choice. */
export const bidQuestionId = (file: string) => `ost-bid:${file}`

const bySequence = (a: OstRow, b: OstRow) =>
  (num(a.Sequence) ?? 0) - (num(b.Sequence) ?? 0) || (num(a.UID) ?? 0) - (num(b.UID) ?? 0)

/** The file name of a Windows or POSIX path. */
const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path

/** A refused package: empty, with the reason as an error. */
export function refusedPackage(file: string, reason: string): TakeoffPackage {
  const pkg = emptyTakeoffPackage(
    { id: OST_SOURCE.id, vendor: OST_SOURCE.vendor },
    [{ name: file, format: 'mdb' }],
    { key: 'none', name: file.replace(/\.[^.]*$/, '') },
  )
  pkg.warnings.push({ code: 'refused', message: reason, kind: 'error' })
  return pkg
}

/**
 * One bid of the database (the first when `bidUid` is not given or not found) as a package.
 * Pure over `tables`.
 */
export function readOstPackage(file: string, tables: OstTables, bidUid?: number): TakeoffPackage {
  const missing = ostMissing(tables)
  if (missing) return refusedPackage(file, missing)
  const bids = ostBids(tables)
  const bid = bids.find((candidate) => candidate.uid === bidUid) ?? bids[0]
  if (!bid) return refusedPackage(file, 'This On-Screen Takeoff database holds no bid.')
  const bidRow = rowsOf(tables, 'Bids').find((row) => num(row.UID) === bid.uid) ?? {}
  const ofBid = (row: OstRow) => num(row.BidUID) === bid.uid

  const versions = rowsOf(tables, 'SchemaRegistry').flatMap((row) => num(row.Version) ?? [])
  const pkg = emptyTakeoffPackage(
    {
      id: OST_SOURCE.id,
      vendor: OST_SOURCE.vendor,
      ...(versions.length ? { version: `schema ${Math.max(...versions)}` } : {}),
    },
    [{ name: file, format: extensionOf(file).slice(1) || 'mdb' }],
    { key: `bid:${bid.uid}`, name: bid.name },
  )
  const warn = (code: string, message: string, detail?: string) =>
    pkg.warnings.push({ code, message, ...(detail ? { detail } : {}) })
  const names = new Set(tables.names())
  for (const table of ['BidAreas', 'CdnTypes', 'BidLayers', 'BidTakeoffTotals'])
    if (!names.has(table))
      warn('missing-table', `The database has no “${table}” table; that part is not imported.`)

  // Pages and drawings.
  const bidScale = { paper: num(bidRow.ScaleFactor1), real: num(bidRow.ScaleFactor2) }
  const pageScale = new Map<number, number>()
  const drawingKeys = new Map<string, string>()
  const transformed: string[] = []
  for (const row of rowsOf(tables, 'BidPages').filter(ofBid).sort(bySequence)) {
    const uid = num(row.UID) as number
    const calibration =
      ostCalibration(num(row.ScaleFactor1), num(row.ScaleFactor2)) ??
      ostCalibration(bidScale.paper, bidScale.real)
    const name = text(row.Name)?.trim() || `Page ${uid}`
    if (!calibration)
      warn('no-scale', `The page “${name}” has no scale; its takeoff is placed 1:1.`)
    pageScale.set(uid, calibration ? 1 / calibration.realPerPaper : 1)
    const path = text(row.ImagePath)?.trim() || null
    let drawingKey: string | null = null
    if (path) {
      const id = path.toLowerCase()
      drawingKey = drawingKeys.get(id) ?? `drawing:${drawingKeys.size + 1}`
      if (!drawingKeys.has(id)) {
        drawingKeys.set(id, drawingKey)
        pkg.drawings.push({ key: drawingKey, path, fileName: baseName(path) })
      }
    }
    const multiPage = (num(row.MultiPageCount) ?? 0) > 0
    const rotation = num(row.Rotation) ?? 0
    const deskew = num(row.DeskewRotation) ?? 0
    if (rotation || deskew || flag(row.FlipX) || flag(row.FlipY) || text(row.OverlayImagePath))
      transformed.push(name)
    pkg.pages.push({
      key: `page:${uid}`,
      name,
      drawingKey,
      // `Index1` is 1-based in a multi-page drawing (the Stairs PDF's pages are 1 to 11 of 11).
      drawingPageIndex: multiPage ? Math.max(0, (num(row.Index1) ?? 1) - 1) : 0,
      sizeIn: {
        width: num(row.Width) || num(bidRow.PageWidth) || 42,
        height: num(row.Height) || num(bidRow.PageHeight) || 30,
      },
      rotation,
      deskew,
      calibration,
    })
  }
  if (transformed.length)
    warn(
      'page-transform',
      `${transformed.length} pages are rotated, deskewed, flipped or overlaid in OST; their takeoff is placed without it.`,
      transformed.join(', '),
    )
  const pageKeys = new Set(pkg.pages.map((page) => page.key))

  // Areas → the category set "Area".
  const areaRows = rowsOf(tables, 'BidAreas').filter(ofBid).sort(bySequence)
  if (areaRows.length) {
    pkg.categorySets.push({
      key: 'area',
      name: 'Area',
      values: areaRows.map((row) => ({
        key: `area:${num(row.UID)}`,
        name: text(row.Name)?.trim() || `Area ${num(row.UID)}`,
      })),
    })
    if (areaRows.some((row) => num(row.ParentUID) !== null))
      warn('nested-areas', 'OST nests some areas; they are imported as one flat list.')
  }
  const areaKeys = new Set(pkg.categorySets[0]?.values.map((value) => value.key))
  const categoriesOf = (row: OstRow): Record<string, string> => {
    const key = `area:${num(row.BidAreaUID)}`
    return areaKeys.has(key) ? { area: key } : {}
  }

  // Layers: the bid's own rows, not the program's template rows.
  for (const row of rowsOf(tables, 'BidLayers').filter(ofBid).sort(bySequence))
    pkg.layers.push({
      key: `layer:${num(row.UID)}`,
      name: text(row.Name)?.trim() || `Layer ${num(row.UID)}`,
      visible: row.Show === undefined || row.Show === null ? true : flag(row.Show),
      locked: flag(row.IsLocked),
    })
  const layerKeys = new Set(pkg.layers.map((layer) => layer.key))
  const layerOf = (uid: number | null) =>
    uid !== null && layerKeys.has(`layer:${uid}`) ? `layer:${uid}` : null

  // Conditions and their folders.
  const conditionRows = rowsOf(tables, 'BidConditions').filter(ofBid)
  const typeNames = new Map(
    rowsOf(tables, 'CdnTypes').map((row) => [num(row.UID), text(row.Name)?.trim() || null]),
  )
  const folderOf = (uid: number | null): string | null => {
    if (uid === null || !typeNames.has(uid)) return null
    const key = `folder:${uid}`
    if (!pkg.folders.some((folder) => folder.key === key))
      pkg.folders.push({ key, name: typeNames.get(uid) ?? `Type ${uid}` })
    return key
  }
  const unknownCodes = new Map<number, string[]>()
  const conditions = new Map<number, PkgCondition>()
  for (const row of conditionRows) {
    const uid = num(row.UID) as number
    const name = text(row.Name)?.trim() || `Condition ${uid}`
    const kind = OST_CONDITION_KIND[num(row.Type) ?? -1]
    if (!kind) {
      warn(
        'unknown-condition-type',
        `The condition “${name}” has the type ${num(row.Type)}, which this reader does not know; it is left out.`,
      )
      continue
    }
    const slots = ([1, 2, 3] as const).map((n) => {
      const reading = ostSlot(kind, num(row[`Quantity${n}`]), num(row[`UOM${n}`]))
      if (reading.unknownCode !== undefined)
        unknownCodes.set(reading.unknownCode, [
          ...(unknownCodes.get(reading.unknownCode) ?? []),
          name,
        ])
      return reading.slot
    }) as PkgCondition['quantities']
    const material = num(row.MatAmount) ?? 0
    const labor = num(row.LabAmount) ?? 0
    const sub = num(row.SubAmount) ?? 0
    const notes = text(row.Notes)?.trim()
    const condition: PkgCondition = {
      key: `condition:${uid}`,
      name,
      kind,
      folderKey: folderOf(num(row.CdnTypeUID)),
      layerKey: layerOf(num(row.BidLayerUID)),
      color: colorRef(num(row.ColorFill)) ?? colorRef(num(row.ColorLine)) ?? DEFAULT_COLOR,
      countShape: kind === 'count' ? (COUNT_SHAPES[num(row.Shape) ?? -1] ?? null) : null,
      widthIn: num(row.Width) ?? 0,
      depthIn: num(row.Depth) ?? 0,
      thicknessIn: num(row.Thickness) ?? 0,
      heightIn: num(row.Height) ?? 0,
      quantities: slots,
      ...(material || labor || sub ? { prices: { material, labor, sub } } : {}),
      ...(notes ? { notes } : {}),
    }
    conditions.set(uid, condition)
    pkg.conditions.push(condition)
  }
  for (const [code, names] of unknownCodes)
    warn(
      'unknown-measure',
      `OST's quantity code ${code} is not decoded; its stated totals are imported and not measured.`,
      names.join(', '),
    )
  if (conditionRows.some((row) => num(row.Pattern) !== null))
    pkg.notRecoverable.push(
      'Condition fill patterns (OST pattern codes); conditions keep their color.',
    )
  if (conditionRows.some((row) => flag(row.Backout) || (num(row.RoundUp) ?? 0) > 0))
    pkg.notRecoverable.push('Backout and round-up settings of conditions.')

  // Takeoff → markups.
  const damaged = new Map<string, number>()
  let curves = 0
  let orphans = 0
  let parents = 0
  let typicals = 0
  for (const row of rowsOf(tables, 'BidTakeoffs').filter(ofBid)) {
    const condition = conditions.get(num(row.BidConditionUID) ?? -1)
    const pageUid = num(row.BidPageUID) ?? -1
    const pageKey = `page:${pageUid}`
    if (!condition || !pageKeys.has(pageKey)) {
      orphans++
      continue
    }
    if (num(row.ParentUID) !== null) parents++
    if (num(row.TypGroupUID) !== null) typicals++
    const reading = ostGeometry(
      condition.kind,
      parsePosition(text(row.Position)),
      pageScale.get(pageUid) ?? 1,
      num(row.Rotation) ?? 0,
      num(row.Count) ?? 0,
    )
    if (!reading.geometry) {
      damaged.set(condition.name, (damaged.get(condition.name) ?? 0) + 1)
      continue
    }
    if (reading.curveFlag) curves++
    const markup: PkgMarkup = {
      key: `takeoff:${num(row.UID)}`,
      conditionKey: condition.key,
      pageKey,
      layerKey: condition.layerKey,
      categories: categoriesOf(row),
      negative: flag(row.IsNegativeQuantity),
      geometry: reading.geometry,
    }
    pkg.markups.push(markup)
  }
  const damagedCount = [...damaged.values()].reduce((sum, n) => sum + n, 0)
  if (damagedCount) {
    const detail = [...damaged].map(([name, n]) => `${name}: ${n}`).join('; ')
    warn(
      'damaged-takeoff',
      `${damagedCount} takeoff rows have no readable position and were skipped; OST's totals for them are kept.`,
      detail,
    )
    pkg.notRecoverable.push(`${damagedCount} takeoff rows with no readable position (${detail}).`)
  }
  if (orphans)
    warn(
      'orphan-takeoff',
      `${orphans} takeoff rows name a condition or page the bid does not have; they are left out.`,
    )
  if (curves)
    warn(
      'curved-takeoff',
      `${curves} linear takeoff rows are marked as curves; they are imported straight.`,
    )
  if (parents)
    warn(
      'child-takeoff',
      `${parents} takeoff rows belong to another takeoff; they are imported on their own.`,
    )
  if (typicals) pkg.notRecoverable.push(`Typical group links of ${typicals} takeoff rows.`)

  // Texts and dimensions → annotations.
  const annotations: PkgAnnotation[] = []
  for (const row of rowsOf(tables, 'BidTexts').filter(ofBid)) {
    const pageUid = num(row.BidPageUID) ?? -1
    const box = ostBox(parsePosition(text(row.Position)), pageScale.get(pageUid) ?? 1)
    const content = text(row.Name)?.trim()
    if (!box || !content || !pageKeys.has(`page:${pageUid}`)) continue
    annotations.push({
      kind: 'text',
      key: `text:${num(row.UID)}`,
      pageKey: `page:${pageUid}`,
      layerKey: layerOf(num(row.BidLayerUID)),
      text: content,
      box,
      fontSizePt: num(row.FontSize),
      color: colorRef(num(row.FontColor)),
      bold: flag(row.FontBold),
      italic: flag(row.FontItalic),
      underline: flag(row.FontUnderline),
    })
  }
  for (const row of rowsOf(tables, 'BidDimensions').filter(ofBid)) {
    const pageUid = num(row.BidPageUID) ?? -1
    const segment = ostSegment(parsePosition(text(row.Position)), pageScale.get(pageUid) ?? 1)
    if (!segment || !pageKeys.has(`page:${pageUid}`)) continue
    annotations.push({
      kind: 'dimension',
      key: `dimension:${num(row.UID)}`,
      pageKey: `page:${pageUid}`,
      layerKey: null,
      ...segment,
      fontSizePt: num(row.FontSize),
      color: colorRef(num(row.FontColor)),
    })
  }
  pkg.annotations = annotations

  // Stated totals.
  for (const row of rowsOf(tables, 'BidTakeoffTotals').filter(ofBid)) {
    const condition = conditions.get(num(row.BidConditionUID) ?? -1)
    const pageKey = `page:${num(row.BidPageUID)}`
    if (!condition || !pageKeys.has(pageKey)) continue
    pkg.statedTotals.push({
      conditionKey: condition.key,
      pageKey,
      categories: categoriesOf(row),
      values: condition.quantities.map((slot, i) =>
        slot ? (num(row[`Quantity${i + 1}`]) ?? 0) : null,
      ) as [number | null, number | null, number | null],
    })
  }

  // What the database holds that the package leaves out.
  for (const table of tables.names()) {
    const rows = tables.rowCount(table)
    if (!rows || KNOWN.has(table)) continue
    let count = rows
    if (tables.columns(table).includes('BidUID'))
      count = tables.rows(table, ['BidUID']).filter(ofBid).length
    if (!count) continue
    const what = NOT_IMPORTED[table]
    pkg.notRecoverable.push(
      what
        ? `${what} (${count} in “${table}”).`
        : `The table “${table}” (${count} ${count === 1 ? 'row' : 'rows'}) is not read.`,
    )
  }
  return pkg
}

/** The bid question of one database, when it holds more than one bid. */
export function ostBidQuestion(file: ImportFile['name'], tables: OstTables) {
  const bids = ostBids(tables)
  if (bids.length < 2) return null
  return {
    id: bidQuestionId(file),
    kind: 'choice' as const,
    file,
    label: `Bid to import from “${file}”`,
    options: bids.map((bid) => ({ value: String(bid.uid), label: bid.name })),
    default: String((bids[0] as OstBid).uid),
  }
}
