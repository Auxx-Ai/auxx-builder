/**
 * What every PDF markup tool shares (PDF-2 brief, P2-h "contract first"; the shape tools of
 * `./shapes` and the text tools of `./text` build on it):
 *
 * - the PDF hosted tool descriptor (`PdfHostedTool`) on the shell's tool traits
 *   (`src/shell/tools/hosted-tool-traits.ts`): `begin`, one pure `reduce` per event, a `preview`
 *   for the overlay, the action bar's row (`statusRow`), `busy`;
 * - the page a markup goes on: the page under the first point; later points stay in that page's mm
 *   and may lie past its edge (decision 6);
 * - snap targets of that page from the one PDF snap provider (`src/pdf/snap`): its visible markups,
 *   its measurements and its linework near the cursor;
 * - the author prompt port (decision 9, `P2-k`'s `pdfAuthorStore`): the drawn markup waits for the
 *   answer, Cancel keeps it with author "Guest";
 * - the default style per kind (decision 8): read when a tool starts, written after a commit;
 * - the markup a tool commits, built from a draft and added through `P2-b`'s `addMarkupsMutation`
 *   as one undo step. Text kinds are never committed blank (P2-a rule). A step may ask for its
 *   drafts to become one group in that undo step, or for their styles not to be remembered
 *   (`PdfDraftCommitOptions`; the Signature tool).
 *
 * Coordinates: the host passes the cursor in **stack mm** (the page view's frame, `page-layout.ts`);
 * tools work in **page mm** of their page (`PdfPagePointer`). Pure: no React, no three.js.
 */
import type { PdfCopiedField } from '../commands/copy-fields'
import type { PdfRowsTable } from '../inspector/rows-table'
import type { PdfFieldBarMeasured } from '../takeoff/field-units'
import type { PdfToolModeMemory } from './tool-mode-memory'
import type {
  PdfToolMarker,
  PdfToolMeasurement,
  PdfToolMoveAxis,
  PdfToolMoveGrip,
} from './preview-marks'
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf'
import type { HistoryMutation } from '../../shell/history/document-history'
import { NO_TOUCH_KEYS } from '../../shell/tools/hosted-tool-traits'
import type {
  HostedToolFrameSlots,
  HostedToolTraits,
  TypedInput,
} from '../../shell/tools/hosted-tool-traits'
import type {
  StatusButton,
  StatusField,
  ToolBarCommand,
  ToolStatusRow,
} from '../../shell/ui/tool-status-bar'
import type { ToolCursor } from '../../ui/tool-cursor'
import type { AcquiredPoint } from '../../editor/snap/acquisition'
import type { SnapTargets } from '../../editor/snap/inference'
import type { SnapSettings } from '../../editor/snap/settings'
import type { SketchModifyOverlay } from '../../editor/sketch/modify-tools/overlay'
import type { SketchModifyHover } from '../../scene/primitives/sketch-modify-marks'
import { hasRichTextContent, type RichText } from '../../model/rich-text'
import { PDF_LINE_PATTERNS, type PdfLinePattern } from '../../model/sketch'
import { MM_PER_POINT } from '../../units/paper'
import {
  addMarkupsMutation,
  type PdfMarkupGeometryEdit,
  setMarkupGeometriesMutation,
} from '../commands/markups'
import type { PdfDisplayUnits } from '../app/format'
import { subtractAreaMutation } from '../commands/area-subtract'
import { areaOverlapQuestion, type PdfAreaOverlapQuestion } from './area-overlap'
import { withSeamPieces } from '../commands/group-rules'
import { groupMarkupsMutation } from '../commands/groups'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from '../commands/history'
import { newPdfId, type PdfDocument } from '../model/document'
import type { PdfLabelLeader } from '../model/label-text'
import type { PdfSnapContent } from '../snap/content'
import type { PdfLabelFieldBadge } from '../measure/label-preview'
import { type PdfSnapTargetSet, pdfSnapTargets } from '../snap/provider'
import type { SnapToolRole } from '../snap/snap-class'
import {
  DEFAULT_LEADER_END,
  DEFAULT_MARKUP_LAYER_ID,
  DEFAULT_MARKUP_STATUS_ID,
  defaultMarkupStyle,
  defaultMarkupSubject,
  FILL_PATTERN_MARKUP_KINDS,
  FILLED_MARKUP_KINDS,
  GUEST_MARKUP_AUTHOR,
  asPdfLineEnd,
  defaultLineEnds,
  isPdfEndSizeMm,
  leaderEndOf,
  lineEndSizesOf,
  LINE_PATTERN_MARKUP_KINDS,
  LINE_WIDTH_MARKUP_KINDS,
  PDF_TEXT_MARKUP_KINDS,
  type PdfEndSize,
  type PdfLeaderEndKind,
  type PdfLineEnd,
  type PdfLineEndKind,
  type PdfLineEndSizes,
  type PdfLineEnds,
  type PdfMarkup,
  type PdfMarkupFont,
  type PdfMarkupGeometryMap,
  type PdfMarkupKind,
  type PdfMarkupStyle,
  oneOpacity,
} from '../model/markup'
import { PDF_LINK_DEFAULT_LOOK, type PdfLinkLook } from '../model/link'
import {
  applyFillPatternPatch,
  fillPatternBarPatch,
  fillPatternFieldState,
  type PdfFillPatternFieldState,
} from '../model/fill-pattern-edit'
import {
  isMeasurementKind,
  type PdfMeasureRegionGeometry,
  type PdfVaryingArrow,
} from '../model/measurement'
import type { SlopeFormat } from '../../units/slope'
import { defaultMeasurementTypeId, type PdfMeasurementOverrides } from '../model/measurement-type'
import type { PdfFieldSeveralMode, PdfFieldValues } from '../model/field'
import type { DisplayPreferences } from '../../units/display'
import type { PdfSignatureMarkRole } from '../model/stamp'
import type { DetectFollowOption } from './measure/chain/detect-follow-option'
import { pdfAuthorStore } from '../settings/author'
import {
  markupDefaultLeaderEnd,
  markupDefaultLeaderEndSize,
  markupDefaultLineEnds,
  markupDefaultLineEndSizes,
  markupDefaultLinkLook,
  markupDefaultStyle,
  rememberLeaderEnd,
  rememberLeaderEndSize,
  rememberLineEnds,
  rememberLineEndSizes,
  rememberLinkLook,
  rememberMarkupStyle,
} from '../settings/markup-defaults'
import {
  type PageSlot,
  type PageStack,
  pageIndexAt,
  pageToStack,
  stackToPageMm,
} from '../view/page-layout'

// ── Pages ────────────────────────────────────────────────────────────────────────────────────

/** The page a tool draws on: its slot in the stack and its unrotated size, mm. */
export interface PdfToolPage {
  pageId: string
  slot: PageSlot
  widthMm: number
  heightMm: number
}

export const toolPageOf = (slot: PageSlot): PdfToolPage => ({
  pageId: slot.pageId,
  slot,
  widthMm: slot.pageSize.widthMm,
  heightMm: slot.pageSize.heightMm,
})

/** The page whose shown area holds `stackPoint`, or null (a gap, beside or beyond the stack). */
export function pageUnderPoint(stack: PageStack, stackPoint: Point2): PdfToolPage | null {
  const slot = stack.slots[pageIndexAt(stack, stackPoint)]
  if (!slot) return null
  // A board's page has no edges (BA5): every point is on it.
  if (slot.unbounded) return toolPageOf(slot)
  const inside =
    stackPoint.x >= slot.left &&
    stackPoint.x <= slot.right &&
    stackPoint.y >= slot.bottom &&
    stackPoint.y <= slot.top
  return inside ? toolPageOf(slot) : null
}

/** The refusal of a first point off every page. */
export const OFF_PAGES_MESSAGE = 'Click on a page.'

// ── Pointer ──────────────────────────────────────────────────────────────────────────────────

/** One cursor sample from the host, in the page view's frame. */
export interface PdfToolPointer {
  /** The cursor, stack mm. */
  stack: Point2
  /** Stack mm (= page mm) per CSS pixel at the current zoom. */
  mmPerPixel: number
  /** The user's snap settings with held modifiers applied; absent: the sketch tool defaults. */
  snap?: SnapSettings
  /**
   * The user's snap settings as stored, without the held modifiers, given while Shift is held: the
   * pen's Shift draws straight at the user's angle increment, not Shift's inverted orthogonal.
   * Absent: `snap`.
   */
  userSnap?: SnapSettings
  /** Acquired tracking points of the run (snap tracking); absent: none. */
  acquired?: readonly AcquiredPoint[]
  shift?: boolean
  alt?: boolean
  /**
   * ⌘ (macOS) or Ctrl held: a node click in a tool that takes them (`PdfHostedTool.modClick`).
   */
  mod?: boolean
  /**
   * The pointer left the page view (a `move` with no button held, at the exit point): a sketch
   * session drops its hover; other tools take it as a move there.
   */
  left?: boolean
  /**
   * The running tool's snap role (`PdfToolHost.snapRole`), set by the host; a role the tool passes
   * to `pagePointer` wins. Absent: `markup`.
   */
  role?: SnapToolRole
  /** Snap through every target, demoted ones included: a Tab choice snap relevance left out (R5). */
  unfiltered?: boolean
  /**
   * A `drag`'s coalesced samples before its own point, oldest first, stack mm: only for a tool that
   * asks for them (`PdfHostedTool.wantsTrail`) and only where the browser gives them; absent: none.
   */
  trail?: readonly Point2[]
  /**
   * The press's `PointerEvent.pointerType` on its click's and drag's events when it is not a mouse
   * (`pen`, `touch`; PS10); absent: a mouse.
   */
  pointerType?: string
  /**
   * What the page view shows, stack mm (a sketch session's own nodes outside it line nothing up);
   * absent: not known.
   */
  visible?: PdfVisibleStack
}

/** The part of the stack a page view shows, stack mm. */
export interface PdfVisibleStack {
  min: Point2
  max: Point2
}

/** A sample on the tool's page: the cursor in page mm, past the page's edge as well (decision 6). */
export interface PdfPagePointer {
  page: PdfToolPage
  /** The cursor in the page's mm, beyond its edge too (decision 6). */
  point: Point2
  mmPerPixel: number
  /** Snap targets of the page near the cursor (`pdfSnapTargets`: markups, measurements, linework). */
  targets: SnapTargets
  /** The reference segment or arc of a target key (`PdfSnapTargetSet.reference`). */
  reference: PdfSnapTargetSet['reference']
  /** The snap status message (a page too dense to snap to its drawing), or null. */
  snapMessage: string | null
  snap?: SnapSettings
  acquired?: readonly AcquiredPoint[]
  shift?: boolean
  alt?: boolean
  /** ⌘/Ctrl held (`PdfToolPointer.mod`). */
  mod?: boolean
  /** `PdfToolPointer.role` and `unfiltered`, kept for a sample read again on another page. */
  role?: SnapToolRole
  unfiltered?: boolean
  /** `PdfToolPointer.visible`, stack mm still. */
  visible?: PdfVisibleStack
}

/**
 * The sample on a tool's page. `pageId`: the page of the markup being drawn (after its first
 * point), else the page under the cursor is taken; null when there is none (the cursor is off every
 * page before the first point). `from`: the drawing start of the step (perpendicular feet). `role`:
 * the kind of tool for snap relevance (`snapRoleOfKind`), default `markup`.
 */
