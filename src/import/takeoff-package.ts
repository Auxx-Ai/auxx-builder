/**
 * The takeoff package: a plain, vendor-free description of one takeoff another program saved (an
 * On-Screen Takeoff bid; later PlanSwift, Bluebeam projects, Trimble). Every takeoff source in
 * `src/import/sources/` writes packages; one builder in the PDF app turns a package into a Set of
 * PDFs with conditions and markups.
 *
 * - **Keys, not ids.** Every record has a `key`, the source's own stable identity, unique per kind
 *   within the package; records refer to each other by key.
 * - **Paper geometry.** Markup and annotation geometry is in **paper inches** in the page's frame
 *   as the source program shows it: origin at the page's top-left corner, x to the right, y down,
 *   the page `sizeIn` wide and high, before the page's own `rotation` (if any) is applied. The
 *   builder maps it onto a matched PDF page (after the PDF's `/Rotate`) or a blank page of
 *   `sizeIn`.
 * - **Real units.** Condition sizes and `statedTotals` are real-world inches: lengths in in, areas
 *   in sq in, volumes in cu in, counts each. A page's `calibration.realPerPaper` turns paper
 *   inches into real inches (192 for 1/16" = 1'-0"). A quantity slot's `displayUnit` only says
 *   how the source showed it.
 * - **The rule against drift:** a package field maps to an existing PDF record or field; what the
 *   source cannot carry goes to `notRecoverable`.
 *
 * `takeoffPackageErrors` checks a package (unique keys, references, finite numbers);
 * `takeoffQuantities` measures markups in real units by the neutral measures, for the
 * reconciliation against `statedTotals` (OI6). Pure; imports nothing.
 */

/** A point in paper inches: x to the right, y down from the page's top-left corner. */
export type PkgPoint = readonly [x: number, y: number]

/** What a quantity slot measures, without the source's codes. */
export type TakeoffMeasure =
  /** Linear: sum of segment lengths. */
  | 'length'
  /** Linear: 2 × length × height (forms on both faces of a wall). */
  | 'both-faces-area'
  /** Area: plan area. */
  | 'area'
  /** Area: perimeter including the closing edge. */
  | 'perimeter'
  /**
   * Linear: length × height × thickness; area: area × thickness; count: number × height × the
   * shape's plan area.
   */
  | 'volume'
  /** Count: number × height × the shape's perimeter (form contact area). */
  | 'contact-area'
  /** Count: number of items. */
  | 'count'
  /** A source code the reader does not decode (`unknown:9`); its stated totals still import. */
  | `unknown:${string}`

export type TakeoffDimension = 'length' | 'area' | 'volume' | 'count'

export interface PkgQuantitySlot {
  measure: TakeoffMeasure
  /** What the slot's numbers are (in, sq in, cu in, each); null when the source does not say. */
  dimension: TakeoffDimension | null
  /** How the source showed it: `ea`, `ft`, `sq ft`, `cu yd`; null when unknown. */
  displayUnit: string | null
  /** `verified` against stated totals, `assumed` from the source's documentation or a guess. */
  basis: 'verified' | 'assumed' | 'unresolved'
}

export type PkgConditionKind = 'linear' | 'area' | 'count'
export type PkgCountShape = 'round' | 'rectangular' | 'square'

export interface PkgDrawing {
  key: string
  /** The path as the source saved it (`X:\…\Converted\Sheet(1).tif`). */
  path: string
  /** The file name of `path`, for matching against the files the user adds. */
  fileName: string
}

export interface PkgPage {
  key: string
  name: string
  /** The drawing the page shows, or null (a placeholder page with no image). */
  drawingKey: string | null
  /** The 0-based page within a multi-page drawing; 0 for a single-page image. */
  drawingPageIndex: number
  /** Paper size in inches, as the source shows the page (landscape 42 × 30). */
  sizeIn: { width: number; height: number }
  /** The source's own page rotation and deskew, in degrees; 0 in every page seen so far. */
  rotation: number
  deskew: number
  /** Real inches per paper inch and the scale as written; null when the page has none. */
  calibration: { realPerPaper: number; scaleText: string } | null
}

export interface PkgFolder {
  key: string
  name: string
}

