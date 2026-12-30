/**
 * The PDF workspace remembered locally (PDF-1 brief, P1-h): the open documents as tabs, the pane
 * layout, the active tab and each tab's page, camera, view rotation, page mode and layer visibility, so a
 * reload restores tabs, pages and zoom. One entry per browser tab (session storage), so a reload
 * brings back that tab's own view whatever another tab did, and one per browser (local storage),
 * the latest write of any tab, where a new tab starts. Not per document. Anything that does not
 * validate is dropped piece by piece; a broken entry restores as no PDF open.
 */
import { PDF_VIEW } from '../../config/pdf-policy'
import { readJson, readStored, writeJson } from '../../shell/preference-values'
import { defaultRatios, normalizedPreset } from '../../shell/workspace/selectors'
import { recoverWorkspaceWindows } from '../../shell/workspace/windows'
import {
  WORKSPACE_STRIP_DEFAULT_RATIO,
  WORKSPACE_PRESETS,
  type WorkspacePreset,
  type WorkspaceStrip,
  type WorkspaceTile,
} from '../../shell/workspace/contracts'
import {
  isFollowerPresentation,
  pagesDocumentId,
  PDF_WORKSPACE_ID,
  PDF_PAGE_MODES,
  PDF_PRESENTATION_TARGET_KINDS,
  type PdfCamera,
  type PdfPageMode,
  type PdfPresentation,
  type PdfPresentationTarget,
  type PdfViewRotation,
  type PdfWorkspaceState,
} from './contracts'
import {
  decodeProjectTakeoff,
  TAKEOFF_TILE_KIND,
  type TakeoffTileTarget,
} from '../../takeoff/contract/tile'
import type { PdfPageAnchor, PdfPageAnchors } from './page-anchor'
import { defaultPdfCamera, pdfWorkspaceReducer, type PdfWorkspace, rotateView } from './state'

export const PDF_WORKSPACE_PREFERENCE_KEY = 'auxx-pdf-workspace'
/**
 * 1: the first saved shape. 2: each tab's page mode and cover page (decision 21). 3: a tab may show
 * a document's Markups List (`markups-list` target); a version 2 entry upgrades unchanged. 4: the
 * Markups List follows the pages tab (`followedPresentationId`) and has no document, and the bottom
 * strip (`strip`; Markups List as a tile, L7). The Summary and the Drawing index and Cost (`ES-3`)
 * tabs came within version 4: a build that does not know a tab's kind drops that tab alone
 * (`recoverPresentation`), so no version step was needed. 5: the tile windows (`windows`, tile
 * windows plan TW9; a version 4 entry has none). A later version adds its upgrade to
 * `upgradePdfWorkspacePreference`. `pageAnchors` beside the workspace (page-anchor.ts) came within
 * version 5: an entry without them restores by its pans, and an older build ignores them.
 */
export const PDF_WORKSPACE_PREFERENCE_VERSION = 5

const PRESETS = WORKSPACE_PRESETS
const ROTATIONS: readonly PdfViewRotation[] = [0, 90, 180, 270]

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0

export function recoverPdfCamera(value: unknown): PdfCamera {
  if (
    !object(value) ||
    !finite(value.zoom) ||
    value.zoom < PDF_VIEW.minZoom ||
    value.zoom > PDF_VIEW.maxZoom ||
    !object(value.pan) ||
    !finite(value.pan.x) ||
    !finite(value.pan.y)
  )
    return defaultPdfCamera()
  return { zoom: value.zoom, pan: { x: value.pan.x, y: value.pan.y } }
}

/**
 * A Takeoff in 3D tile's camera (T13); undefined when absent or not valid: its starting view. The
 * field's first name, `orbit`, held cameras started below the sheet, and is no longer read.
 */
function recoverTakeoff3dCamera(value: unknown): PdfPresentation['takeoff3dCamera'] {
  if (!object(value)) return undefined
  const { turn, tilt, roll, zoom } = value
  if (!finite(turn) || !finite(tilt) || !finite(roll) || !finite(zoom) || zoom <= 0)
    return undefined
  return { turn, tilt, roll, zoom }
}