export function pagePointer(
  pointer: PdfToolPointer,
  context: Pick<PdfToolContext, 'stack' | 'document' | 'hiddenLayerIds' | 'snapContent'>,
  pageId: string | null,
  from: Point2 | null = null,
  role: SnapToolRole | undefined = undefined,
): PdfPagePointer | null {
  const snapRole = role ?? pointer.role ?? 'markup'
  const locked = pageId !== null ? context.stack.byId.get(pageId) : undefined
  const page = locked ? toolPageOf(locked) : pageUnderPoint(context.stack, pointer.stack)
  if (!page) return null
  const point = stackToPageMm(page.slot, pointer.stack)
  const snap = pdfSnapTargets({
    document: context.document,
    pageId: page.pageId,
    point,
    mmPerPixel: pointer.mmPerPixel,
    hiddenLayerIds: context.hiddenLayerIds,
    ...(context.snapContent ? { content: context.snapContent } : {}),
    from,
    ...(snapRole !== 'markup' ? { role: snapRole } : {}),
    ...(pointer.unfiltered ? { unfiltered: true } : {}),
  })
  return {
    page,
    point,
    mmPerPixel: pointer.mmPerPixel,
    targets: snap.targets,
    reference: snap.reference,
    snapMessage: snap.message,
    ...(pointer.snap ? { snap: pointer.snap } : {}),
    ...(pointer.acquired ? { acquired: pointer.acquired } : {}),
    ...(pointer.shift ? { shift: true } : {}),
    ...(pointer.alt ? { alt: true } : {}),
    ...(pointer.mod ? { mod: true } : {}),
    ...(pointer.role ? { role: pointer.role } : {}),
    ...(pointer.unfiltered ? { unfiltered: true } : {}),
    ...(pointer.visible ? { visible: pointer.visible } : {}),
  }
}

/**
 * A sample read again on the page `pageId`: the same cursor in that page's mm. For a run that
 * returns to a page the cursor has left (a step forward onto a freed page). `from` and `role` as in
 * `pagePointer`.
 */
export function pagePointerOnPage(
  sample: PdfPagePointer,
  context: Pick<PdfToolContext, 'stack' | 'document' | 'hiddenLayerIds' | 'snapContent'>,
  pageId: string,
  from: Point2 | null = null,
  role: SnapToolRole | undefined = undefined,
): PdfPagePointer | null {
  if (sample.page.pageId === pageId) return sample
  const pointer: PdfToolPointer = {
    stack: pageToStack(sample.page.slot, sample.point),
    mmPerPixel: sample.mmPerPixel,
    ...(sample.snap ? { snap: sample.snap } : {}),
    ...(sample.acquired ? { acquired: sample.acquired } : {}),
    ...(sample.shift ? { shift: true } : {}),
    ...(sample.alt ? { alt: true } : {}),
    ...(sample.mod ? { mod: true } : {}),
    ...(sample.role ? { role: sample.role } : {}),
    ...(sample.unfiltered ? { unfiltered: true } : {}),
    ...(sample.visible ? { visible: sample.visible } : {}),
  }
  return pagePointer(pointer, context, pageId, from, role)
}

// ── Author (decision 9) ──────────────────────────────────────────────────────────────────────

/**
 * Where tools get the author of a new markup: `pdfAuthorStore()` of `P2-k` (`appMarkupAuthor`),
 * which answers at once when a name is saved and otherwise after the first-markup dialog; tests
 * use `fixedMarkupAuthor`.
 */
export interface PdfMarkupAuthorPort {
  /** The name for a markup about to be committed; null or blank: "Guest" (Cancel). */
  request(): Promise<string | null>
}

/** The author: the port's answer, else "Guest" (Cancel). */
export async function resolveMarkupAuthor(port: PdfMarkupAuthorPort): Promise<string> {
  const answered = (await port.request())?.trim()
  return answered || GUEST_MARKUP_AUTHOR
}

/** An author port that never asks. */
export const fixedMarkupAuthor = (name: string): PdfMarkupAuthorPort => ({
  request: async () => name,
})

/** The app's author port: the PDF author setting and its first-markup dialog (`P2-k`). */
export const appMarkupAuthor = (): PdfMarkupAuthorPort => pdfAuthorStore()

// ── Default styles (decision 8) ──────────────────────────────────────────────────────────────

/**
 * The style a new markup of a kind takes: the last one used for the kind. `appMarkupStyleDefaults`
 * keeps it in `localStorage` (`auxx-pdf-markup-defaults` v1, `P2-k`); `memoryMarkupStyleDefaults`
 * in memory (tests).
 */
export interface PdfMarkupStyleDefaults {
  /** A fresh copy the caller may change. */
  read(kind: PdfMarkupKind): PdfMarkupStyle
  write(kind: PdfMarkupKind, style: PdfMarkupStyle): void
  /**
   * The look of the next link: the remembered one, else `PDF_LINK_DEFAULT_LOOK`. Absent: the
   * default.
   */
  readLinkLook?(): PdfLinkLook
  writeLinkLook?(look: PdfLinkLook): void
  /**
   * The line ends of the next line or arrow, read when the tool starts (`toolLineEnds`) and written
   * with the style. Absent: the kind's default.
   */
  readLineEnds?(kind: PdfLineEndKind): PdfLineEnds
  writeLineEnds?(kind: PdfLineEndKind, ends: PdfLineEnds): void
  /**
   * The leader end of the next callout (BP10), read when the tool starts (`toolLeaderEnd`) and
   * written with the style. Absent: `DEFAULT_LEADER_END`.
   */
  readLeaderEnd?(kind: PdfLeaderEndKind): PdfLineEnd
  writeLeaderEnd?(kind: PdfLeaderEndKind, end: PdfLineEnd): void
  /**
   * The end sizes of the next line or arrow (ES10), remembered with the ends (`toolLineEndSizes`).
   * Absent: both Auto.
   */
  readLineEndSizes?(kind: PdfLineEndKind): PdfLineEndSizes
  writeLineEndSizes?(kind: PdfLineEndKind, sizes: PdfLineEndSizes): void
  /** The leader end size of the next callout (ES10), with its leader end. Absent: Auto. */
  readLeaderEndSize?(kind: PdfLeaderEndKind): PdfEndSize
  writeLeaderEndSize?(kind: PdfLeaderEndKind, size: PdfEndSize): void
}

/** The line ends a tool of `kind` starts with. */
export const toolLineEnds = (styles: PdfMarkupStyleDefaults, kind: PdfLineEndKind): PdfLineEnds =>
  styles.readLineEnds?.(kind) ?? defaultLineEnds(kind)

/** The leader end a tool of `kind` starts with. */
export const toolLeaderEnd = (styles: PdfMarkupStyleDefaults, kind: PdfLeaderEndKind): PdfLineEnd =>
  styles.readLeaderEnd?.(kind) ?? DEFAULT_LEADER_END

/** The end sizes a tool of `kind` starts with (ES10); null is Auto. */
export const toolLineEndSizes = (
  styles: PdfMarkupStyleDefaults,
  kind: PdfLineEndKind,
): PdfLineEndSizes => styles.readLineEndSizes?.(kind) ?? [null, null]

/** The leader end size a tool of `kind` starts with (ES10); null is Auto. */
export const toolLeaderEndSize = (
  styles: PdfMarkupStyleDefaults,
  kind: PdfLeaderEndKind,
): PdfEndSize => styles.readLeaderEndSize?.(kind) ?? null

/** The app's default styles: `markupDefaultStyle` and `rememberMarkupStyle` of `P2-k`. */
export const appMarkupStyleDefaults: PdfMarkupStyleDefaults = Object.freeze({
  read: (kind: PdfMarkupKind) => structuredClone(markupDefaultStyle(kind)),
  write: (kind: PdfMarkupKind, style: PdfMarkupStyle) => {
    rememberMarkupStyle(kind, style)
  },
  readLinkLook: () => markupDefaultLinkLook(),
  writeLinkLook: (look: PdfLinkLook) => {
    rememberLinkLook(look)
  },
  readLineEnds: (kind: PdfLineEndKind) => markupDefaultLineEnds(kind),
  writeLineEnds: (kind: PdfLineEndKind, ends: PdfLineEnds) => {
    rememberLineEnds(kind, ends)
  },
  readLeaderEnd: (kind: PdfLeaderEndKind) => markupDefaultLeaderEnd(kind),
  writeLeaderEnd: (kind: PdfLeaderEndKind, end: PdfLineEnd) => {
    rememberLeaderEnd(kind, end)
  },
  readLineEndSizes: (kind: PdfLineEndKind) => markupDefaultLineEndSizes(kind),
  writeLineEndSizes: (kind: PdfLineEndKind, sizes: PdfLineEndSizes) => {
    rememberLineEndSizes(kind, sizes)
  },
  readLeaderEndSize: (kind: PdfLeaderEndKind) => markupDefaultLeaderEndSize(kind),
  writeLeaderEndSize: (kind: PdfLeaderEndKind, size: PdfEndSize) => {
    rememberLeaderEndSize(kind, size)
  },
})

export function memoryMarkupStyleDefaults(
  seed: Partial<Record<PdfMarkupKind, PdfMarkupStyle>> = {},
): PdfMarkupStyleDefaults {
  const saved = new Map<PdfMarkupKind, PdfMarkupStyle>(
    Object.entries(seed) as [PdfMarkupKind, PdfMarkupStyle][],
  )
  let linkLook: PdfLinkLook = { ...PDF_LINK_DEFAULT_LOOK }
  const lineEnds = new Map<PdfLineEndKind, PdfLineEnds>()
  const leaderEnds = new Map<PdfLeaderEndKind, PdfLineEnd>()
  const lineEndSizes = new Map<PdfLineEndKind, PdfLineEndSizes>()
  const leaderEndSizes = new Map<PdfLeaderEndKind, PdfEndSize>()
  return {
    read: (kind) => structuredClone(saved.get(kind) ?? defaultMarkupStyle(kind)),
    write: (kind, style) => {
      saved.set(kind, structuredClone(style))
    },
    readLinkLook: () => ({ ...linkLook }),
    writeLinkLook: (look) => {
      linkLook = { appearance: look.appearance, hover: look.hover }
    },
    readLineEnds: (kind) => structuredClone(lineEnds.get(kind) ?? defaultLineEnds(kind)),
    writeLineEnds: (kind, ends) => {
      lineEnds.set(kind, structuredClone(ends))
    },
    readLeaderEnd: (kind) => leaderEnds.get(kind) ?? DEFAULT_LEADER_END,
    writeLeaderEnd: (kind, end) => {
      leaderEnds.set(kind, end)
    },
    readLineEndSizes: (kind) => {
      const sizes = lineEndSizes.get(kind)
      return sizes ? [sizes[0], sizes[1]] : [null, null]
    },
    writeLineEndSizes: (kind, sizes) => {
      lineEndSizes.set(kind, [sizes[0], sizes[1]])
    },
    readLeaderEndSize: (kind) => leaderEndSizes.get(kind) ?? null,
    writeLeaderEndSize: (kind, size) => {
      leaderEndSizes.set(kind, size)
    },
  }
}

// ── Drafts and commit ────────────────────────────────────────────────────────────────────────

/** What a tool hands over to commit: one markup without its identity, author and times. */
export type PdfMarkupDraft = {
  [K in PdfMarkupKind]: {
    kind: K
    pageId: string
    geometry: PdfMarkupGeometryMap[K]
    style: PdfMarkupStyle
    /** Absent: the kind's Bluebeam subject (`defaultMarkupSubject`). */
    subject?: string
    /** Measurement kinds: the type, own values and label; absent: the kind's Default. */
    measurement?: PdfMeasurementDraftFields
    /**
     * Plain markup kinds: the markup type it follows; the command funnel writes the type's subject
     * and kind fields. Absent: untyped.
     */
    markupTypeId?: string
  }
}[PdfMarkupKind]

