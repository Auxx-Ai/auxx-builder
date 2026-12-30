/**
 * A sketch session on a region that is not a markup: the outline loops and the mask loops of a
 * board clip, edited with the same session as Edit sketch on a markup (`beginPdfSketch` on the
 * sketch core: drawing tools, modify tools, grips, sketch dimensions, the live check). The start
 * (`beginRegionSketch`) and the finish (`finishRegionSketch`) sit beside the markup ones
 * (`edit-sketch-tool.ts`).
 *
 * Every working chain has a role: the outline, or one mask (by mask id; a mask may have several
 * loops). New chains take the bar's role switch (`REGION_SKETCH_ROLE_FIELD`, Outline or Mask); a
 * chain made from another (Split, Trim, Offset, Copy) takes that chain's role through the vertex
 * ids they share. The switch with chains selected changes their role (several chains made a mask
 * become one mask).
 *
 * The live check (`PdfSketchState.rule`): the outline's chains as an area's (closed simple loops,
 * holes nested), each mask's the same, then the caller's own reasons over the whole result (masks
 * inside the outline, `clipOutlineReasons`). Finish is disabled while it fails.
 *
 * Page mm, Y up, as the PDF sketch; a vertex's `bulge` makes the segment it starts an arc.
 */
import type { SketchChain } from '../../../geometry/sketch'
import type { PdfDisplayUnits } from '../../app/format'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkupStyle } from '../../model/markup'
import type { PdfMeasureRegionGeometry } from '../../model/measurement'
import type {
  PdfToolContext,
  PdfToolEvent,
  PdfToolPreview,
  PdfToolStatusField,
  PdfToolStatusRow,
} from '../../tools/common'
import { checkPdfSketch, type PdfSketchCheck, sketchChainOf } from './chains'
import { PDF_SKETCH_LOOK } from '../../../config/editor-policy'
import {
  appSketchOffsetMemory,
  type PdfSketchOffsetMemory,
  withSketchOffsetMemory,
} from './offset-memory'
import {
  beginPdfSketch,
  finishPdfSketch,
  PDF_SKETCH_LINE_STYLE,
  type PdfSketchChecker,
  type PdfSketchState,
  pdfSketchAccept,
  pdfSketchCheck,
  pdfSketchError,
  pdfSketchPreview,
  pdfSketchPrompt,
  pdfSketchStatusFields,
  reducePdfSketch,
} from './sketch-session'

/** A loop's vertex as saved (page mm; `bulge`: the arc of the segment it starts). */
export interface RegionSketchVertex {
  x: number
  y: number
  bulge?: number
}

/** A mask of the region: its loops and whatever else it carries (its outline style), kept as is. */
export interface RegionSketchMask<M extends object = object> {
  id: string
  loops: RegionSketchVertex[][]
  /** The rest of a mask that came in (its outline style), given back on Finish. */
  rest?: M
}

/** What a region session starts from and gives back. */
export interface RegionSketchOutline {
  loops: RegionSketchVertex[][]
  masks: { id: string; loops: RegionSketchVertex[][] }[]
}

export type RegionSketchRole = 'outline' | 'mask'

/** The bar's Outline / Mask switch (typed input field). */
export const REGION_SKETCH_ROLE_FIELD = 'sketch.regionRole'

/** The role of a chain: the outline, or the id of its mask. */
type ChainRole = 'outline' | { mask: string }

export interface RegionSketchState {
  sketch: PdfSketchState
  /** Each working chain's role by chain id. */
  roles: Readonly<Record<string, ChainRole>>
  /** The role new chains take (the bar's switch). */
  newRole: RegionSketchRole
  /** The masks that came in, by id (their other values kept on Finish). */
  masksIn: Readonly<Record<string, object>>
  /** The caller's reasons against a whole outline (empty: it can be kept). */
  reasons: (outline: RegionSketchOutline) => string[]
  newId: () => string
}

let maskCounter = 0

/**
 * The style of the outline's chains: the session's pen, solid pink without fill; on paper in both
 * themes.
 */
export const REGION_SKETCH_STYLE: Readonly<PdfMarkupStyle> = PDF_SKETCH_LINE_STYLE