/**
 * A list of what the tile's Conditions panel switched off (TP8), each once; undefined when absent,
 * not a list or empty. `''` is kept: the no-condition and no-value rows. Whether an id still exists
 * is the panel's to read, against the sheet shown: this file has no document.
 */
function recoverHiddenKeys(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const keys = [...new Set(value.filter((key): key is string => typeof key === 'string'))]
  return keys.length ? keys : undefined
}

/** The Color by values switched off per field (TP8); undefined when nothing valid is left. */
function recoverHiddenColorValues(value: unknown): PdfPresentation['takeoff3dHiddenColorValues'] {
  if (!object(value)) return undefined
  const entries = Object.entries(value).flatMap(([fieldId, keys]): [string, string[]][] => {
    const recovered = fieldId ? recoverHiddenKeys(keys) : undefined
    return recovered ? [[fieldId, recovered]] : []
  })
  return entries.length ? Object.fromEntries(entries) : undefined
}

/**
 * What a stored tab's rotation is once Stitch is gone: Stitch is not restored, so what it added for
 * turned sheets (`PdfStitchState.turn`, saved with the tab) comes off here, or nothing would ever
 * take it back. A rotation the user set stays.
 */
function withoutStitchTurn(value: Record<string, unknown>): {
  rotation: PdfViewRotation
  turned: boolean
} {
  const rotation = ROTATIONS.includes(value.rotation as PdfViewRotation)
    ? (value.rotation as PdfViewRotation)
    : 0
  const turn = object(value.stitch) ? (value.stitch.turn as PdfViewRotation) : 0
  if (!turn || !ROTATIONS.includes(turn)) return { rotation, turned: false }
  return { rotation: rotateView(rotation, -turn / 90), turned: true }
}

/** The workbook tile's target, its tab read as the route reads it; null when it does not read. */
function recoverTakeoffTile(target: Record<string, unknown>): TakeoffTileTarget | null {
  if (!text(target.projectId)) return null
  const tab = object(target.tab) ? target.tab : {}
  const encoded =
    tab.kind === 'element'
      ? `element.${encodeURIComponent(String(tab.elementId ?? ''))}`
      : tab.kind === 'table'
        ? `table.${encodeURIComponent(String(tab.tableId ?? ''))}`
        : tab.kind
  const state = decodeProjectTakeoff(encoded)
  return state && { kind: TAKEOFF_TILE_KIND, projectId: target.projectId, tab: state.tab }
}