/** What a measurement draft adds: its type, own values and own label. */
export interface PdfMeasurementDraftFields {
  typeId: string
  overrides?: PdfMeasurementOverrides
  /** Its own label text, written as the markup's `labelText`. */
  label?: string
  /**
   * A takeoff object's values by hand, by field id (takeoff-fields.md F5 level 2): the measure
   * tools' sticky values, the bar's Fields chip and its number rows (F19).
   */
  fields?: PdfFieldValues
}

export const TEXT_REQUIRED_MESSAGE = 'Type some text first.'

/** Why a draft cannot be committed, or null: text kinds need non-blank text (P2-a). */
export function draftRefusal(draft: PdfMarkupDraft): string | null {
  if ((PDF_TEXT_MARKUP_KINDS as readonly string[]).includes(draft.kind)) {
    const geometry = draft.geometry as { text?: string; content?: RichText }
    const blank = geometry.content
      ? !hasRichTextContent(geometry.content)
      : !(geometry.text ?? '').trim()
    if (blank) return TEXT_REQUIRED_MESSAGE
  }
  return null
}

/** The whole markup of a draft: new id, the author, now as both times, default status and layer. */
export function markupFromDraft(
  draft: PdfMarkupDraft,
  identity: { id: string; author: string; now: string },
): PdfMarkup {
  const variant = draft.kind === 'text-markup' ? draft.geometry.variant : undefined
  const measurement = isMeasurementKind(draft.kind)
    ? {
        typeId: draft.measurement?.typeId ?? defaultMeasurementTypeId(draft.kind),
        overrides: structuredClone(draft.measurement?.overrides ?? {}),
        ...(draft.measurement?.label !== undefined ? { labelText: draft.measurement.label } : {}),
        ...(draft.measurement?.fields && Object.keys(draft.measurement.fields).length
          ? { fields: structuredClone(draft.measurement.fields) }
          : {}),
      }
    : {}
  return {
    id: identity.id,
    pageId: draft.pageId,
    kind: draft.kind,
    geometry: structuredClone(draft.geometry),
    subject: draft.subject ?? defaultMarkupSubject(draft.kind, variant),
    author: identity.author,
    statusId: DEFAULT_MARKUP_STATUS_ID,
    layerId: DEFAULT_MARKUP_LAYER_ID,
    comments: [],
    createdAt: identity.now,
    modifiedAt: identity.now,
    locked: false,
    style: structuredClone(draft.style),
    ...measurement,
    ...(draft.markupTypeId && !isMeasurementKind(draft.kind)
      ? { markupTypeId: draft.markupTypeId }
      : {}),
  } as PdfMarkup
}

/** What a commit needs beyond the drafts. */
export interface PdfToolCommitEnv {
  /** The history at commit time (read after the author prompt, which may take a while). */
  history(): PdfHistory | null
  /**
   * Runs the command on the open document instead of `history()` directly (the app:
   * `session.run`, which also autosaves and redraws); absent: `runPdfCommand` on `history()`.
   * `afterCut` runs in the same commit, after a stitched plan's seams have cut what `mutate` drew.
   */
  run?(
    mutate: HistoryMutation<PdfDocument>,
    afterCut?: HistoryMutation<PdfDocument>,
  ): PdfCommandResult
  /**
   * The document `run` edits, as its sheet store shows it (SH7: a project tab has no history of
   * its own here); absent: `history()`'s document.
   */
  document?(): PdfDocument | null
  author: PdfMarkupAuthorPort
  styles: PdfMarkupStyleDefaults
  now?: () => string
  newId?: () => string
  /**
   * Asked when a new Area overlaps Areas of other conditions on its page: true subtracts it from
   * them in the same undo step as the add; false keeps the overlap. Absent: never asked.
   */
  areaOverlap?(question: PdfAreaOverlapQuestion): Promise<boolean>
  /**
   * Why these drafts cannot be saved as they are (a stitched plan's sheet without a scale), asked
   * before the tool lets go of them, so its points stay.
   */
  refuse?(drafts: readonly PdfMarkupDraft[]): string | null
  /**
   * What the drafts need before they run, waited for: a stitched plan's sheets loaded. Its answer
   * is a refusal, or null.
   */
  prepare?(drafts: readonly PdfMarkupDraft[]): Promise<string | null>
  /**
   * Where a new Area will lie once cut at a stitched plan's seams, each piece on its sheet, with the
   * document holding those sheets. Null: it stays one markup. Asked after `prepare`.
   */
  areaPieces?(draft: PdfMarkupDraft): {
    document: PdfDocument
    pieces: readonly { pageId: string; loops: PdfMeasureRegionGeometry['loops'] }[]
  } | null
}

export type PdfToolCommitResult =
  | {
      status: 'committed'
      ids: string[]
      /** The group the drafts were put in (`PdfDraftCommitOptions.group`). */
      groupId?: string
      result: PdfCommandResult
    }
  | { status: 'refused'; message: string }

/** How a step's drafts are committed, beyond adding them (`PdfToolStep.commitOptions`). */
export interface PdfDraftCommitOptions {
  /**
   * Two or more drafts become one markup group named `name` (default "Group") in the same undo
   * step as the add (`groupMarkupsMutation`); a single draft is added ungrouped.
   */
  group?: { name?: string }
  /**
   * False: the drafts' styles are not written as their kinds' defaults (a placed signature keeps
   * the remembered style of ordinary stamps and text boxes). Default: written (decision 8).
   */
  rememberStyles?: boolean
}

/**
 * Commits drafts as one undo step (`addMarkupsMutation`, then `groupMarkupsMutation` when
 * `options.group` asks for it): refuses a blank text draft before asking for the author, waits for
 * the author (decision 9), then writes each kind's style, and a line's ends (BP10), as its new
 * default (decision 8) unless `options.rememberStyles` is false. A rejected or stale command reports its first error.
 */
export async function commitMarkupDrafts(
  env: PdfToolCommitEnv,
  drafts: readonly PdfMarkupDraft[],
  options: PdfDraftCommitOptions = {},
): Promise<PdfToolCommitResult> {
  if (!drafts.length) return { status: 'refused', message: 'There is no markup to add.' }
  for (const draft of drafts) {
    const refusal = draftRefusal(draft)
    if (refusal) return { status: 'refused', message: refusal }
  }
  const author = await resolveMarkupAuthor(env.author)
  const notReady = (await env.prepare?.(drafts)) ?? null
  if (notReady) return { status: 'refused', message: notReady }
  // A new Area over another condition's: subtract it from them, in the same step.
  const question = env.areaOverlap ? areaOverlapQuestion(env, drafts) : null
  const subtract = question ? await env.areaOverlap!(question) : false
  const history = env.run ? null : env.history()
  if (!env.run && !history) return { status: 'refused', message: 'The document is closed.' }
  const now = env.now?.() ?? new Date().toISOString()
  const newId = env.newId ?? newPdfId
  const markups = drafts.map((draft) => markupFromDraft(draft, { id: newId(), author, now }))
  const ids = markups.map((markup) => markup.id)
  const add = addMarkupsMutation(markups, { now })
  let groupId: string | undefined
  // One mutation, so one history entry: the group is made of the markups just added.
  const group =
    options.group && markups.length > 1
      ? groupMarkupsMutation(ids, {
          now,
          newId,
          ...(options.group.name ? { name: options.group.name } : {}),
          onGrouped: (id) => {
            groupId = id
          },
        })
      : null
  // Every piece of a shape a seam cut is subtracted on its own sheet: `env.run` runs this after the
  // cut, as only then are there pieces.
  const cut: HistoryMutation<PdfDocument> | undefined = subtract
    ? (candidate, base) => {
        for (const id of withSeamPieces(candidate.records.markups, [ids[0]]))
          subtractAreaMutation(id, 'overlapping', { now })(candidate, base)
      }
    : undefined
  const mutation: HistoryMutation<PdfDocument> = group
    ? (candidate, base) => {
        add(candidate, base)
        group(candidate, base)
      }
    : add
  const result = env.run
    ? env.run(mutation, cut)
    : runPdfCommand(
        history!,
        cut
          ? (candidate, base) => {
              mutation(candidate, base)
              cut(candidate, base)
            }
          : mutation,
      )
  if (result.status === 'committed') {
    // Measurement tools remember their type instead (plan, "Measurement types").
    if (options.rememberStyles !== false)
      for (const draft of drafts) {
        if (!isMeasurementKind(draft.kind)) env.styles.write(draft.kind, draft.style)
        if (draft.kind === 'line' || draft.kind === 'arrow') {
          env.styles.writeLineEnds?.(draft.kind, draft.geometry.lineEnds)
          env.styles.writeLineEndSizes?.(draft.kind, lineEndSizesOf(draft.geometry))
        }
        if (draft.kind === 'callout') {
          env.styles.writeLeaderEnd?.(draft.kind, leaderEndOf(draft.geometry))
          env.styles.writeLeaderEndSize?.(draft.kind, draft.geometry.leaderEndSizeMm ?? null)
        }
      }
    return { status: 'committed', ids, ...(groupId ? { groupId } : {}), result }
  }
  return { status: 'refused', message: refusalMessage(result) }
}

function refusalMessage(result: PdfCommandResult): string {
  return result.status === 'rejected'
    ? (result.errors[0] ?? 'The markup could not be added.')
    : result.status === 'stale'
      ? 'The document changed. Draw the markup again.'
      : 'The markup could not be added.'
}

/**
 * Commits geometry edits of existing markups a tool made (a count continued, a polylength continued
 * from an end, an Edit sketch session finished) as one undo step (`setMarkupGeometriesMutation`);
 * no author prompt, no style written.
 */
export function commitMarkupEdits(
  env: PdfToolCommitEnv,
  edits: readonly PdfMarkupGeometryEdit[],
): PdfToolCommitResult {
  if (!edits.length) return { status: 'refused', message: 'There is no markup to change.' }
  const history = env.run ? null : env.history()
  if (!env.run && !history) return { status: 'refused', message: 'The document is closed.' }
  const now = env.now?.() ?? new Date().toISOString()
  const mutation = setMarkupGeometriesMutation(edits, { now })
  const result = env.run ? env.run(mutation) : runPdfCommand(history!, mutation)
  if (result.status === 'committed')
    return { status: 'committed', ids: edits.map((edit) => edit.id), result }
  return { status: 'refused', message: refusalMessage(result) }
}

/**
 * Runs a tool's own command on the open document (`PdfToolStep.mutation`: the Tag edges tool's
 * `setFieldValueMutation` on edges), one undo step; the refusal goes to the bar.
 */
export function commitToolMutation(
  env: PdfToolCommitEnv,
  mutation: HistoryMutation<PdfDocument>,
): PdfToolCommitResult {
  const history = env.run ? null : env.history()
  if (!env.run && !history) return { status: 'refused', message: 'The document is closed.' }
  const result = env.run ? env.run(mutation) : runPdfCommand(history!, mutation)
  if (result.status === 'committed') return { status: 'committed', ids: [], result }
  return { status: 'refused', message: refusalMessage(result) }
}

// ── The hosted tool ──────────────────────────────────────────────────────────────────────────