/**
 * The style over a mask's chains: dashed pink, its loops in the session's light pink fill (drawn
 * on their own below the lines), so the outline and the masks stay told apart (S3).
 */
export const REGION_SKETCH_MASK_STYLE: Readonly<Partial<PdfMarkupStyle>> = Object.freeze({
  fillColor: PDF_SKETCH_LOOK.fill,
  linePattern: 'dashed',
})

const roleKind = (role: ChainRole | undefined): RegionSketchRole =>
  role && role !== 'outline' ? 'mask' : 'outline'

/** The checks of the chains by part (outline, then each mask), and the outline when all pass. */
function regionCheck(
  chains: readonly SketchChain[],
  roles: Readonly<Record<string, ChainRole>>,
  reasons: (outline: RegionSketchOutline) => string[],
): { check: PdfSketchCheck; outline: RegionSketchOutline | null } {
  const outlineChains: SketchChain[] = []
  const maskChains = new Map<string, SketchChain[]>()
  for (const chain of chains) {
    const role = roles[chain.id]
    if (role && role !== 'outline') {
      const list = maskChains.get(role.mask) ?? []
      list.push(chain)
      maskChains.set(role.mask, list)
    } else outlineChains.push(chain)
  }
  const invalid = (message: string, offending: PdfSketchCheck['offending'] = []) => ({
    check: { valid: false, message, offending, looseEnds: [], geometry: null },
    outline: null,
  })
  if (!outlineChains.length) return invalid('The outline needs a loop.')
  const loopsOf = (part: readonly SketchChain[], prefix: string) => {
    const check = checkPdfSketch('measure-area', part)
    if (!check.valid || !check.geometry) {
      return {
        error: {
          check: { ...check, message: `${prefix}${check.message}` },
          outline: null,
        },
      }
    }
    const loops = (check.geometry as PdfMeasureRegionGeometry).loops.map((loop) =>
      loop.map((v) => ({ x: v.x, y: v.y, ...(v.bulge ? { bulge: v.bulge } : {}) })),
    )
    return { loops }
  }
  const outer = loopsOf(outlineChains, '')
  if ('error' in outer && outer.error) return outer.error
  const masks: RegionSketchOutline['masks'] = []
  for (const [id, part] of maskChains) {
    const mask = loopsOf(part, 'Mask: ')
    if ('error' in mask && mask.error) return mask.error
    masks.push({ id, loops: mask.loops ?? [] })
  }
  const outline: RegionSketchOutline = { loops: outer.loops ?? [], masks }
  const said = reasons(outline)
  if (said.length) return invalid(said[0])
  const geometry: PdfMeasureRegionGeometry = { loops: outline.loops }
  return {
    check: { valid: true, message: '', offending: [], looseEnds: [], geometry },
    outline,
  }
}

const ruleOf = (
  roles: Readonly<Record<string, ChainRole>>,
  reasons: RegionSketchState['reasons'],
): PdfSketchChecker => {
  return (chains) => regionCheck(chains, roles, reasons).check
}

/** The session on `outline` of page `pageId` (Modify, nothing selected). */
export function beginRegionSketch(options: {
  pageId: string
  outline: RegionSketchOutline & { masks: (RegionSketchOutline['masks'][number] & object)[] }
  reasons?: (outline: RegionSketchOutline) => string[]
  newId?: () => string
  style?: PdfMarkupStyle
}): RegionSketchState {
  let counter = 0
  const newId = options.newId ?? (() => `r${++counter}`)
  const roles: Record<string, ChainRole> = {}
  const chains: SketchChain[] = []
  for (const loop of options.outline.loops) {
    const chain = sketchChainOf(loop, true, newId)
    roles[chain.id] = 'outline'
    chains.push(chain)
  }
  const masksIn: Record<string, object> = {}
  for (const mask of options.outline.masks) {
    const { id, loops, ...rest } = mask
    masksIn[id] = rest
    for (const loop of loops) {
      const chain = sketchChainOf(loop, true, newId)
      roles[chain.id] = { mask: id }
      chains.push(chain)
    }
  }
  const reasons = options.reasons ?? (() => [])
  return {
    sketch: beginPdfSketch({
      kind: 'measure-area',
      markupId: null,
      pageId: options.pageId,
      original: null,
      style: options.style ?? { ...REGION_SKETCH_STYLE },
      chains,
      rule: ruleOf(roles, reasons),
    }),
    roles,
    newRole: 'outline',
    masksIn,
    reasons,
    newId,
  }
}