function recoverPresentation(id: string, value: unknown): PdfPresentation | null {
  if (!object(value) || !object(value.target)) return null
  const { target } = value
  if (!PDF_PRESENTATION_TARGET_KINDS.includes(target.kind as PdfPresentationTarget['kind']))
    return null
  if ((target.kind === 'document' || target.kind === 'board') && !text(target.documentId))
    return null
  const takeoff = target.kind === TAKEOFF_TILE_KIND ? recoverTakeoffTile(target) : null
  if (target.kind === TAKEOFF_TILE_KIND && !takeoff) return null
  const layerVisibility: Record<string, boolean> = {}
  if (object(value.layerVisibility))
    for (const [group, visible] of Object.entries(value.layerVisibility))
      if (typeof visible === 'boolean') layerVisibility[group] = visible
  const { rotation, turned } = withoutStitchTurn(value)
  const takeoff3dCamera = recoverTakeoff3dCamera(value.takeoff3dCamera)
  const takeoff3dSolidOpacity =
    finite(value.takeoff3dSolidOpacity) &&
    value.takeoff3dSolidOpacity >= 0 &&
    value.takeoff3dSolidOpacity <= 1
      ? value.takeoff3dSolidOpacity
      : undefined
  const takeoff3dHiddenConditions = recoverHiddenKeys(value.takeoff3dHiddenConditions)
  const takeoff3dHiddenColorValues = recoverHiddenColorValues(value.takeoff3dHiddenColorValues)
  return {
    id,
    target: takeoff
      ? takeoff
      : target.kind === 'document'
        ? { kind: 'document', documentId: target.documentId as string }
        : target.kind === 'board'
          ? { kind: 'board', documentId: target.documentId as string }
          : target.kind === 'takeoff-summary'
            ? { kind: 'takeoff-summary' }
            : target.kind === 'drawing-index'
              ? { kind: 'drawing-index' }
              : target.kind === 'estimate-cost'
                ? { kind: 'estimate-cost' }
                : target.kind === 'agent-activity'
                  ? { kind: 'agent-activity' }
                  : target.kind === 'takeoff-guide'
                    ? { kind: 'takeoff-guide' }
                    : target.kind === 'takeoff-3d'
                      ? { kind: 'takeoff-3d' }
                      : target.kind === 'issue-impact'
                        ? { kind: 'issue-impact' }
                        : target.kind === 'project-changes'
                          ? { kind: 'project-changes' }
                          : { kind: 'markups-list' },
    // A `pan` belongs to the rotation it was made in.
    camera: turned ? defaultPdfCamera() : recoverPdfCamera(value.camera),
    pageId: text(value.pageId) ? value.pageId : null,
    rotation,
    pageMode: PDF_PAGE_MODES.includes(value.pageMode as PdfPageMode)
      ? (value.pageMode as PdfPageMode)
      : 'continuous',
    coverPage: value.coverPage === true,
    layerVisibility,
    ...(takeoff3dCamera && { takeoff3dCamera }),
    ...(takeoff3dSolidOpacity !== undefined && { takeoff3dSolidOpacity }),
    ...(takeoff3dHiddenConditions && { takeoff3dHiddenConditions }),
    ...(takeoff3dHiddenColorValues && { takeoff3dHiddenColorValues }),
  }
}

/**
 * Upgrades a stored entry to the current version; versions this build does not know (newer ones
 * included) return null and restore as no PDF open.
 */
export function upgradePdfWorkspacePreference(value: unknown): unknown {
  if (!object(value)) return null
  if (value.version === 1)
    return upgradeFromVersion4(upgradeFromVersion3(upgradeFromVersion2(upgradeFromVersion1(value))))
  if (value.version === 2)
    return upgradeFromVersion4(upgradeFromVersion3(upgradeFromVersion2(value)))
  if (value.version === 3) return upgradeFromVersion4(upgradeFromVersion3(value))
  if (value.version === 4) return upgradeFromVersion4(value)
  if (value.version === PDF_WORKSPACE_PREFERENCE_VERSION) return value
  return null
}

/** 4 → 5: no tile windows (tile windows plan, TW9). */
function upgradeFromVersion4(value: Record<string, unknown>): Record<string, unknown> {
  const workspace = value.workspace
  return {
    ...value,
    version: 5,
    workspace: object(workspace) ? { ...workspace, windows: [] } : workspace,
  }
}

/**
 * 3 → 4: the Markups List tabs lose their document and the first in tile order stays where it is;
 * the others close (L7). No strip: a list tab stays in the tile it was in. The followed tab is
 * left to `restorePdfWorkspace`.
 */
function upgradeFromVersion3(value: Record<string, unknown>): Record<string, unknown> {
  const workspace = value.workspace
  if (!object(workspace) || !object(workspace.presentations) || !Array.isArray(workspace.tiles))
    return { ...value, version: 4 }
  const lists = new Set(
    Object.entries(workspace.presentations)
      .filter(
        ([, entry]) =>
          object(entry) && object(entry.target) && entry.target.kind === 'markups-list',
      )
      .map(([id]) => id),
  )
  const kept = workspace.tiles
    .flatMap((tile) =>
      object(tile) && Array.isArray(tile.presentationIds) ? tile.presentationIds : [],
    )
    .find((id) => lists.has(id as string)) as string | undefined
  const presentations: Record<string, unknown> = {}
  for (const [id, entry] of Object.entries(workspace.presentations)) {
    if (!lists.has(id)) presentations[id] = entry
    else if (id === kept)
      presentations[id] = { ...(entry as object), target: { kind: 'markups-list' } }
  }
  return { ...value, version: 4, workspace: { ...workspace, presentations } }
}