/** What a tool reads of the app at each event. */
export interface PdfToolContext {
  document: PdfDocument
  /** The page view's stack (pages as laid out with the view rotation). */
  stack: PageStack
  /**
   * The page mm direction that runs right on screen, where the stack does not say (a board's clip,
   * at any angle: its one-page stack is unturned); absent: read from the stack.
   */
  screenRight?: Point2
  /** Markup layers switched off: their markups are not snapped to (decision 11). */
  hiddenLayerIds: ReadonlySet<string>
  /**
   * What tools snap to beside the markups: the tab's linework and the measurements
   * (`lineworkSnapContent`); absent: markups only.
   */
  snapContent?: PdfSnapContent
  styles: PdfMarkupStyleDefaults
  /** New ids for drafts that need them (tests pass a counter). */
  newId?: () => string
  /** The frame's paper units: bar lengths on an uncalibrated page show in them (A1). Default mm. */
  paperUnits?: PdfDisplayUnits
  /**
   * The box (page mm) of the signature form field's widget under `point` of page `pageId`, or null
   * (the Signature tool fits a signature into it); absent: no form.
   */
  signatureFieldAt?(pageId: string, point: Point2): PdfBox | null
  /** Where tools keep the mode they were last set to (`pdfToolModes`); absent: not remembered. */
  toolModes?: PdfToolModeMemory
}

/**
 * The typed-input field Space comes under to a tool that takes it now (`PdfHostedTool.space`): the
 * sketch session flips the draw offset side or turns its selection a quarter turn.
 */
export const PDF_SPACE_FIELD = 'key.space'

/**
 * The typed-input field Tab comes under to a tool that takes it now (`PdfHostedTool.tab`), the
 * value 1: a chain measure's Detect takes its helper line. Otherwise Tab, and Shift+Tab always,
 * cycle the snaps (`usePdfToolSnapAssist`).
 */
export const PDF_TAB_FIELD = 'key.tab'

/**
 * The typed-input field a change of the ⌘/Ctrl key comes under to a tool that asks
 * (`PdfHostedTool.modKey`): true pressed, false released or lost (the window left, the pane no
 * longer the keyboard's). The key stays everyone's: it is neither stopped nor prevented. A Detect
 * preview shows while it is held. Sent by `usePdfToolSnapAssist`.
 */
export const PDF_MOD_KEY_FIELD = 'key.mod'

/**
 * The typed-input field ⌘/Ctrl Enter and a session bar's Finish (`{ run: 'finish' }`) come under: a
 * sketch session ends its running inner tool and finishes. Other tools ignore it.
 */
export const PDF_FINISH_FIELD = 'key.finish'

/**
 * The typed-input field a plain letter comes under to a tool that claims it now
 * (`PdfHostedTool.keys`), its value the letter in lower case (`'m'`): the Paint bucket's Merged
 * switch.
 */
export const PDF_KEY_FIELD = 'tool.key'

/**
 * A right-click the running tool takes now (`PdfHostedTool.takesContext`): it cancels what is under
 * way and no menu opens (a sketch grip that follows the pointer).
 */
export const PDF_CONTEXT_FIELD = 'tool.context'

/**
 * `A` while a chain drawing tool runs outside a sketch session: Arc from Line (or Rectangle), Line
 * from Arc. Area, Perimeter, Linear, Draw zone, Polyline and Polygon take it; the value is ignored.
 */
export const PDF_ARC_TOGGLE_FIELD = 'draw.arc-toggle'

/** Events the host sends a running tool. */
export type PdfToolEvent =
  | { type: 'move'; pointer: PdfToolPointer }
  /**
   * A click; `detail` is the DOM click count, which Chromium does not give on pointer events (it
   * is then 1). `presses` is the host's own count of presses in quick succession at one place, the
   * same in every browser: 2 for a double-click, 3 for a triple-click.
   */
  | { type: 'click'; pointer: PdfToolPointer; detail?: number; presses?: number }
  /**
   * A primary press that became a drag (`pointer`: where it was pressed). `presses` as a click's:
   * 2 for the second press of a double-click held and dragged; absent: 1.
   */
  | { type: 'drag-start'; pointer: PdfToolPointer; presses?: number }
  /** The pointer moved with the button held. */
  | { type: 'drag'; pointer: PdfToolPointer }
  | { type: 'drag-end'; pointer: PdfToolPointer }
  | { type: 'double-click' }
  | { type: 'enter' }
  /** Escape: the tool steps back or ends (`done`). */
  | { type: 'escape' }
  /**
   * Backspace, Delete or Undo while the tool's `steps` says `back`: remove the last placed point.
   */
  | { type: 'step-back' }
  /** Redo while the tool's `steps` says `forward`: put the last removed point back (B3). */
  | { type: 'step-forward' }
  /** The tool is being left (another tool, Select, the bar's Cancel): finish what can be kept. */
  | { type: 'finish' }
  /** Discard everything and end. */
  | { type: 'cancel' }
  /**
   * The bar's red Drop button (`{ run: 'drop-draft' }`): the unfinished draft goes without being
   * saved (a corner and its typed value, a chain's points, a stroke run) and the tool stays armed.
   * Where Escape would save the draft, this does not. A tool that does not hold a draft, or does
   * not know the event, returns its state.
   */
  | { type: 'drop-draft' }
  /**
   * A badge, bar field or bar switch value (`TypedInput`). `shift`: Shift was held (Space under
   * `PDF_SPACE_FIELD`: Shift+Space).
   */
  | { type: 'typed'; input: TypedInput; shift?: boolean }

/** One step of a tool. */
export interface PdfToolStep<S> {
  state: S
  /** Markups to commit (`commitMarkupDrafts`); the tool has already moved on. */
  commit?: PdfMarkupDraft[]
  /** How `commit` is committed: as one group, without remembering the styles; absent: plainly. */
  commitOptions?: PdfDraftCommitOptions
  /** Geometry edits of existing markups to commit (`commitMarkupEdits`), after `commit`. */
  edits?: PdfMarkupGeometryEdit[]
  /** A command of the tool's own to run (`commitToolMutation`), after `edits`; one undo step. */
  mutation?: HistoryMutation<PdfDocument>
  /** The tool ended; the host returns to Select. */
  done?: boolean
  /**
   * Whether this step saved an item, for the bar's Repeat (`./repeat.ts`): off, the tool ends after
   * it; on, a run that ended with it starts again. Absent: a step that commits, edits or mutates
   * saved one. `true`: an item handed to the app (Snapshot's, Scale region's, Link's or Draw zone's
   * request); `false`: a change that is not an item (a condition's Measure to from the bar), or a
   * save that waits for an answer.
   */
  saved?: boolean
  /** Shown in the bar instead of the prompt (`--destructive`). */
  error?: string
  /**
   * Said to the person (`PdfToolHostOptions.onNotice`) once this step's `mutation` is committed, or
   * at once without one: something a run ended on that they should know (Edit sketch put back a
   * markup deleted during the session).
   */
  notice?: string
  /**
   * Redo the document's last undone step, once this step's state stands: a reopened run gives its
   * points back to the saved step (Count).
   */
  redoDocument?: boolean
  /**
   * A point the view pans just enough to show, page mm (a Detect helper's end taken with Tab); the
   * zoom stays. Absent: the view stays.
   */
  reveal?: { pageId: string; point: Point2 }
  /**
   * A box the view fits, page mm (a sketch session's Show issue), zoomed in no further than
   * `maxPxPerMm` CSS px per page mm. Absent: the view stays.
   */
  frame?: { pageId: string; box: PdfBox; maxPxPerMm?: number }
  /** `notice` offers Undo (the document's): Finish closed gaps by itself (SLP8). */
  noticeUndo?: boolean
}

export {
  type PdfToolMarker,
  type PdfToolMeasurement,
  pdfToolMeasurementSegments,
  type PdfToolMoveAxis,
  type PdfToolMoveGrip,
} from './preview-marks'

/** What a preview's badges and their lines are at the host's live screen scale. */
export const pdfToolMeasurementsAt = (
  preview: Pick<PdfToolPreview, 'measurements' | 'measurementsAt'>,
  mmPerPixel: number,
): PdfToolMeasurement[] => preview.measurementsAt?.(mmPerPixel) ?? preview.measurements

const paperLengths = (measurements: PdfToolMeasurement[]): PdfToolMeasurement[] =>
  measurements.map((m) => (m.kind === 'length' ? { ...m, paper: true } : m))

/** A preview whose length badges stay paper lengths (the calibration tools). */
export const paperBadges = (preview: PdfToolPreview | null): PdfToolPreview | null => {
  if (!preview) return preview
  const { measurementsAt } = preview
  return {
    ...preview,
    measurements: paperLengths(preview.measurements),
    ...(measurementsAt
      ? { measurementsAt: (mmPerPixel: number) => paperLengths(measurementsAt(mmPerPixel)) }
      : {}),
  }
}

/**
 * What a running modify tool of Edit sketch marks on the page, by role (`modifyOverlay`) and in
 * page mm: drawn by the shared `SketchModifyMarks` and not as drafts, so their widths and dashes
 * hold at any zoom.
 */
export interface PdfSketchModifyMarks extends SketchModifyOverlay {
  /** The segment a pick would take. */
  hover: SketchModifyHover | null
  /** The unrotated page: a straight reference's dashed line stops at its edges. */
  pageSize: { widthMm: number; heightMm: number }
}

/** What the overlay draws for a running tool, all in page mm of `pageId`. */
export interface PdfToolPreview {
  pageId: string
  /** The markups as they would be committed now (drawn with the markup layer's own drawing). */
  drafts: PdfMarkup[]
  markers: PdfToolMarker[]
  /** Dashed inference guides from the snap engine. */
  guides: { start: Point2; end: Point2 }[]
  measurements: PdfToolMeasurement[]
  /**
   * `measurements` at a screen scale, for badges whose offsets are on screen (Edit sketch's modify
   * tools): a zoom sends no pointer event, so a host asks when it draws (`pdfToolMeasurementsAt`).
   */
  measurementsAt?: (mmPerPixel: number) => PdfToolMeasurement[]
  /** The axis chip of a sketch grip's move. */
  moveAxis?: PdfToolMoveAxis
  /** The move grips of a sketch session's lines, at the host's live screen scale. */
  moveGrips?: (mmPerPixel: number) => PdfToolMoveGrip[]
  /** A sketch grip's way moved, from its base point: a dashed line in the measurement color. */
  travel?: { from: Point2; to: Point2 }
  /** The pane's tooltip now (Edit sketch: a hovered segment's length and tags). */
  title?: string
  /**
   * Translucent fills drawn below the drafts (a sketch session's valid loops and a clip's masks):
   * each one region of `rings` (closed, no repeated first point) filled by the even-odd rule, so a
   * ring inside another is a hole.
   */
  fills?: PdfToolFill[]
  /** The drafts' lines are drawn at least this wide on screen, CSS px (a sketch session's). */
  minLinePx?: number
  /** A session's window or crossing selection being dragged; the host draws it. */
  marquee?: PdfToolMarquee
  /** Edit sketch's running modify tool; the working chains stay in `drafts`. */
  modifyMarks?: PdfSketchModifyMarks
  /**
   * Loose ends after a refused Finish: a large hollow ring in the warning colour over each, above
   * the nodes, pulsing slowly.
   */
  warningRings?: Point2[]
}

/**
 * A marquee of the preview (`PdfToolPreview.marquee`), page mm: the shared `.marquee-overlay` in the
 * page view, the same look painted on a board's canvas. `crossing` is what the selection will do.
 */
export interface PdfToolMarquee {
  pageId: string
  from: Point2
  to: Point2
  crossing: boolean
}