const newMaskId = () => `mask-${Date.now().toString(36)}-${++maskCounter}`

/**
 * The roles after a step: chains still there keep theirs; a new chain takes the role of an old one
 * it shares a vertex id with, else the switch's (a mask: a mask of its own).
 */
function nextRoles(
  roles: Readonly<Record<string, ChainRole>>,
  before: readonly SketchChain[],
  after: readonly SketchChain[],
  newRole: RegionSketchRole,
): Readonly<Record<string, ChainRole>> {
  if (before === after) return roles
  const byVertex = new Map<string, ChainRole>()
  for (const chain of before) {
    const role = roles[chain.id]
    if (role) for (const v of chain.vertices) byVertex.set(v.id, role)
  }
  const next: Record<string, ChainRole> = {}
  let changed = after.length !== Object.keys(roles).length
  for (const chain of after) {
    let role = roles[chain.id]
    if (!role) {
      changed = true
      role =
        chain.vertices.map((v) => byVertex.get(v.id)).find((r) => r !== undefined) ??
        (newRole === 'mask' ? { mask: newMaskId() } : 'outline')
    }
    next[chain.id] = role
  }
  return changed ? next : roles
}

const withRoles = (
  state: RegionSketchState,
  sketch: PdfSketchState,
  roles: Readonly<Record<string, ChainRole>>,
): RegionSketchState => {
  if (roles === state.roles && sketch === state.sketch) return state
  return {
    ...state,
    roles,
    sketch: roles === state.roles ? sketch : { ...sketch, rule: ruleOf(roles, state.reasons) },
  }
}

/** The chains selected now (by a vertex or a segment). */
const selectedChainIds = (state: RegionSketchState): string[] => [
  ...new Set(state.sketch.machine.grip.selection.map((item) => item.chainId)),
]

/** The switch: the role new chains take, and the selected chains' role. */
function setRole(state: RegionSketchState, role: RegionSketchRole): RegionSketchState {
  const selected = selectedChainIds(state)
  let roles = state.roles
  if (selected.length) {
    const next: Record<string, ChainRole> = { ...roles }
    if (role === 'outline') for (const id of selected) next[id] = 'outline'
    else {
      // Chains made a mask together become one mask; chains already masks keep theirs.
      const mask = newMaskId()
      for (const id of selected) if (roleKind(next[id]) === 'outline') next[id] = { mask }
    }
    roles = next
  }
  return withRoles({ ...state, newRole: role }, state.sketch, roles)
}

/** What a step of the region session gives its host. */
export interface RegionSketchStep {
  state: RegionSketchState
  /** Finish was asked and the sketch is valid: the outline to apply (the session stays until then). */
  finished?: RegionSketchOutline & { masks: (RegionSketchOutline['masks'][number] & object)[] }
  /** The session ended without a change (Cancel). */
  done?: boolean
  error?: string
}

/** One event of the session (`cancel` ends it; Finish and Enter give `finished`). */
export const reduceRegionSketch = (
  state: RegionSketchState,
  event: PdfToolEvent,
  context: PdfToolContext,
  offsetMemory: PdfSketchOffsetMemory | null = appSketchOffsetMemory,
): RegionSketchStep =>
  withSketchOffsetMemory(
    offsetMemory,
    (held: RegionSketchState) => held.sketch,
    (held, sketch) => ({ ...held, sketch }),
    state,
    (held) => reduceRegionStep(held, event, context),
  )