/** 2 → 3: unchanged; every version 2 tab shows a document's pages, which version 3 keeps. */
function upgradeFromVersion2(value: Record<string, unknown>): Record<string, unknown> {
  return { ...value, version: 3 }
}

/**
 * 1 → 2: every tab shows its pages as before, Continuous without a cover page. Anything else is
 * left to the field-by-field repair of `restorePdfWorkspace`.
 */
function upgradeFromVersion1(value: Record<string, unknown>): Record<string, unknown> {
  const workspace = value.workspace
  if (!object(workspace) || !object(workspace.presentations)) return { ...value, version: 2 }
  const presentations: Record<string, unknown> = {}
  for (const [id, presentation] of Object.entries(workspace.presentations))
    presentations[id] = object(presentation)
      ? { ...presentation, pageMode: 'continuous', coverPage: false }
      : presentation
  return { ...value, version: 2, workspace: { ...workspace, presentations } }
}

/** The workspace a stored entry describes, repaired where it can be; null when nothing is left. */
export function restorePdfWorkspace(saved: unknown): PdfWorkspace {
  const entry = upgradePdfWorkspacePreference(saved)
  if (!object(entry) || !object(entry.workspace)) return null
  const raw = entry.workspace
  const presentations: Record<string, PdfPresentation> = {}
  if (object(raw.presentations))
    for (const [id, value] of Object.entries(raw.presentations)) {
      const presentation = recoverPresentation(id, value)
      if (presentation) presentations[id] = presentation
    }
  const placed = new Set<string>()
  const parsed: WorkspaceTile[] = []
  if (Array.isArray(raw.tiles))
    for (const value of raw.tiles) {
      if (!object(value) || !text(value.id) || !Array.isArray(value.presentationIds)) continue
      const ids = value.presentationIds.filter(
        (id): id is string =>
          typeof id === 'string' &&
          !!presentations[id] &&
          !placed.has(id) &&
          // One Markups List and one Summary at most.
          !(
            isFollowerPresentation(presentations[id]) &&
            [...placed].some(
              (other) => presentations[other].target.kind === presentations[id].target.kind,
            )
          ),
      )
      if (!ids.length) continue
      for (const id of ids) placed.add(id)
      const displayed =
        typeof value.displayedPresentationId === 'string' &&
        ids.includes(value.displayedPresentationId)
          ? value.displayedPresentationId
          : ids[0]
      parsed.push({ id: value.id, presentationIds: ids, displayedPresentationId: displayed })
    }
  // Tabs no tile lists are dropped; tiles beyond the limit pass their tabs to the first.
  for (const id of Object.keys(presentations)) if (!placed.has(id)) delete presentations[id]
  if (!parsed.length) return null
  // Tile windows (TW9): a window that does not validate is dropped and its tiles are the main
  // window's again; what follows lays out the main window's tiles.
  const windows = recoverWorkspaceWindows(raw.windows, parsed)
  const listed = new Set(windows.flatMap((entry) => entry.tileIds))
  const windowTiles = parsed.filter((tile) => listed.has(tile.id))
  const tiles = parsed.filter((tile) => !listed.has(tile.id))
  // The bottom strip: a saved tile of the main window beside others, laid out apart from the
  // preset's.
  const stripTile =
    object(raw.strip) && text(raw.strip.tileId) && tiles.length > 1
      ? tiles.find((tile) => tile.id === (raw.strip as Record<string, unknown>).tileId)
      : undefined
  const strip: WorkspaceStrip | null =
    stripTile && object(raw.strip)
      ? {
          tileId: stripTile.id,
          ratio:
            finite(raw.strip.ratio) && raw.strip.ratio > 0 && raw.strip.ratio < 1
              ? raw.strip.ratio
              : WORKSPACE_STRIP_DEFAULT_RATIO,
        }
      : null
  if (stripTile) tiles.splice(tiles.indexOf(stripTile), 1)
  const savedPreset = PRESETS.includes(raw.preset as WorkspacePreset)
    ? (raw.preset as WorkspacePreset)
    : 'single'
  const preset = normalizedPreset(savedPreset, tiles.length)
  if (tiles.length > 4) {
    for (const tile of tiles.slice(4)) tiles[0].presentationIds.push(...tile.presentationIds)
    tiles.length = 4
  }
  if (stripTile) tiles.push(stripTile)
  tiles.push(...windowTiles)
  const ratios =
    Array.isArray(raw.ratios) &&
    raw.ratios.length === 3 &&
    raw.ratios.every((ratio) => finite(ratio) && ratio > 0 && ratio < 1)
      ? (raw.ratios as number[])
      : defaultRatios(preset)
  const activePresentationId =
    typeof raw.activePresentationId === 'string' && presentations[raw.activePresentationId]
      ? raw.activePresentationId
      : tiles[0].displayedPresentationId
  const activeTile = tiles.find((tile) => tile.presentationIds.includes(activePresentationId))!
  activeTile.displayedPresentationId = activePresentationId
  const maximizedTileId =
    typeof raw.maximizedTileId === 'string' && tiles.some((tile) => tile.id === raw.maximizedTileId)
      ? raw.maximizedTileId
      : null
  const state: PdfWorkspaceState = {
    documentId: PDF_WORKSPACE_ID,
    preset,
    ratios,
    tiles,
    presentations,
    activePresentationId,
    maximizedTileId,
    strip,
    ...(windows.length ? { windows } : {}),
    followedPresentationId:
      typeof raw.followedPresentationId === 'string' &&
      pagesDocumentId(presentations[raw.followedPresentationId])
        ? raw.followedPresentationId
        : null,
  }
  // The reducer's rules repair the rest: the followed tab, a list with no pages to follow, the
  // windows (`settleWindows`).
  return pdfWorkspaceReducer(state, { type: 'replace', state })
}

