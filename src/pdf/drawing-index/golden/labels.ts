/**
 * Golden-set labels: what a person reads on a real drawing set, kept as one JSON file per set
 * beside the runner's other labels, never in the repository. The labels live in
 * `tests/golden-sets/` of the checkout (gitignored) or where `AUXX_GOLDEN_SETS` points; the PDF is
 * read in place from `pdf` (absolute, or relative to the label file), or from
 * `AUXX_GOLDEN_PDF_<NAME>` (the set's `name` in capitals, `-` as `_`).
 *
 * The format (`version: 1`), every page number from 1 in the PDF's page order:
 *
 * ```jsonc
 * {
 *   "version": 1,
 *   "name": "tower1-structural",            // file name without .json
 *   "pdf": "/abs/path/100CD - Structural.pdf",
 *   "pageCount": 165,
 *   "checked": "agent",                    // default for every label below: 'agent' | 'owner'
 *   "notes": "free text",
 *   "sheets": [                            // one per page: what the title block says
 *     { "page": 70, "number": "S2.09", "title": "LEVEL 9-17 FRAMING PLAN" }
 *   ],
 *   "views": [                             // only pages listed in `complete.views` are scored
 *     { "page": 70, "number": "1", "title": "LEVEL 9-17 FRAMING PLAN", "kind": "plan", "scale": "1/8\" = 1'-0\"" }
 *   ],
 *   "schedules": [                         // the element schedules of the set
 *     {
 *       "page": 136, "title": "COLUMN SCHEDULE", "kind": "column", "keyColumn": "MARK",
 *       "marks": ["C1", "C2"],
 *       "rows": [ { "mark": "C1", "widthMm": 914.4, "depthMm": 1219.2, "levels": "LEVEL 9-17" } ]
 *     }
 *   ],
 *   "tags": [                              // element tags on a page: the plan tags of a schedule's marks
 *     { "page": 70, "element": "column|C1", "count": 2 },
 *     { "page": 70, "text": "C1A", "element": "column|C1", "count": 1 }   // text when it differs from the mark
 *   ],
 *   "spots": [ { "page": 21, "text": "-13' - 6\"", "valueMm": -4114.8 } ],
 *   "issues": [ { "kind": "untagged-row", "mark": "C9", "page": 136 } ],   // real problems of the set
 *   "regions": [                           // DI-13: region callouts (slab, mat, infill) and their regions
 *     { "page": 70, "text": "14\" MILD SLAB", "thicknessMm": 355.6, "role": "slab",
 *       "outline": [[414.4, 449.7], [606.6, 449.7], [606.6, 533.5], [414.4, 533.5]] }  // page mm, optional
 *   ],
 *   "openings": [                          // DI-13: X'd openings, outline in page mm
 *     { "page": 70, "outline": [[292.9, 500.9], [302.4, 500.9], [302.4, 519.7], [292.9, 519.7]], "kind": "void" }
 *   ],
 *   "complete": {                          // pages whose labels of a pass are complete (else not scored)
 *     "views": [70], "tags": [70], "spots": [], "issues": [70, 136], "regions": [70]
 *   }
 * }
 * ```
 *
 * A region's outline is the face the slab region fills (shafts on its edge are outside it; free
 * standing openings inside it are holes, not cut out); without one only the callout is scored.
 * `element` is the index's element key: the element kind and the mark (`door|101A`, `column|C1`).
 * Any label may carry its own `checked`. Sizes are mm (feet and inches converted, 1" = 25.4 mm).
 * Pure: parsing and checking only; the runner (`./golden-set.local.test.ts`) reads the files.
 */

export const GOLDEN_LABELS_VERSION = 1

export type LabelCheck = 'agent' | 'owner'

export interface SheetLabel {
  page: number
  number: string
  title: string
  checked?: LabelCheck
}

export interface ViewLabel {
  page: number
  number?: string | null
  title: string
  kind?: string
  scale?: string | null
  checked?: LabelCheck
}

export interface ScheduleRowLabel {
  mark: string
  widthMm?: number
  depthMm?: number
  heightMm?: number
  quantity?: number
  /** The level range a column schedule's size is for, as written. */
  levels?: string
}

export interface ScheduleLabel {
  page: number
  title: string
  kind: string
  keyColumn?: string
  marks: string[]
  rows?: ScheduleRowLabel[]
  checked?: LabelCheck
}

export interface TagLabel {
  page: number
  /** The element key (`column|C1`). */
  element: string
  /** The tag's text when it differs from the element's mark. */
  text?: string
  /** How many tags of the element on the page; default 1. */
  count?: number
  checked?: LabelCheck
}

export interface SpotLabel {
  page: number
  text: string
  valueMm: number
  checked?: LabelCheck
}

export interface IssueLabel {
  kind: string
  mark?: string
  page?: number
  checked?: LabelCheck
}

/** A region callout and the region it names. */
export interface RegionLabel {
  page: number
  text: string
  thicknessMm: number
  role: 'slab' | 'mat' | 'infill'
  /** The region, page mm (origin lower left); absent: only the callout is scored. */
  outline?: [number, number][]
  checked?: LabelCheck
}