/** A fill of the preview (`PdfToolPreview.fills`), page mm. */
export interface PdfToolFill {
  rings: Point2[][]
  color: string
  opacity: number
}

/** One value of a PDF bar field over what it shows: the value, or Mixed (`PdfFieldState`). */
export interface PdfBarValue<V> {
  /** Undefined while `mixed`. */
  value: V | undefined
  mixed: boolean
}

/** A value that is the same everywhere (a tool's own style). */
export const barValue = <V>(value: V): PdfBarValue<V> => ({ value, mixed: false })

/**
 * A select in a bar, as both bars show one: Mixed reads as no value. The tools build theirs here
 * too (`lineEndStatusField`), so a field in both bars is one control.
 */
export function selectField<V extends string>(
  field: string,
  label: string,
  state: PdfBarValue<V>,
  options: readonly { value: V; label: string }[],
  disabled = false,
): PdfToolStatusField {
  return {
    kind: 'choice',
    field,
    label,
    as: 'select',
    value: state.mixed ? '' : (state.value ?? ''),
    options: options.map(({ value, label: name }) => ({
      value,
      label: name,
      tooltip: name,
    })),
    ...(state.mixed ? { mixed: true } : {}),
    ...(disabled ? { disabled } : {}),
  }
}

/** The field names of a line's Start and End, and a leader's End (the app draws their samples). */
export const LINE_START_FIELD = 'geometry.lineStart'
export const LINE_END_FIELD = 'geometry.lineEnd'
/** The field names of their sizes (ES4): mm, or `END_SIZE_AUTO`. */
export const LINE_START_SIZE_FIELD = 'geometry.startSizeMm'
export const LINE_END_SIZE_FIELD = 'geometry.endSizeMm'
/** The value a size field emits for Auto (the typed value cleared). */
export const END_SIZE_AUTO = 'auto'

/** The size field of a line end field. */
const sizeFieldOf = (field: string): string =>
  field === LINE_START_FIELD ? LINE_START_SIZE_FIELD : LINE_END_SIZE_FIELD

/**
 * A line end in a bar (ES3): the shape as a choice under `field` and its size under `sizeField`
 * (mm, or `END_SIZE_AUTO`), drawn as the Inspector's `LineEndPopover`. `value` is the shape (''
 * while Mixed), as a choice's.
 */
export interface PdfLineEndStatusField {
  kind: 'line-end'
  field: string
  sizeField: string
  label: string
  /** Which side's samples the options show. */
  side: 'start' | 'end'
  value: string
  mixed?: boolean
  /** The size, paper mm, null for Auto. */
  size: PdfBarValue<PdfEndSize>
  /** What Auto draws now, where the Size slider rests (ES7). */
  autoSizeMm: number
  disabled?: boolean
}

/** One line end's field with its size, in the selection bar and in a tool (BP4, ES3). */
export const lineEndStatusField = (
  field: string,
  label: string,
  state: PdfBarValue<PdfLineEnd>,
  size: PdfBarValue<PdfEndSize>,
  autoSizeMm: number,
  disabled = false,
): PdfToolStatusField => ({
  kind: 'line-end',
  field,
  sizeField: sizeFieldOf(field),
  label,
  side: field === LINE_START_FIELD ? 'start' : 'end',
  value: state.mixed ? '' : (state.value ?? ''),
  ...(state.mixed ? { mixed: true } : {}),
  size,
  autoSizeMm,
  ...(disabled ? { disabled } : {}),
})

/** A line tool's Start and End with their sizes; `applyLineEndField` reads them back. */
export const lineEndStatusFields = (
  ends: PdfLineEnds,
  sizes: PdfLineEndSizes,
  autoSizeMm: number,
): PdfToolStatusField[] => [
  lineEndStatusField(LINE_START_FIELD, 'Start', barValue(ends[0]), barValue(sizes[0]), autoSizeMm),
  lineEndStatusField(LINE_END_FIELD, 'End', barValue(ends[1]), barValue(sizes[1]), autoSizeMm),
]

/** The bar's parts for each color's own opacity, as whole percentages (`applyStyleField`). */
export const LINE_OPACITY_FIELD = 'style.lineOpacityPct'
export const FILL_OPACITY_FIELD = 'style.fillOpacityPct'

/**
 * A color's own opacity, the slider of its popover: a part of the color's field, a whole percentage
 * from `min` (a tool 1, a selection 0, as the bar's Opacity), emitted under `field`.
 */
export interface PdfBarOpacity extends PdfBarValue<number> {
  field: string
  min: number
}

export const barOpacityPart = (
  field: string,
  state: PdfBarValue<number>,
  min: number,
): PdfBarOpacity => ({ ...state, field, min })

/**
 * The Line row of a bar: line width (pt), pattern and line color in one control, the compact form
 * of the Inspector's `PdfLineStyleField`. Each part is shown only when not null. It emits one part
 * per change under its own field name (`style.lineWidthPt`, `style.linePattern`,
 * `style.strokeColor`, the color's `opacity`), which `applyStyleField` reads.
 */
export interface PdfLineStyleStatusField {
  kind: 'line-style'
  field: string
  widthPt: PdfBarValue<number> | null
  pattern: PdfBarValue<PdfLinePattern> | null
  color: PdfBarValue<string | null> | null
  /** "Line color" beside a fill, else "Color". */
  colorLabel: string
  /** The color may be None (kinds with an area). */
  allowNone: boolean
  /** The color's opacity, in its popover: null with no color, and on a form field (no opacity). */
  opacity: PdfBarOpacity | null
  disabled?: boolean
}

/**
 * The bar's Fill: a color dot opening the shared color popover, as the Line row's color; None
 * allowed. Emitted under `style.fillColor` as `#rrggbb` or `none`.
 */
export interface PdfFillStatusField {
  kind: 'fill'
  field: string
  label: string
  value: PdfBarValue<string | null>
  disabled?: boolean
  /** No None in the popover (a zone's color). */
  noNone?: boolean
  /** The popover's name; default "<label> color". */
  colorName?: string
  /** The color's opacity, in its popover; absent: it has none (a note's paper, a form field). */
  opacity?: PdfBarOpacity
}

/**
 * The bar's Pattern: one trigger opening the Pattern popover, the pattern thumbnails (None first)
 * and, while a pattern is set, its color, spacing (page mm) and angle, as the Inspector's Pattern
 * row. Each part is emitted under its own name (`FILL_PATTERN_BAR_FIELDS`), the pattern as an id or
 * `none`, which `fillPatternBarPatch` reads.
 */
export interface PdfFillPatternStatusField {
  kind: 'fill-pattern'
  field: string
  label: string
  value: PdfFillPatternFieldState
  disabled?: boolean
  /** The pattern follows the fill's opacity (FO2): the slider of its color; a zone's has none. */
  opacity?: PdfBarOpacity
}

/**
 * The text style row of a bar: Bold, Italic, Underline, Strikethrough, text color and size, the
 * compact form of the Inspector's `PdfTextStyleField`. It emits one part per change under its own
 * field name (`font.bold`, `font.italic`, `font.underline`, `font.strike`, `font.color`,
 * `font.sizePt`), which `applyFontField` reads.
 */
export interface PdfTextStyleStatusField {
  kind: 'text-style'
  field: string
  sizePt: PdfBarValue<number> | null
  bold: PdfBarValue<boolean> | null
  italic: PdfBarValue<boolean> | null
  underline: PdfBarValue<boolean> | null
  strike: PdfBarValue<boolean> | null
  /** Null in the value: `colorNone`'s choice (a label following its line). */
  color: PdfBarValue<string | null> | null
  disabled?: boolean
  /** The override mark of typed markups' own font, as the Inspector's. */
  override?: PdfBarOverride
  /**
   * The parts' field prefix in place of `font` (a plain markup's label font, `labelFont`), so the
   * parts are `<prefix>.sizePt` and so on.
   */
  prefix?: string
  /** The group's name in place of "Text style" ("Label style"). */
  label?: string
  /** The one font family of the text, for Bold's availability; absent: mixed or unknown. */
  family?: PdfMarkupFont['family']
  /** The color menu's choice for no color of its own ("Follow line"), emitted as `none`. */
  colorNone?: string
}

/**
 * The bars' **Label** button: one button, a small "A" in the label's color over its background,
 * opening a popover with the label text (where it can be written), its family, size, bold, italic,
 * color (Follow line first) and background, and the type's override mark with Reset to type. Each
 * part is emitted on its own: the font as `labelFont.<part>` (`labelFontBarPatch`), the text as
 * `LABEL_TEXT_BAR_FIELD`, a reset as the override's `field` and `value`.
 */
export interface PdfLabelStatusField {
  kind: 'label'
  field: string
  label: string
  font: {
    family: PdfBarValue<string>
    sizePt: PdfBarValue<number>
    bold: PdfBarValue<boolean>
    italic: PdfBarValue<boolean>
    /** Null: follows the line. */
    color: PdfBarValue<string | null>
    /** Null: none. */
    background: PdfBarValue<string | null>
  }
  /** The label text, where the bar can write it (the selection bar; a drawing tool's, BP8). */
  text?: {
    state: PdfBarValue<string>
    /** The values the text may insert: a selection's with samples, a tool's without (BP8). */
    badges: readonly PdfLabelFieldBadge[]
    /** The live result of a text on the first markup; in a tool, none yet: the text as typed. */
    result(text: string): string
    /** The mark of typed markups' own `labelText`. */
    override?: PdfBarOverride
  }
  /** The mark of typed markups' own `labelFont`. */
  override?: PdfBarOverride
  /** The selection's own label turn (undefined: Auto); absent in a drawing tool's bar (LB28). */
  rotation?: { value: number | undefined; mixed: boolean }
  /** One label's own leader (LB32); undefined and not Mixed: its type's. */
  leader?: { value: PdfLabelLeader | undefined; mixed: boolean }
  /** The line's color the button's "A" shows while the label follows it; absent: the text color. */
  lineColor?: string
  disabled?: boolean
}

/**
 * The override mark of a bar field over values that follow a type (the Inspector's row mark, with
 * the same states): its Reset to type is emitted as `value` under `field`.
 */
export interface PdfBarOverride {
  /** How many of the selected items set the value themselves. */
  state: 'none' | 'some' | 'all'
  /** The field's name in the reset's accessible name ("Reset Text to type"). */
  label: string
  /** The reset is unavailable (a locked item); the mark keeps its tooltip. */
  disabled?: boolean
  field: string
  value: string
}

/**
 * A name typed in place (a selected group's Name, a measurement's Label in the selection bar):
 * Enter or blur commits a changed name once, Escape restores; emitted as a string under `field`.
 */
export interface PdfNameStatusField {
  kind: 'name'
  field: string
  label: string
  value: string
  placeholder?: string
  disabled?: boolean
  /** A short text: the narrower input. */
  short?: boolean
}

/**
 * A zone's chip (Draw zone, Edit sketch, the selection bar): the Fields chip's One list picker over
 * every choice field a zone may set (`fieldsInContext` with target `zone`: no field the drawing
 * reads, F8), one value per field and at least one in all. A pick under a field's heading sets that
 * field's value, Clear a field's (not the last one). Emitted under `field` as
 * `categoryChipValue(fieldId, name)` (`name` '' clears); a new name becomes a choice of the field
 * with the zone that takes it, and the id `ZONE_NEW_SET_ID` asks for a new field. Stream C builds
 * it (`zone-fields.ts`): `sets` are its fields, by field id.
 */