export interface PkgCategorySet {
  key: string
  name: string
  /** In the source's order. */
  values: { key: string; name: string }[]
}

export interface PkgLayer {
  key: string
  name: string
  visible: boolean
  locked: boolean
}

export interface PkgCondition {
  key: string
  name: string
  kind: PkgConditionKind
  folderKey: string | null
  layerKey: string | null
  /** `#rrggbb`. */
  color: string
  /** A count's footprint shape, null for linears, areas and symbol counts. */
  countShape: PkgCountShape | null
  /** Real inches: a square's side, a round's diameter, a rectangle's width. */
  widthIn: number
  /** Real inches: a rectangle's second side. */
  depthIn: number
  thicknessIn: number
  heightIn: number
  /** The source's three quantity slots (Quantity 1/2/3); null when unused. */
  quantities: [PkgQuantitySlot | null, PkgQuantitySlot | null, PkgQuantitySlot | null]
  /** Prices per display unit of quantity 1, present only when one is non-zero. */
  prices?: { material: number; labor: number; sub: number }
  notes?: string
}

export type PkgGeometry =
  /** A linear run: at least two points (OST: one segment per markup). */
  | { kind: 'polyline'; points: PkgPoint[] }
  /** An area: the first loop is the outline, later ones holes; implicitly closed. */
  | { kind: 'polygon'; loops: PkgPoint[][] }
  /** A count: its point, its rotation in radians as the source saved it, and how many items. */
  | { kind: 'point'; at: PkgPoint; rotation: number; count: number }

export interface PkgMarkup {
  key: string
  conditionKey: string
  pageKey: string
  layerKey: string | null
  /** Category value key by category set key (OST: the area). */
  categories: Record<string, string>
  /** Subtracts from its condition's quantities. */
  negative: boolean
  geometry: PkgGeometry
}

export type PkgAnnotation =
  | {
      kind: 'text'
      key: string
      pageKey: string
      layerKey: string | null
      text: string
      /** Paper inches; `x`, `y` as the source names the box (corner not yet checked for OST). */
      box: { x: number; y: number; width: number; height: number }
      /** Points on paper. */
      fontSizePt: number | null
      color: string | null
      bold: boolean
      italic: boolean
      underline: boolean
    }
  | {
      kind: 'dimension'
      key: string
      pageKey: string
      layerKey: string | null
      from: PkgPoint
      to: PkgPoint
      fontSizePt: number | null
      color: string | null
    }

export interface PkgStatedTotal {
  conditionKey: string
  pageKey: string
  /** As on markups; an empty record for totals with no category value. */
  categories: Record<string, string>
  /** By quantity slot, in the slot's real unit (in, sq in, cu in, each); null when unused. */
  values: [number | null, number | null, number | null]
}

export interface PkgWarning {
  /** Stable code for tests and the report (`damaged-takeoff`, `unknown-measure`, `refused`). */
  code: string
  message: string
  detail?: string
  /** `error`: the file could not be read; the package is empty. */
  kind?: 'error'
}

export interface TakeoffPackage {
  source: { id: string; vendor: string; version?: string }
  files: { name: string; format?: string }[]
  project: { key: string; name: string }
  drawings: PkgDrawing[]
  pages: PkgPage[]
  folders: PkgFolder[]
  categorySets: PkgCategorySet[]
  layers: PkgLayer[]
  conditions: PkgCondition[]
  markups: PkgMarkup[]
  annotations: PkgAnnotation[]
  statedTotals: PkgStatedTotal[]
  notRecoverable: string[]
  warnings: PkgWarning[]
}

export function emptyTakeoffPackage(
  source: TakeoffPackage['source'],
  files: TakeoffPackage['files'],
  project: TakeoffPackage['project'],
): TakeoffPackage {
  return {
    source,
    files,
    project,
    drawings: [],
    pages: [],
    folders: [],
    categorySets: [],
    layers: [],
    conditions: [],
    markups: [],
    annotations: [],
    statedTotals: [],
    notRecoverable: [],
    warnings: [],
  }
}