/** An X'd opening. */
export interface OpeningLabel {
  page: number
  outline: [number, number][]
  kind: 'void' | 'infill' | 'unknown'
  checked?: LabelCheck
}

export interface GoldenSetLabels {
  version: typeof GOLDEN_LABELS_VERSION
  name: string
  pdf: string
  pageCount: number
  checked: LabelCheck
  notes?: string
  sheets: SheetLabel[]
  views?: ViewLabel[]
  schedules?: ScheduleLabel[]
  tags?: TagLabel[]
  spots?: SpotLabel[]
  issues?: IssueLabel[]
  regions?: RegionLabel[]
  openings?: OpeningLabel[]
  complete?: {
    views?: number[]
    tags?: number[]
    spots?: number[]
    issues?: number[]
    regions?: number[]
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The problems of `value` as golden-set labels (empty when it is one). */
export function labelProblems(value: unknown): string[] {
  const problems: string[] = []
  if (!isRecord(value)) return ['not an object']
  if (value.version !== GOLDEN_LABELS_VERSION)
    problems.push(`version is not ${GOLDEN_LABELS_VERSION}`)
  for (const key of ['name', 'pdf'] as const)
    if (typeof value[key] !== 'string' || !value[key]) problems.push(`${key} missing`)
  const pageCount = value.pageCount
  if (typeof pageCount !== 'number' || pageCount < 1) problems.push('pageCount missing')
  if (value.checked !== 'agent' && value.checked !== 'owner') problems.push('checked missing')
  const pageOk = (page: unknown) =>
    typeof page === 'number' &&
    Number.isInteger(page) &&
    page >= 1 &&
    (typeof pageCount !== 'number' || page <= pageCount)
  const list = (
    key: string,
    required: boolean,
    check: (item: Record<string, unknown>) => string | null,
  ) => {
    const items = value[key]
    if (items === undefined && !required) return
    if (!Array.isArray(items)) return void problems.push(`${key} is not a list`)
    items.forEach((item, i) => {
      if (!isRecord(item)) return void problems.push(`${key}[${i}] is not an object`)
      if (!pageOk(item.page)) problems.push(`${key}[${i}] page out of range`)
      const problem = check(item)
      if (problem) problems.push(`${key}[${i}] ${problem}`)
    })
  }
  const text = (item: Record<string, unknown>, ...keys: string[]) =>
    keys.find((key) => typeof item[key] !== 'string') ?? null
  list('sheets', true, (item) => (text(item, 'number', 'title') ? 'needs number and title' : null))
  list('views', false, (item) => (text(item, 'title') ? 'needs a title' : null))
  list('schedules', false, (item) =>
    text(item, 'title', 'kind')
      ? 'needs title and kind'
      : !Array.isArray(item.marks)
        ? 'needs marks'
        : null,
  )
  list('tags', false, (item) =>
    typeof item.element !== 'string' || !item.element.includes('|')
      ? 'needs element as kind|MARK'
      : null,
  )
  list('spots', false, (item) =>
    text(item, 'text') || typeof item.valueMm !== 'number' ? 'needs text and valueMm' : null,
  )
  const ring = (outline: unknown) =>
    Array.isArray(outline) &&
    outline.length >= 3 &&
    outline.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p.every((v) => typeof v === 'number' && Number.isFinite(v)),
    )
  list('regions', false, (item) =>
    text(item, 'text') ||
    typeof item.thicknessMm !== 'number' ||
    !['slab', 'mat', 'infill'].includes(item.role as string)
      ? 'needs text, thicknessMm and a role (slab, mat, infill)'
      : item.outline !== undefined && !ring(item.outline)
        ? 'outline needs three [x, y] points or more'
        : null,
  )
  list('openings', false, (item) =>
    !ring(item.outline)
      ? 'needs an outline of three [x, y] points or more'
      : !['void', 'infill', 'unknown'].includes(item.kind as string)
        ? 'needs a kind (void, infill, unknown)'
        : null,
  )
  if (value.issues !== undefined)
    if (!Array.isArray(value.issues)) problems.push('issues is not a list')
    else
      value.issues.forEach((issue, i) => {
        if (!isRecord(issue) || typeof issue.kind !== 'string')
          problems.push(`issues[${i}] needs a kind`)
      })
  if (value.complete !== undefined) {
    if (!isRecord(value.complete)) problems.push('complete is not an object')
    else
      for (const [key, pages] of Object.entries(value.complete))
        if (!Array.isArray(pages) || !pages.every(pageOk))
          problems.push(`complete.${key} pages out of range`)
  }
  return problems
}

/** `value` as labels, or an error naming every problem. */
export function parseGoldenLabels(value: unknown): GoldenSetLabels {
  const problems = labelProblems(value)
  if (problems.length) throw new Error(`golden-set labels: ${problems.join('; ')}`)
  return value as GoldenSetLabels
}

/** The environment variable naming a set's PDF (`AUXX_GOLDEN_PDF_TOWER1_STRUCTURAL`). */
export const pdfEnvName = (name: string) =>
  `AUXX_GOLDEN_PDF_${name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`