export interface PdfCategoryValueStatusField {
  kind: 'category-value'
  field: string
  label: string
  /** What it reads: the zones' label (`zoneFieldsLabel`, "Podium · Pour 3"), "Mixed", or the label. */
  summary: string
  /** The swatch of a value that is no option yet. */
  color?: string
  /** Every choice field a zone may set as a row, in list order; a value taken on the page says why. */
  sets: readonly {
    /** The field's id. */
    id: string
    name: string
    /** The value in force (`on: 'some'`: Mixed); none for a field the zones give no value of. */
    chosen: readonly { name: string; on?: 'all' | 'some' }[]
    /** Its value may be cleared: no zone would be left without a value. */
    clearable: boolean
    options: readonly { value: string; label: string; color: string; unavailable?: string }[]
    /** F23: a read-only field, greyed with this reason; `options` is empty. */
    readOnlyReason?: string
  }[]
  disabled?: boolean
}

/** The zone's chip by its takeoff-fields name (F12): the same field kind. */
export type PdfZoneFieldsStatusField = PdfCategoryValueStatusField

/** How many of the edited items hold their own value at the level the bar edits (the dot). */
export type PdfFieldOwnState = 'none' | 'some' | 'all'

/**
 * One choice field of the **Fields** chip: its heading in the One list picker, the choices offered
 * in the selection's context (`choicesInContext`), the values in force with where each came from,
 * and Clear while a value is held at the level edited.
 */
export interface PdfFieldChipRow {
  /** The field's id. */
  id: string
  name: string
  /** F11: several values, as copies or as tags; absent: one value. */
  several?: PdfFieldSeveralMode
  /**
   * The values in force (`on: 'some'`: on only some of the items, Mixed), each with its origin as
   * the picker's row shows it ("by hand", "zone Podium", "condition") when one origin holds for all.
   */
  chosen: readonly { name: string; on?: 'all' | 'some'; from?: string }[]
  /** Whether the value is held at the level edited (by hand, on the item, on the edge, sticky). */
  own: PdfFieldOwnState
  /** Where the value in force comes from and what lies below it (the heading's tooltip). */
  origin?: string
  options: readonly { value: string; label: string; color: string }[]
  /** A yes/no field: its choices are Yes and No, so none is created or edited. */
  fixed?: boolean
}

/**
 * The bar's **Fields** chip (replaces the Categories chip): one chip for every choice and yes/no
 * field that applies (U3, U4), the One list picker inside with a heading per field. It reads
 * "Fields" while no value is in force, else the values ("Podium · Pour 3"), Mixed for a field that
 * differs. A change is emitted under `field` as `fieldChipValue(fieldId, op, name)`. The measure
 * tools write the run's sticky values with it, the selection bar values by hand
 * (`setFieldValueMutation`).
 */
export interface PdfFieldsStatusField {
  kind: 'fields'
  field: string
  label: string
  /** What the chip reads. */
  summary: string
  /** Some value is held at the level edited: the chip's dot. */
  own: PdfFieldOwnState
  rows: readonly PdfFieldChipRow[]
  /**
   * The families (folder ids) of what the chip edits: a field created from it is used by them
   * (F16). Empty: no family.
   */
  familyIds: readonly string[]
  /** While drilled in: what the chip edits ("this item", "these 2 edges"), for `/` and the tooltip. */
  scope?: string
  disabled?: boolean
}

/**
 * What a change of the Fields chip does to a field: one value set, a value of several added or
 * taken off, or Clear (Reset: one level down, F5).
 */
export type PdfFieldChipOp = 'set' | 'add' | 'remove' | 'clear'

/** The Fields chip's emitted value: field `fieldId`, the change, and the value's name. */
export const fieldChipValue = (fieldId: string, op: PdfFieldChipOp, name = ''): string =>
  `${fieldId}\n${op}\n${name}`

/** The field, the change and the name of an emitted Fields chip value, or null. */
export function readFieldChipValue(
  value: unknown,
): { fieldId: string; op: PdfFieldChipOp; name: string } | null {
  if (typeof value !== 'string') return null
  const [fieldId, op, ...rest] = value.split('\n')
  if (!fieldId || (op !== 'set' && op !== 'add' && op !== 'remove' && op !== 'clear')) return null
  return { fieldId, op, name: rest.join('\n') }
}

/** What a number row emits for Reset (one level down, F5). */
export const FIELD_RESET_VALUE = '__field-reset'

/**
 * A **number or length field row** of the bar (the fields the condition marks for the bar, as the
 * condition Inputs were): the field's name with its override dot, the value typed in place, the
 * origin in the tooltip. Emits the value (a length in mm) under `field`, or `FIELD_RESET_VALUE`
 * from the dot.
 */
export interface PdfFieldNumberStatusField {
  kind: 'field-number'
  field: string
  /** The field's id. */
  fieldId: string
  label: string
  numberKind: 'number' | 'length'
  /** The value in force; null: none ("(No value)") or Mixed. */
  value: number | null
  mixed?: boolean
  /** A length's display units and rounding (the page's scale, else the fallback). */
  preferences?: DisplayPreferences
  /** A number's unit after it ("kg/m³"). */
  unit?: string
  /** An area, a volume or a compound: read and typed in the project's units, held in base numbers. */
  measured?: PdfFieldBarMeasured
  /** The Repeat field (F18): a whole number of 1 or more, shown as "×N". */
  repeat?: boolean
  /** A length that may be below zero: Offset alone (`fieldAllowsNegative`, TP5). */
  allowNegative?: boolean
  /** The value is held at the level edited: the dot, and Reset. */
  own: PdfFieldOwnState
  /** Where the value comes from and what lies below it ("From zone High bay · condition says 3.20 m"). */
  origin?: string
  /** While drilled in: what the row edits ("this item"), for `/`. */
  scope?: string
  /** Why the field takes no value here (a field the drawing reads, on an item: F8, F17). */
  disabledReason?: string
  disabled?: boolean
  /** VF37: a length of one area offers Varies and Slope arrow, as the Inspector's row does. */
  varies?: { on: boolean; markupId: string }
}

/** What a number row emits for its Varies switch (VF37). */
export const FIELD_VARIES_VALUE = '__field-varies'

/**
 * A drawn slope arrow's fields in Edit sketch's bar: Values or Slope, Tail, then Head or Slope,
 * with what it reads and Redraw and Remove. Emits `sketchArrowInput`s under `field`.
 */
export interface PdfSlopeArrowStatusField {
  kind: 'slope-arrow'
  field: string
  fieldId: string
  /** The field's name. */
  label: string
  /** Counts up each time Tail should take the cursor. */
  focus: number
  specify: PdfVaryingArrow['specify']
  tail: number | null
  head: number | null
  /** An end that follows the object it was picked from. */
  linked: { tail: boolean; head: boolean }
  slopeRadians: number | null
  /** The slope its values make, for the readout; null where it cannot be told. */
  slopeRead: number | null
  /** What the plane reads at the head, for the readout. */
  headRead: number | null
  preferences: DisplayPreferences
  slopeFormat: SlopeFormat
  /** Why the field reads blank, though its values are all given (VF36). */
  notice?: string
}

/**
 * The breadcrumb while drilled into a count's items or an object's edges (the mockup's bar):
 * "Columns 600×600 › Item 3 of 12", "Slab 200 › Edge 2 of 6". The fields after it edit the item or
 * the edge. Read only; not an entry of `/`.
 */
export interface PdfFieldCrumbStatusField {
  kind: 'field-crumb'
  field: string
  /** The object: its condition's name. */
  parent: string
  /** The part: "Item 3 of 12", "2 items of 12", "Edge 2 of 6". */
  part: string
}

/**
 * A **Rows field** of the bar: `Opening sizes 6 · 98.14 ft²`, `No rows` or `Mixed`, opening its
 * table in a popover. Writes through the table's own commands, not through `emit`; not an entry of
 * `/`.
 */
export interface PdfFieldRowsStatusField {
  kind: 'field-rows'
  field: string
  label: string
  table: PdfRowsTable
  disabled?: boolean
}

/**
 * Match properties' **Fields** group: a switch, emitted as a boolean under `field`, reading `Fields
 * 5 of 7` over the answers of the source held, and a list of them to tick. The chip reads and
 * writes the ticks itself (`copy-field-ticks.ts`), not through `emit`.
 */
export interface PdfMatchFieldsStatusField {
  kind: 'match-fields'
  field: string
  label: string
  tooltip: string
  on: boolean
  /** The source's answers; null: no source held, or it shows none. */
  entries: readonly PdfCopiedField[] | null
  /** What they were taken from, as the card's "From" line reads it. */
  place: string | null
}

/** The zone chip's emitted value: the field (or set) and the value's name ('' for none). */
export const categoryChipValue = (setId: string, name: string): string => `${setId}\n${name}`
/** The set and name of an emitted chip value, or null. */
export function readCategoryChipValue(value: unknown): { setId: string; name: string } | null {
  if (typeof value !== 'string') return null
  const at = value.indexOf('\n')
  return at > 0 ? { setId: value.slice(0, at), name: value.slice(at + 1) } : null
}

/**
 * An **Edge tags** chip: the chain measure tools' tags for every edge drawn and the Tag edges
 * tool's tags to apply. It reads "Edge tags" or the values, and opens one list of the values of the
 * sets that apply to edges, several per set. A change is emitted under `field` as
 * `edgeTagChipValue(setId, op, name)`.
 */
export interface PdfEdgeTagsStatusField {
  kind: 'edge-tags'
  field: string
  label: string
  /** What the chip reads. */
  summary: string
  /** What the chip's values do (its tooltip). */
  note: string
  sets: readonly {
    id: string
    name: string
    /** The chosen values (`on: 'some'`: on only some of the picked edges, Mixed). */
    values: readonly { name: string; color: string; on?: 'all' | 'some' }[]
    options: readonly { value: string; label: string; color: string }[]
  }[]
  disabled?: boolean
}

/** The Edge tags chip's emitted value: a value of a set added or removed. */
export const edgeTagChipValue = (setId: string, op: 'add' | 'remove', name: string): string =>
  `${setId}\n${op}\n${name}`
/** The set, the change and the name of an emitted Edge tags chip value, or null. */
export function readEdgeTagChipValue(
  value: unknown,
): { setId: string; op: 'add' | 'remove'; name: string } | null {
  if (typeof value !== 'string') return null
  const [setId, op, ...rest] = value.split('\n')
  if (!setId || (op !== 'add' && op !== 'remove') || !rest.length) return null
  return { setId, op, name: rest.join('\n') }
}

/** An on/off option of a tool drawn as a labelled switch; emitted as a boolean under `field`. */
export interface PdfToggleStatusField {
  kind: 'toggle'
  field: string
  label: string
  tooltip: string
  on: boolean
  /** Drawn as a pressed button instead of a switch. */
  as?: 'button'
  /** Why it cannot be used now; absent: it can. */
  disabledReason?: string
}

/**
 * The Signature tool's dropdown: the saved signatures of this browser, read live by the field, each
 * with its Initials entry, then "New signature…" and "Edit signatures…". A choice is emitted as a
 * string under `field` (`signatureRequestValue`, `./signature/requests`), which the tool hands to
 * the app as a `PdfSignatureRequest`.
 */
export interface PdfSignatureStatusField {
  kind: 'signature'
  field: string
  label: string
  /** The saved signature and mark the tool places; null: art that is no saved entry's. */
  current: { signatureId: string; mark: PdfSignatureMarkRole } | null
  /** What the field reads when `current` is null or names a signature deleted since. */
  fallback: string
  disabled?: boolean
}