export function readPdfWorkspacePreference(storage: Pick<Storage, 'getItem'>): PdfWorkspace {
  return readJson(storage, PDF_WORKSPACE_PREFERENCE_KEY, restorePdfWorkspace, () => null)
}

/** The store to start from: this browser tab's own entry if it has one, else the browser's. */
export function pdfWorkspaceStart<T extends Pick<Storage, 'getItem'>>(tab: T, browser: T): T {
  return readStored(
    tab,
    PDF_WORKSPACE_PREFERENCE_KEY,
    (raw) => raw !== null,
    () => false,
  )
    ? tab
    : browser
}

/** Each tab's saved place on its page (page-anchor.ts); what does not validate is dropped. */
export function readPdfPageAnchors(storage: Pick<Storage, 'getItem'>): PdfPageAnchors {
  return readJson<PdfPageAnchors>(
    storage,
    PDF_WORKSPACE_PREFERENCE_KEY,
    (saved) => {
      const out: Record<string, PdfPageAnchor> = {}
      const anchors = object(saved) && object(saved.pageAnchors) ? saved.pageAnchors : {}
      for (const [id, value] of Object.entries(anchors))
        if (object(value) && text(value.pageId) && finite(value.y))
          out[id] = { pageId: value.pageId, y: value.y }
      return out
    },
    () => ({}),
  )
}

/** A tab as stored: Show original colors is temporary. */
function storedPresentation({ showOriginalColors: _temporary, ...stored }: PdfPresentation) {
  return stored
}

export function writePdfWorkspacePreference(
  storage: Pick<Storage, 'setItem'>,
  state: PdfWorkspace,
  pageAnchors: PdfPageAnchors = {},
): void {
  writeJson(storage, PDF_WORKSPACE_PREFERENCE_KEY, {
    version: PDF_WORKSPACE_PREFERENCE_VERSION,
    workspace: state && {
      ...state,
      presentations: Object.fromEntries(
        Object.entries(state.presentations).map(([id, entry]) => [id, storedPresentation(entry)]),
      ),
      windows: state.windows ?? [],
    },
    ...(Object.keys(pageAnchors).length ? { pageAnchors } : {}),
  })
}