/** Problems that stop a builder: unique keys, references, finite numbers, enough points. */
export function takeoffPackageErrors(pkg: TakeoffPackage): string[] {
  const errors: string[] = []
  const keysOf = (kind: string, records: readonly { key: string }[]) => {
    const keys = new Set<string>()
    for (const record of records) {
      if (!record.key) errors.push(`${kind}: a record has no key.`)
      else if (keys.has(record.key)) errors.push(`${kind}: the key “${record.key}” is used twice.`)
      keys.add(record.key)
    }
    return keys
  }
  const drawings = keysOf('Drawing', pkg.drawings)
  const pages = keysOf('Page', pkg.pages)
  const folders = keysOf('Folder', pkg.folders)
  const sets = keysOf('Category set', pkg.categorySets)
  const layers = keysOf('Layer', pkg.layers)
  const conditions = keysOf('Condition', pkg.conditions)
  keysOf('Markup', pkg.markups)
  keysOf('Annotation', pkg.annotations)
  const values = new Map(
    pkg.categorySets.map((set) => [set.key, keysOf(`Category set “${set.key}”`, set.values)]),
  )
  const finite = (where: string, ...numbers: (number | null | undefined)[]) => {
    if (numbers.some((n) => n !== null && n !== undefined && !Number.isFinite(n)))
      errors.push(`${where}: a number is not finite.`)
  }
  const ref = (where: string, what: string, key: string | null, known: Set<string>) => {
    if (key !== null && !known.has(key))
      errors.push(`${where}: the ${what} “${key}” is not in the package.`)
  }
  const categories = (where: string, record: Record<string, string>) => {
    for (const [setKey, valueKey] of Object.entries(record)) {
      if (!sets.has(setKey))
        errors.push(`${where}: the category set “${setKey}” is not in the package.`)
      else if (!values.get(setKey)?.has(valueKey))
        errors.push(`${where}: “${valueKey}” is not a value of the category set “${setKey}”.`)
    }
  }
  const points = (where: string, list: readonly PkgPoint[]) => finite(where, ...list.flat())

  for (const page of pkg.pages) {
    const where = `Page “${page.key}”`
    ref(where, 'drawing', page.drawingKey, drawings)
    finite(
      where,
      page.drawingPageIndex,
      page.sizeIn.width,
      page.sizeIn.height,
      page.rotation,
      page.deskew,
    )
    if (!(page.sizeIn.width > 0 && page.sizeIn.height > 0)) errors.push(`${where}: no paper size.`)
    if (page.calibration) {
      finite(where, page.calibration.realPerPaper)
      if (!(page.calibration.realPerPaper > 0))
        errors.push(`${where}: the calibration is not positive.`)
    }
  }
  for (const condition of pkg.conditions) {
    const where = `Condition “${condition.key}”`
    ref(where, 'folder', condition.folderKey, folders)
    ref(where, 'layer', condition.layerKey, layers)
    finite(where, condition.widthIn, condition.depthIn, condition.thicknessIn, condition.heightIn)
    if (condition.prices)
      finite(where, condition.prices.material, condition.prices.labor, condition.prices.sub)
    if (!/^#[0-9a-f]{6}$/.test(condition.color))
      errors.push(`${where}: “${condition.color}” is not a color.`)
  }
  for (const markup of pkg.markups) {
    const where = `Markup “${markup.key}”`
    ref(where, 'condition', markup.conditionKey, conditions)
    ref(where, 'page', markup.pageKey, pages)
    ref(where, 'layer', markup.layerKey, layers)
    categories(where, markup.categories)
    const geometry = markup.geometry
    if (geometry.kind === 'polyline') {
      points(where, geometry.points)
      if (geometry.points.length < 2) errors.push(`${where}: a line needs two points.`)
    } else if (geometry.kind === 'polygon') {
      for (const loop of geometry.loops) points(where, loop)
      if (!geometry.loops.length || geometry.loops.some((loop) => loop.length < 3))
        errors.push(`${where}: an area needs loops of three points.`)
    } else {
      points(where, [geometry.at])
      finite(where, geometry.rotation, geometry.count)
    }
  }
  for (const annotation of pkg.annotations) {
    const where = `Annotation “${annotation.key}”`
    ref(where, 'page', annotation.pageKey, pages)
    ref(where, 'layer', annotation.layerKey, layers)
    if (annotation.kind === 'text') {
      const { x, y, width, height } = annotation.box
      finite(where, x, y, width, height, annotation.fontSizePt)
    } else points(where, [annotation.from, annotation.to])
  }
  for (const total of pkg.statedTotals) {
    const where = `Stated total of “${total.conditionKey}” on “${total.pageKey}”`
    ref(where, 'condition', total.conditionKey, conditions)
    ref(where, 'page', total.pageKey, pages)
    categories(where, total.categories)
    finite(where, ...total.values)
  }
  return errors
}

// ---- Measuring ----------------------------------------------------------------------------------

const distance = (a: PkgPoint, b: PkgPoint) => Math.hypot(b[0] - a[0], b[1] - a[1])

const pathLength = (points: readonly PkgPoint[]) =>
  points.reduce((sum, point, i) => (i ? sum + distance(points[i - 1] as PkgPoint, point) : sum), 0)

const loopArea = (loop: readonly PkgPoint[]) => {
  let twice = 0
  loop.forEach(([x, y], i) => {
    const [nx, ny] = loop[(i + 1) % loop.length] as PkgPoint
    twice += x * ny - nx * y
  })
  return Math.abs(twice) / 2
}

const loopPerimeter = (loop: readonly PkgPoint[]) =>
  loop.length ? pathLength(loop) + distance(loop.at(-1) as PkgPoint, loop[0] as PkgPoint) : 0

/** A count shape's plan area and perimeter in real inches, or null without a shape. */
export function countFootprint(
  condition: Pick<PkgCondition, 'countShape' | 'widthIn' | 'depthIn'>,
): { area: number; perimeter: number } | null {
  const { widthIn: w, depthIn: d } = condition
  switch (condition.countShape) {
    case 'square':
      return { area: w * w, perimeter: 4 * w }
    case 'round':
      return { area: (Math.PI * w * w) / 4, perimeter: Math.PI * w }
    case 'rectangular':
      return { area: w * d, perimeter: 2 * (w + d) }
    default:
      return null
  }
}

/**
 * The condition's quantities over `markups` (of that condition), by slot, in real units: paper
 * geometry is scaled by each markup's page calibration (1:1 for a page with none); negative
 * markups subtract. A slot that is unused or not decoded is null. Holes subtract from areas and
 * add to perimeters.
 */
export function takeoffQuantities(
  pkg: Pick<TakeoffPackage, 'pages'>,
  condition: PkgCondition,
  markups: readonly PkgMarkup[],
): [number | null, number | null, number | null] {
  const scale = new Map(pkg.pages.map((page) => [page.key, page.calibration?.realPerPaper ?? 1]))
  let length = 0
  let area = 0
  let perimeter = 0
  let count = 0
  for (const markup of markups) {
    const k = scale.get(markup.pageKey) ?? 1
    const sign = markup.negative ? -1 : 1
    const geometry = markup.geometry
    if (geometry.kind === 'polyline') length += sign * k * pathLength(geometry.points)
    else if (geometry.kind === 'polygon')
      geometry.loops.forEach((loop, i) => {
        area += sign * (i ? -1 : 1) * k * k * loopArea(loop)
        perimeter += sign * k * loopPerimeter(loop)
      })
    else count += sign * geometry.count
  }
  const footprint = countFootprint(condition)
  const { heightIn: h, thicknessIn: t } = condition
  const measure = (slot: PkgQuantitySlot | null): number | null => {
    if (!slot) return null
    switch (condition.kind) {
      case 'linear':
        if (slot.measure === 'length') return length
        if (slot.measure === 'both-faces-area') return 2 * length * h
        if (slot.measure === 'volume') return length * h * t
        return null
      case 'area':
        if (slot.measure === 'area') return area
        if (slot.measure === 'perimeter') return perimeter
        if (slot.measure === 'volume') return area * t
        return null
      case 'count':
        if (slot.measure === 'count') return count
        if (slot.measure === 'volume') return footprint ? count * h * footprint.area : null
        if (slot.measure === 'contact-area')
          return footprint ? count * h * footprint.perimeter : null
        return null
    }
  }
  const [q1, q2, q3] = condition.quantities
  return [measure(q1), measure(q2), measure(q3)]
}