function reduceRegionStep(
  state: RegionSketchState,
  event: PdfToolEvent,
  context: PdfToolContext,
): RegionSketchStep {
  if (event.type === 'cancel') return { state, done: true }
  if (event.type === 'typed' && event.input.field === REGION_SKETCH_ROLE_FIELD) {
    const value = event.input.value
    return value === 'outline' || value === 'mask' ? { state: setRole(state, value) } : { state }
  }
  if (event.type === 'finish') return finishRegionSketch(state)
  const context2 = { ...context, newId: state.newId }
  const before = state.sketch.machine.session?.chains ?? []
  const step = reducePdfSketch(state.sketch, event, context2)
  const after = step.state.machine.session?.chains ?? []
  const roles = nextRoles(state.roles, before, after, state.newRole)
  const next = withRoles(state, step.state, roles)
  if (step.finished) return finishRegionSketch(next)
  return { state: next, ...(step.error ? { error: step.error } : {}) }
}

/** Finish: the outline and masks (with what the masks carried), or the first problem. */
export function finishRegionSketch(state: RegionSketchState): RegionSketchStep {
  const done = finishPdfSketch(state.sketch)
  if (!done.finished) return { state: { ...state, sketch: done.state }, error: done.error ?? '' }
  const chains = state.sketch.machine.session?.chains ?? []
  const { outline } = regionCheck(chains, state.roles, state.reasons)
  if (!outline) {
    const error = pdfSketchCheck(state.sketch).message
    return { state, error }
  }
  return {
    state: { ...state, sketch: done.state },
    finished: {
      loops: outline.loops,
      masks: outline.masks.map((mask) => ({ ...(state.masksIn[mask.id] ?? {}), ...mask })),
    },
  }
}

/**
 * The preview: the session's, the outline solid without fill, the masks' chains dashed with the
 * light fill.
 */
export function regionSketchPreview(
  state: RegionSketchState,
  context: PdfToolContext,
): PdfToolPreview | null {
  return pdfSketchPreview(state.sketch, context, () => null, {
    chainStyle: (chain) =>
      roleKind(state.roles[chain.id]) === 'mask' ? REGION_SKETCH_MASK_STYLE : null,
    fill: false,
  })
}

/** The bar's role switch: the selected chains' role when they share one, else the new chains'. */
export function regionSketchRoleField(state: RegionSketchState): PdfToolStatusField {
  const selected = selectedChainIds(state).map((id) => roleKind(state.roles[id]))
  const shown =
    selected.length && selected.every((role) => role === selected[0]) ? selected[0] : null
  return {
    kind: 'choice',
    field: REGION_SKETCH_ROLE_FIELD,
    label: 'Draws',
    as: 'tabs',
    value: shown ?? state.newRole,
    ...(selected.length && !shown ? { mixed: true } : {}),
    options: [
      {
        value: 'outline',
        label: 'Outline',
        tooltip: 'New lines are the outline; with lines selected, makes them outline.',
      },
      {
        value: 'mask',
        label: 'Mask',
        tooltip:
          'New lines are masks (paper white patches); with lines selected, makes them a mask.',
      },
    ],
  }
}

/** The amber bar: the session's tools, the role switch, Cancel and Finish. */
export function regionSketchStatusRow(
  state: RegionSketchState,
  document: PdfDocument,
  paperUnits?: PdfDisplayUnits,
  error?: string | null,
): PdfToolStatusRow {
  const sketch = state.sketch
  return {
    label: 'Edit clip outline',
    className: 'pdf-measure-tool-status',
    slot: 'after',
    title: 'Edit sketch',
    keys: 'ED',
    prompt: pdfSketchPrompt(sketch),
    error: error || pdfSketchError(sketch) || null,
    row: {
      fields: [
        regionSketchRoleField(state),
        ...pdfSketchStatusFields(sketch, document, paperUnits),
      ],
    },
    cancel: { label: 'Cancel edit sketch', command: { run: 'end' } },
    accept: pdfSketchAccept(sketch, 'Finish edit sketch'),
  }
}

/** Whether Finish would keep the sketch now (tests, the host). */
export const regionSketchValid = (state: RegionSketchState): boolean =>
  pdfSketchCheck(state.sketch).valid

/** The roles of the working chains (tests, painting). */
export const regionSketchRoles = (state: RegionSketchState): Record<string, RegionSketchRole> =>
  Object.fromEntries(Object.entries(state.roles).map(([id, role]) => [id, roleKind(role)]))