/**
 * Simplify *n* ▾ of a sketch session's bar: the shell's split command. `count`: the nodes the click
 * removes (0: no pill, the main part opens the menu); `hint`: the hover card's lines; `preview`:
 * the page points the hover draws (red ✕ removed, amber rings kept). A click emits `'run'` under
 * `field`.
 */
export interface PdfSimplifyStatusField {
  kind: 'simplify'
  field: string
  label: string
  count: number
  hint: { counts: readonly string[]; change: string; kept: string | null } | null
  preview: {
    pageId: string
    removed: readonly Point2[]
    kept: readonly Point2[]
  } | null
  /** The session's page is uncalibrated: the special tools' lengths open in page mm. */
  paper?: boolean
  disabledReason?: string
  /**
   * Close gaps & clean up in the ▾: `count` the fixes (0 greys it); a click emits `value` under
   * `field`, the hover `'all'` on `hoverField` ('' when it leaves).
   */
  cleanUp?: { count: number; value: string; hoverField: string }
}

/**
 * Detect's split button (`detectSwitchField`): the main part switches Detect on and off on `field`
 * and names the chosen option ("Detect · Outline"); the ▾ lists `choices`, the chosen one checked,
 * and picking one emits its value on `optionField`.
 */
export interface PdfDetectStatusField {
  kind: 'detect'
  /** The switch: `true` or `false`. */
  field: string
  /** The option: a `DetectFollowOption`. */
  optionField: string
  label: string
  tooltip: string
  on: boolean
  option: DetectFollowOption
  choices: readonly { value: DetectFollowOption; label: string; description: string }[]
  disabledReason?: string
}

/**
 * **Show issue *n* of *m*** beside a sketch session's refused Finish: a click emits `1` on `field`
 * (the next problem, framed in the view). `index`: the problem shown, 0-based (-1 before the first
 * step).
 */
export interface PdfSketchIssuesStatusField {
  kind: 'sketch-issues'
  field: string
  label: string
  index: number
  count: number
  tooltip: string
}

/**
 * **Fix *n* issues ▾** beside a sketch session's refused Finish: the main part emits `'all'` on
 * `field`, a ▾ entry its kind; the pointer or focus on either emits the same on `hoverField` (the
 * page preview) and '' when it leaves. `disabledReason`: nothing of the problems left can be fixed.
 */
export interface PdfSketchFixStatusField {
  kind: 'sketch-fix'
  field: string
  hoverField: string
  label: string
  count: number
  kinds: readonly { kind: string; count: number; label: string }[]
  tooltip: string
  disabledReason?: string
}

/**
 * Connect (`J`) and Merge points ▾ (`⇧J`) of a sketch session's bar, after Simplify: a click emits
 * the command (`connect`, `merge`, `merge-center`) on `field`; the pointer or focus on a button
 * emits it on `hoverField` (the page preview), and '' when it leaves. `connect` and `merge`: why
 * each is greyed, or null.
 */
export interface PdfSketchPointsStatusField {
  kind: 'sketch-points'
  field: string
  hoverField: string
  connect: string | null
  merge: string | null
}

/** The action bar's own field kinds (drawn by `renderPdfStatusField`, `src/pdf/app`). */
export type PdfAppStatusField =
  | PdfLineEndStatusField
  | PdfSimplifyStatusField
  | PdfSketchIssuesStatusField
  | PdfSketchFixStatusField
  | PdfSketchPointsStatusField
  | PdfDetectStatusField
  | PdfFieldsStatusField
  | PdfFieldNumberStatusField
  | PdfSlopeArrowStatusField
  | PdfFieldCrumbStatusField
  | PdfFieldRowsStatusField
  | PdfMatchFieldsStatusField
  | PdfCategoryValueStatusField
  | PdfEdgeTagsStatusField
  | PdfLineStyleStatusField
  | PdfFillStatusField
  | PdfFillPatternStatusField
  | PdfTextStyleStatusField
  | PdfLabelStatusField
  | PdfNameStatusField
  | PdfToggleStatusField
  | PdfSignatureStatusField
/**
 * A field of a PDF bar: a generic one or one of the PDF's own kinds. `hiddenOnBar`: the tool lists
 * it, so a caller without a window sees the whole tool, and the bar on screen leaves it out
 * (`PdfToolBar`).
 */
export type PdfToolStatusField = StatusField<PdfAppStatusField> & { hiddenOnBar?: true }
/** A PDF tool's bar. */
export type PdfToolStatusRow = ToolStatusRow<PdfAppStatusField>

/**
 * One PDF hosted tool (a markup tool, or Select text). The host keeps its state between events, routes pointer events (stack mm)
 * and keys to `reduce`, draws `preview`, shows `statusRow` in the amber action bar and commits each
 * step's `commit` with `commitMarkupDrafts`.
 */
export interface PdfHostedTool<S>
  extends HostedToolFrameSlots<S, PdfToolContext, PdfToolPreview, PdfAppStatusField> {
  /** The tool id (`pdf-<kind>`, an action id of `P2-m`). */
  readonly id: string
  /** The kind it draws; absent for a tool that draws no markup (Select text). */
  readonly kind?: PdfMarkupKind
  readonly label: string
  readonly traits: HostedToolTraits
  begin(context: PdfToolContext): S
  reduce(state: S, event: PdfToolEvent, context: PdfToolContext): PdfToolStep<S>
  preview(state: S, context: PdfToolContext): PdfToolPreview | null
  /** True while the tool holds unfinished input (a placed point, a stroke run). */
  busy(state: S): boolean
  /**
   * Whether Space released on the canvas (not after a Space-drag pan) goes to the tool now, as
   * typed input under `PDF_SPACE_FIELD`; absent: never.
   */
  space?(state: S): boolean
  /**
   * Whether Tab (not Shift+Tab) on the canvas goes to the tool now, as typed input under
   * `PDF_TAB_FIELD`, ahead of the snap cycle; absent: never. A field's Tab stays the field's.
   */
  tab?(state: S): boolean
  /**
   * Whether Shift+Tab on the canvas goes to the tool now, as typed input under `PDF_TAB_FIELD` with
   * the value -1 (a sketch session's Show issue); absent: never, and Shift+Tab cycles the snaps
   * back.
   */
  shiftTab?(state: S): boolean
  /**
   * Whether the tool is told when ⌘/Ctrl is pressed and released, as typed input under
   * `PDF_MOD_KEY_FIELD`; absent: never. Give it for the whole run, so a release is not missed. A
   * key press from a field, dialog or menu is not sent.
   */
  modKey?(state: S): boolean
  /**
   * The plain single-character keys (lower case, `'m'`) the tool takes now, ahead of the app's own
   * keys and chords: a press without ⌘/Ctrl, Alt or Shift, not from a field, dialog or menu, goes to
   * the tool as typed input under `PDF_KEY_FIELD` (the key in lower case) and is stopped there, so
   * no chord starts or completes with it (`MM`, `MP`, `MF` and `MK` while the tool claims `m`), and
   * a chord letter typed before it is dropped. Auto-repeats are stopped without being sent. Absent
   * or empty: none.
   */
  keys?(state: S): readonly string[]
  /**
   * Whether a right-click goes to the tool now, as typed input under `PDF_CONTEXT_FIELD`, instead of
   * opening the menu; absent: never.
   */
  takesContext?(state: S): boolean
  /**
   * Whether ending the tool now, other than by its own Escape or Cancel (another tool, Select, the
   * PDF app switching document or being hidden, the tool replaced for any other reason), first
   * finishes the input it holds: the host then sends `enter` and commits that step, on the document
   * the run drew on, before the usual `finish`. Absent: never.
   */
  finishesOnLeave?(state: S): boolean
  /**
   * The canvas cursor now when the tool picks whole items: its badge, or `refused` over an item it
   * refuses; absent or undefined: the crosshair.
   */
  toolCursor?(state: S): ToolCursor | undefined
  /**
   * Whether a ⌘/Ctrl press without travel goes to the tool now, as a `click` whose pointer has
   * `mod` (Edit sketch adds or removes a node); otherwise the host leaves ⌘/Ctrl presses to the
   * view.
   */
  modClick?(state: S): boolean
  /**
   * Whether the run takes Undo and Redo now instead of the document: `back` while it holds a placed
   * point it can remove (Backspace, Delete, ⌘/Ctrl Z and the toolbar's Undo send `step-back`),
   * `forward` while it holds a removed one (Redo sends `step-forward`); absent: never.
   */
  steps?(state: S): PdfToolSteps
  /**
   * The document's Undo ran with this tool armed: the tool's state after it, `before` being the
   * document before the undo and `context` showing the one after; absent: an undo does not concern
   * the run.
   */
  documentUndone?(state: S, before: PdfDocument, context: PdfToolContext): S
  /**
   * The tool's snap role now: the host's Tab cycle and pointers use it; absent:
   * `snapRoleOfKind(kind)`.
   */
  snapRole?(state: S): SnapToolRole
  /**
   * Whether the tool's `drag` pointers carry the event's coalesced samples
   * (`PdfToolPointer.trail`): the pen and highlighter only, so other tools' drags pay nothing.
   */
  readonly wantsTrail?: boolean
}

/** What a running tool takes of Undo and Redo now (`PdfHostedTool.steps`). */
export interface PdfToolSteps {
  back: boolean
  forward: boolean
}

/** A tool that takes neither (no `steps` slot, or no tool). */
export const NO_TOOL_STEPS: Readonly<PdfToolSteps> = Object.freeze({ back: false, forward: false })

/**
 * The traits of a PDF drawing tool: keys offered first with the sketch gate, Enter finishes,
 * Escape steps back, revisions keep it running (an undo does not end a tool), touch Enter and back.
 */
export const PDF_DRAWING_TRAITS: Readonly<HostedToolTraits> = Object.freeze<HostedToolTraits>({
  revision: 'keep',
  ownErrors: true,
  family: 'sketch',
  escape: 'tool-back',
  endsWithView: false,
  space: false,
  touch: { ...NO_TOUCH_KEYS, enter: 'finish', back: true },
  releasesSelect: true,
  keepsSelectMultiple: false,
  selectionDistances: false,
  keys: {
    phase: 'capture',
    gate: 'sketch',
    enter: 'used',
    enterWithAlt: false,
    objectEdit: false,
    deletesSelection: false,
    typesIntoSelection: false,
    shortcuts: 'all',
  },
})

// ── The red and green buttons of a drawing tool's bar ─────────────────

/**
 * One of the two buttons that end a drawing tool's bar (TF1): its words, what it runs, and why it
 * is refused (TF9: only a refused step, never "nothing to do"). `text` is always given, so the bar
 * shows what the button does now; `shortcut` as `StatusButton`'s (absent: Esc for the red, Enter
 * for the green; null: no key does the same).
 */
export type PdfEndButton = StatusButton & { text: string }

/** What a tool's draft makes of its two buttons (`endButtons`): the green step and the red drop. */
export interface PdfDraftButtons {
  green: PdfEndButton
  red: PdfEndButton
}

/** What the red button drops (TF6), by its word. */
export type PdfDropKind = 'corner' | 'points' | 'outlines' | 'picks'

/** The words of the two buttons, in one place (TF2 to TF6). */
export const PDF_END_BUTTON_TEXT = Object.freeze({
  done: 'Done',
  cancel: 'Cancel',
  finish: (what: string) => `Finish ${what}`,
  drop: Object.freeze({
    corner: 'Discard corner',
    points: 'Discard points',
    outlines: 'Discard outlines',
    picks: 'Discard picks',
  } satisfies Record<PdfDropKind, string>),
})

/** The green button's Enter: the tool's own step, the canvas keeps the keys. */
const GREEN_ENTER: ToolBarCommand = Object.freeze({ run: 'enter', focus: true })

/**
 * Done (TF4): leaves the tool, as Escape with nothing in progress; Enter does the same (TF5).
 * `tool` names the tool in lower case ("rectangle", "text box").
 */
export const doneButton = (tool: string): PdfEndButton => ({
  text: PDF_END_BUTTON_TEXT.done,
  label: `Done: leave the ${tool} tool`,
  command: { run: 'end' },
  shortcut: 'Enter',
})

/** Cancel (TF2): with nothing unfinished the red button leaves the tool, as Escape does. */
export const cancelButton = (tool: string): PdfEndButton => ({
  text: PDF_END_BUTTON_TEXT.cancel,
  label: `Cancel: leave the ${tool} tool`,
  command: { run: 'end' },
  shortcut: 'Esc',
})

/**
 * The red button with a draft (TF6): it drops and the tool stays armed. A corner (and its typed
 * value) and points, a chain's, a count's, a stroke run's or a session's open outline, and closed
 * outlines go through `drop-draft`, never saved; picks go as Escape drops them (`reset-draft`,
 * the Paint bucket's and Combine's, PB18). The tooltip names Esc only where Escape does the same
 * (TF7): a corner and picks; Escape saves a run of points and closed outlines.
 */
export function dropButton(kind: PdfDropKind): PdfEndButton {
  const text = PDF_END_BUTTON_TEXT.drop[kind]
  if (kind === 'picks')
    return { text, label: text, command: { run: 'reset-draft' }, shortcut: 'Esc' }
  return {
    text,
    label: text,
    command: { run: 'drop-draft' },
    shortcut: kind === 'corner' ? 'Esc' : null,
  }
}

/**
 * A green step named for what it does now (TF3): "Save count (3)", "Close outline", "Fill picks".
 * `command`: absent, the tool's Enter; a session's save is `{ run: 'finish' }`. `disabledReason`:
 * the step is refused now and why ("Click at least two points.", TF9).
 */
export function greenButton(
  text: string,
  options: { command?: ToolBarCommand; disabledReason?: string; shortcut?: string | null } = {},
): PdfEndButton {
  return {
    text,
    label: text,
    command: options.command ?? GREEN_ENTER,
    ...(options.disabledReason ? { disabledReason: options.disabledReason } : {}),
    ...(options.shortcut !== undefined ? { shortcut: options.shortcut } : {}),
  }
}

/** "Finish polyline", "Finish cloud", "Finish strokes" (TF3): the tool's Enter. */
export const finishButton = (what: string, disabledReason?: string): PdfEndButton =>
  greenButton(PDF_END_BUTTON_TEXT.finish(what), disabledReason ? { disabledReason } : {})

/**
 * The red and green buttons of a drawing tool's bar (design C), to spread into its `statusRow`: `{
 * ...row, ...endButtons({ tool: 'rectangle', draft }) }`.
 *
 * - `draft` null (nothing unfinished): Cancel and Done, both leaving the tool (TF2, TF4).
 * - Otherwise the draft's own: the green step (`finishButton`, `greenButton`, or `doneButton`
 *   where the draft has no step to take, Rectangle's corner) and the red drop (`dropButton`).
 *
 * The red button is always there, so the bar does not shift as a draft starts and ends; its
 * width and the green's are held by the bar's CSS (TF10).
 */
export function endButtons({
  tool,
  draft,
}: {
  /** The tool's name in lower case, as the labels say it ("rectangle", "highlighter pen"). */
  tool: string
  draft: PdfDraftButtons | null
}): { cancel: PdfEndButton; accept: PdfEndButton } {
  if (!draft) return { cancel: cancelButton(tool), accept: doneButton(tool) }
  return { cancel: draft.red, accept: draft.green }
}

// ── Style fields of the action bar (decision 8 defaults) ────────────────────────────────────────

const NONE_COLOR = 'none'
const roundPt = (mm: number) => Math.round((mm / MM_PER_POINT) * 100) / 100

/** The bar's Fill: any color through the shared color popover, or None. */
export function fillStatusField(
  fill: PdfBarValue<string | null>,
  disabled = false,
  opacity?: PdfBarOpacity,
): PdfToolStatusField {
  return {
    kind: 'fill',
    field: 'style.fillColor',
    label: 'Fill',
    value: fill,
    ...(disabled ? { disabled } : {}),
    ...(opacity ? { opacity } : {}),
  }
}

/** The bar's Pattern over `state` (`PdfFillPatternStatusField`). */
export function fillPatternStatusField(
  state: PdfFillPatternFieldState,
  disabled = false,
  opacity?: PdfBarOpacity,
): PdfToolStatusField {
  return {
    kind: 'fill-pattern',
    field: 'style.fillPattern',
    label: 'Pattern',
    value: state,
    ...(disabled ? { disabled } : {}),
    ...(opacity ? { opacity } : {}),
  }
}

/**
 * The bar's Opacity, a whole percentage from `min` (a tool draws nothing invisible: 1). It writes
 * line and fill together (`applyStyleField`).
 */
export function opacityStatusField(
  percent: PdfBarValue<number>,
  options: { min?: number; disabled?: boolean } = {},
): PdfToolStatusField {
  return {
    kind: 'slider',
    field: 'style.opacityPct',
    label: 'Opacity',
    value: percent.value ?? 100,
    min: options.min ?? 1,
    max: 100,
    unit: '%',
    ...(percent.mixed ? { mixed: true } : {}),
    ...(options.disabled ? { disabled: true } : {}),
  }
}

/**
 * The style fields of a tool's bar: the Line row (line width and pattern with `lines`, the stroke
 * color unless `stroke` is false; no pattern with `pattern: false`, freehand strokes), the fill
 * color (`fill`), the fill pattern (`fillPattern`, the closed shapes) and the opacity; each color
 * carries its own opacity. `applyStyleField` reads their values back.
 */
export function styleStatusFields(
  style: PdfMarkupStyle,
  options: {
    fill?: boolean
    fillPattern?: boolean
    lines?: boolean
    stroke?: boolean
    pattern?: boolean
  } = {},
): PdfToolStatusField[] {
  const fields: PdfToolStatusField[] = []
  const lines = options.lines !== false
  const stroke = options.stroke !== false
  const percent = Math.round(style.opacity * 100)
  const fillPercent = Math.round(style.fillOpacity * 100)
  const fillOpacity = barOpacityPart(FILL_OPACITY_FIELD, barValue(fillPercent), 1)
  if (lines || stroke)
    fields.push({
      kind: 'line-style',
      field: 'style.line',
      widthPt: lines ? barValue(roundPt(style.lineWidthMm)) : null,
      pattern: lines && options.pattern !== false ? barValue(style.linePattern) : null,
      color: stroke ? barValue(style.strokeColor) : null,
      colorLabel: options.fill ? 'Line color' : 'Color',
      allowNone: !!options.fill,
      opacity: stroke ? barOpacityPart(LINE_OPACITY_FIELD, barValue(percent), 1) : null,
    })
  if (options.fill) fields.push(fillStatusField(barValue(style.fillColor), false, fillOpacity))
  if (options.fillPattern)
    fields.push(
      fillPatternStatusField(fillPatternFieldState([style.fillPattern])!, false, fillOpacity),
    )
  // One value only where line and fill agree, as the selection bar's.
  fields.push(
    opacityStatusField(
      options.fill && fillPercent !== percent
        ? { value: undefined, mixed: true }
        : barValue(percent),
    ),
  )
  return fields
}

/**
 * `styleStatusFields`' options for `kind`'s tool, from the kind rules the Inspector reads, so a
 * tool shows what its selected markup shows.
 */
export const toolStyleOptions = (kind: PdfMarkupKind) => ({
  fill: FILLED_MARKUP_KINDS.has(kind),
  fillPattern: FILL_PATTERN_MARKUP_KINDS.has(kind),
  lines: LINE_WIDTH_MARKUP_KINDS.has(kind),
  pattern: LINE_PATTERN_MARKUP_KINDS.has(kind),
})

const HEX = /^#[0-9a-f]{6}$/

/**
 * `ends` with the bar field `field` set to `value` (`lineEndStatusFields` names), or null when the
 * input is not a line end field or not a valid value.
 */
export function applyLineEndField(
  ends: PdfLineEnds,
  field: string | null,
  value: TypedInput['value'],
): PdfLineEnds | null {
  const end = asPdfLineEnd(value)
  if (!end) return null
  if (field === LINE_START_FIELD) return [end, ends[1]]
  return field === LINE_END_FIELD ? [ends[0], end] : null
}

/**
 * A size field's value as a size (ES7): `END_SIZE_AUTO` (or null) is Auto, a number in
 * `PDF_END_SIZE_LIMITS_MM` a set size; undefined for anything else.
 */
export function endSizeOfBarValue(value: TypedInput['value']): PdfEndSize | undefined {
  if (value === END_SIZE_AUTO || value === null) return null
  const size = typeof value === 'string' ? Number(value) : value
  return isPdfEndSizeMm(size) ? size : undefined
}

/**
 * `sizes` with the bar field `field` set to `value` (`lineEndStatusFields` size names), or null
 * when the input is not a size field or not a valid value.
 */
export function applyLineEndSizeField(
  sizes: PdfLineEndSizes,
  field: string | null,
  value: TypedInput['value'],
): PdfLineEndSizes | null {
  const size = endSizeOfBarValue(value)
  if (size === undefined) return null
  if (field === LINE_START_SIZE_FIELD) return [size, sizes[1]]
  return field === LINE_END_SIZE_FIELD ? [sizes[0], size] : null
}

/**
 * `style` with the bar field `field` set to `value` (`styleStatusFields` names), or null when the
 * input is not a style field or not a valid value.
 */
export function applyStyleField(
  style: PdfMarkupStyle,
  field: string | null,
  value: TypedInput['value'],
): PdfMarkupStyle | null {
  if (!field?.startsWith('style.') || value === null) return null
  if (field.startsWith('style.fillPattern.')) {
    const patch = fillPatternBarPatch(field, value)
    if (!patch) return null
    const next = applyFillPatternPatch(style.fillPattern, patch)
    const { fillPattern: _old, ...rest } = style
    return next ? { ...rest, fillPattern: next } : rest
  }
  const text = String(value).toLowerCase()
  switch (field) {
    case 'style.strokeColor':
    case 'style.fillColor': {
      const key = field === 'style.strokeColor' ? 'strokeColor' : 'fillColor'
      if (text === NONE_COLOR) return { ...style, [key]: null }
      return HEX.test(text) ? { ...style, [key]: text } : null
    }
    case 'style.lineWidthPt': {
      const pt = Number(value)
      return Number.isFinite(pt) && pt >= 0 ? { ...style, lineWidthMm: pt * MM_PER_POINT } : null
    }
    case 'style.linePattern':
      return (PDF_LINE_PATTERNS as readonly string[]).includes(text)
        ? { ...style, linePattern: text as PdfLinePattern }
        : null
    case 'style.opacityPct':
    case LINE_OPACITY_FIELD:
    case FILL_OPACITY_FIELD: {
      const pct = Number(value)
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return null
      const opacity = pct / 100
      if (field === LINE_OPACITY_FIELD) return { ...style, opacity }
      if (field === FILL_OPACITY_FIELD) return { ...style, fillOpacity: opacity }
      return { ...style, ...oneOpacity(opacity) }
    }
    default:
      return null
  }
}
