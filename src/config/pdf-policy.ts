const MB = 1000 * 1000
const MIB = 1024 * 1024

/**
 * Adjustable constants of the PDF app (PDF-1 brief, P1-f). The tile and cache values are estimates
 * until the large-sheet performance budgets are measured (P1-z).
 */

export { PDF_ROOM_SPLIT } from './pdf-rooms-policy'

/**
 * Above this size an opened PDF shows a warning that the file may not be kept after closing
 * (plan decision 11: no size limit, about 200 MB).
 */
export const PDF_LARGE_FILE_BYTES = 200 * MB

/**
 * The app's one pool of drawing workers (`src/integrations/pdf/drawing-pool.ts`): every reader
 * draws through it by its file's key. Each worker parses in its own thread (pdf.js cannot start its
 * parsing worker inside a worker and parses in the same thread) and keeps the files it opened,
 * least recently used first, within `documents` and `documentBytes`.
 */
export const PDF_DRAWING_POOL = Object.freeze({
  /** Workers at most in a browser: half the cores, within 2 to 4. Started when needed. */
  minWorkers: 2,
  maxWorkers: 4,
  /** Workers at most in the desktop app. */
  desktopWorkers: 6,
  /** Jobs in a worker at once; the others wait in the pool's queue. */
  jobsPerWorker: 2,
  /**
   * Workers one file is open in at most: a second copy opens when the file's worker is busy and
   * another is free, so one PDF keeps two workers drawing (owner answer R4).
   */
  copiesPerFile: 2,
  /** A file of `PDF_LARGE_FILE_BYTES` or more is open in one worker only (each copy holds the file). */
  largeFileCopies: 1,
  /**
   * Copies per file while other files have drawings queued or running (a project's sheet files;
   * a file only leased, such as a reader kept after its tab closed, does not count): each copy
   * parses the page it draws again (a CAD sheet's operator list, 100 MB and more), and the other
   * files keep the other workers drawing.
   */
  sharedFileCopies: 1,
  /**
   * Workers a job may be on when they die: after this many it rejects and its reader draws it on
   * the main thread (a page that crashes every worker does not start one after another).
   */
  jobWorkerDeaths: 2,
  /**
   * Workers dying in a row (none answering in between) after which the pool is unavailable and
   * every drawing goes to the main thread.
   */
  consecutiveWorkerDeaths: 3,
  /** Files a worker keeps open at most (least recently drawn closed first). */
  documents: 24,
  /**
   * Bytes a worker's open files may take: the file plus `documentOverheadBytes` each (pdf.js held
   * about 2.5 MB per open sheet, measured October 22). The file being drawn is kept over it.
   */
  documentBytes: 384 * MIB,
  documentOverheadBytes: 2.5 * MB,
  /** A worker with no job for this long ends, ms (all but `keptIdleWorkers` while files are in use). */
  idleWorkerMs: 30_000,
  /** Idle workers kept while a reader still uses the pool (its next drawing finds its file open). */
  keptIdleWorkers: 1,
})

/**
 * How long pdf.js keeps what it parsed of a page (cause found October 22): pdf.js keeps every drawn
 * page's operator list (for a CAD sheet hundreds of thousands of paths) and decoded images until
 * the page is cleaned, and nothing cleaned it, so memory grew about 130 MB per new page scrolled
 * and never dropped. Cleaning after every drawing stopped most of that growth but parses a page
 * again for each of its tiles (70 to 140 ms and more per parse), so the most recently drawn pages
 * are kept.
 */
export const PDF_PAGE_CLEANUP = Object.freeze({
  /**
   * Pages kept parsed where pages are drawn: per drawing worker over all its open files (a
   * project's sheet files are one page each, so a count per file kept every open sheet parsed), and
   * per main-thread reader; the least recently drawn beyond this are cleaned. Three covers a
   * visible page and the ones before and after it (`PDF_VIEW.pagesAroundVisible`).
   */
  keptPages: 3,
  /**
   * A drawing worker's document with no drawing for this long, ms, frees all pdf.js holds of its
   * pages and images (loaded fonts stay); the next drawing parses its page again. Skipped while
   * no page beyond the kept ones was drawn since the last time (nothing to free that a redraw does
   * not need).
   */
  idleDocumentCleanupMs: 10_000,
})

/**
 * PDF readers the app keeps open in all (owner answer S5): readers of closed tabs and of the Set
 * panel's thumbnails stay open, most recently used first, with their page images, until this many
 * are open; open tabs' readers are never closed for it.
 */
export const PDF_KEPT_READERS = 4

export const PDF_VIEW = Object.freeze({
  /** Gap between two pages stacked top to bottom, mm of page space. */
  pageGapMm: 10,
  /**
   * The gap of a fold: where a run of hidden sheets was taken out of the scroll, or above an opened
   * run, mm of page space. Room for the fold's one-line label (about 20 CSS px) at a large sheet's
   * fit zoom (an ARCH D sheet fitted to a 1000 px pane, about 1 px per mm).
   */
  foldGapMm: 24,
  /** A fold's label names every sheet up to this many, else one fewer and "+n" (HS9). */
  foldNumbers: 3,
  /** Side of one square page tile, device pixels. */
  tileSizePx: 512,
  /**
   * Page images the one tile cache keeps for every open file together (Seam 2; once per reader
   * before), bytes of RGBA pixels and one GPU copy (`pageTextureBytes`); images no view holds go
   * first, the one released longest ago first.
   */
  tileCacheBytes: 256 * MIB,
  /**
   * Scale of the low-resolution whole-page image shown before the tiles: device pixels per PDF
   * point (0.25 draws an ARCH E sheet, 3456 × 2592 pt, at 864 × 648 px).
   */
  lowResolutionScale: 0.25,
  /**
   * A project sheet file's stored picture, longer side in device pixels (perf/sheet-parse-once):
   * drawn at intake and its page's low-resolution image (at this size, not `lowResolutionScale`),
   * its thumbnails and the navigator; about the page at fit width while the view moves.
   */
  sheetPreviewLongEdgePx: 1280,
  /**
   * The stored pictures' size limit, bytes in all: past it the files least recently used go first,
   * whole files at a time, never an open document's.
   */
  pictureStoreBytes: 200 * MIB,
  /**
   * The picture warmer (`src/pdf/view/picture-warmer.ts`): draws the pictures of pages not asked
   * for yet, as prefetch. `atOnce` drawings in all (a second concurrent first drawing slows both),
   * `busyPollMs` between looks at the pool and the tab while they are busy or hidden, and
   * `maxFailures` drawings failed in a row end it for the document.
   */
  pictureWarmer: Object.freeze({ atOnce: 1, busyPollMs: 500, maxFailures: 3 }),
  /** Pages rendered before and after the visible ones, so scrolling finds them ready. */
  pagesAroundVisible: 1,
  /** Zoom limits of a page view, as a share of the page's actual size (1 = 100 %). */
  minZoom: 0.02,
  maxZoom: 64,
})

/** Page view interaction (P1-i); values in screen px and ms are fixed at any zoom. */
export const PDF_PAGE_VIEW = Object.freeze({
  /** Free space around a page fitted with Fit page or Fit width, CSS px. */
  fitMarginPx: 24,
  /**
   * Free space above the first page (the shown page in a paged mode) when scrolled to the top, CSS
   * px: room for an action bar of two rows (70 px) and a little more, so the page's top can be
   * scrolled clear of an open bar. The view does not move when the bar opens or closes.
   */
  topScrollMarginPx: 96,
  /**
   * The view rests once its camera has not changed for this long, ms: tiles of a finer resolution
   * (a zoom in, or the screen's pixel ratio after a move drawn at ratio 1) wait for it.
   */
  tileLevelSettleMs: 150,
  /**
   * While the view moves, a page's tiles are asked only once it has been in view this long, ms
   * (perf/sheet-parse-once): a page scrolled past shows its low-resolution image (a project sheet's
   * stored picture) and is never parsed for tiles. At rest every visible page's tiles are asked.
   */
  tileDwellMs: 200,
  /** Drawings of page images at once (a region cut into tiles is one); the rest wait in order. */
  tileConcurrency: 2,
  /**
   * The largest region of one page drawn at once and cut into tiles, device pixels (at most the
   * reader's `PDF_MAX_CANVAS_PIXELS`). 32 MiB of RGBA; a larger region is split into strips. The
   * owner's whole pane is about 4.3 million px.
   */
  tileRegionMaxPixels: 8 * 1024 * 1024,
  /** CSS px one wheel line scrolls (`WheelEvent.DOM_DELTA_LINE`). */
  wheelLinePx: 16,
  /**
   * Single Page and Side by Side (decision 21): wheel scrolling past the shown page's edge, CSS px,
   * that turns to the next or previous page (one mouse wheel notch is about 100 px).
   */
  pageFlipWheelPx: 60,
  /**
   * A pause in wheel events longer than this ends a wheel gesture, ms; a gesture turns at most one
   * page, so a trackpad's momentum does not run through the document.
   */
  pageFlipGestureGapMs: 180,
  /** A page step from the keyboard shows the page reached (`Page 4 / 12`) for this long, ms. */
  pageFlashMs: 900,
  /**
   * Continuous modes: ↑ and ↓ scroll the pages by this share of the pane's height (⇧: the larger
   * share), as Acrobat and Preview; ← and → step pages.
   */
  arrowScrollShare: 0.15,
  arrowScrollLargeShare: 0.85,
  /**
   * The view must rest this long (no camera change) before work that follows the current page
   * starts (its scale text read for the suggestions), ms; a scroll passes pages without it.
   */
  viewRestMs: 300,
  /**
   * Ctrl/⌘-wheel zoom eases to its target with this time constant, ms: a wheel notch (about 20 %)
   * shown in one frame reads as ghost copies of the page on a high-contrast page edge.
   */
  wheelZoomEaseMs: 45,
})

/**
 * Locate: a text hit stepped to or clicked is flown to, then a ring homes in on it. Values in
 * screen px and ms are fixed at any zoom.
 */
export const PDF_LOCATE = Object.freeze({
  /** The fly from the view to the hit, ms. */
  flyMs: 420,
  /**
   * A hit farther than this many pane diagonals is jumped to (a fly across a long set reads as a
   * blur); so is one on another row in a paged mode.
   */
  flyMaxDiagonals: 8,
  /** Most the zoom dips mid-fly on a long hop (a share of the zoom), so the eye keeps its place. */
  flyZoomDip: 0.35,
  /** The ring homing in on the hit, from `ringStartPx` around the hit to `ringPadPx` from it, ms. */
  ringMs: 520,
  ringStartPx: 140,
  ringPadPx: 3,
})

/**
 * The drawing index's background run waits before each page while a PDF view moved within this
 * long, ms (PDF rendering performance plan): its main-thread work stays out of a scroll.
 */
export const PDF_INDEX_REST_MS = 500

/**
 * The Navigator: a picture of the current page with the visible part as a rectangle, floating over
 * its page tile; CSS px.
 */
export const PDF_NAVIGATOR = Object.freeze({
  /** The overlay's long edge per size (context menu › Size). */
  sizePx: Object.freeze({ small: 160, medium: 220, large: 300 }),
  /** Free space between the overlay and the tile's edges, at a corner and when dragged. */
  tileMarginPx: 12,
  /** The overlay hides in a tile smaller than this many times its size either way (N11). */
  minTileFactor: 3,
  /** The page counts as wholly shown while no edge lies more than this outside the view (N10). */
  wholePageTolerancePx: 1,
  /**
   * The overlay's room stops this far above the pane's bottom while the place isolate bar is shown
   * (the bar sits 64 px up and is about 28 px high), so the overlay never sits under it.
   */
  isolateBarClearancePx: 96,
})

/**
 * A Navigator overlay dropped with its corner this close (CSS px, each way) to where it would sit
 * at a tile corner snaps to that corner (N9).
 */
export const NAVIGATOR_SNAP_PX = 24

/**
 * The Page rail: one tick per page, at the tile's top right or where it was moved, magnified as the
 * pointer comes close; CSS px unless named.
 */
export const PDF_PAGE_RAIL = Object.freeze({
  /** The rail's height as a share of the tile's, kept within `minHeightPx` and `maxHeightPx`. */
  heightFraction: 1 / 3,
  minHeightPx: 120,
  maxHeightPx: 360,
  /** Free space between the rail and the tile's right edge, and below a Navigator over it. */
  marginPx: 12,
  /** The rail starts this far down, under the Hide/Isolate and reveal labels at the corner. */
  topClearancePx: 32,
  /**
   * The rail keeps this far above the tile's bottom: the page view's floating toolbar
   * (`.scene-toolbar`) lies over the tile's last 45 px or so.
   */
  bottomClearancePx: 56,
  /**
   * The grip under the ticks that moves the rail (R21), shown on hover: its 14 px under a
   * `gripGapPx` gap, clear of the glass pill that reaches past the ticks' ends.
   */
  gripPx: 26,
  gripGapPx: 12,
  /** The strip that takes the pointer, on a fine pointer and on touch. */
  hitWidthPx: 24,
  coarseHitWidthPx: 32,
  /** The ticks start to magnify within this distance of the rail. */
  approachPx: 72,
  /** The least spacing of the ticks around the pointer at full magnification. */
  focusSpacingPx: 8,
  /** How many pages each side of the pointer the magnification spreads (its radius). */
  focusPages: 7,
  /** The magnification never squeezes the other ticks below this share of their rest spacing. */
  minSqueeze: 0.1,
  /** A tick's length at rest and under the pointer. */
  tickPx: Object.freeze({ rest: 6, focus: 18 }),
  /** Ticks grow within this distance of the pointer (along the rail). */
  tickGrowPx: 48,
  /** The current page's tick at rest. */
  currentTickPx: 12,
  /** Below this rest spacing the ticks read as a strip and every tenth page is longer. */
  denseSpacingPx: 3,
  /** The two pages of a spread lie this share of a page apart (1: as far as any two pages). */
  spreadSpacing: 0.6,
  /** The band of the view at least this tall. */
  minBandPx: 2,
  /** A fold's notch: a short tick across the track between two ticks. */
  foldNotchPx: Object.freeze({ length: 4, thickness: 2 }),
  /** After this long without a move or the pointer near, the rail fades to `idleOpacity`. */
  idleFadeMs: 1500,
  idleOpacity: 0.4,
  /** Time constant of the magnification easing in and out, ms. */
  easeMs: 120,
})

/** The pipette's loupe; screen px. */
export const PDF_PIPETTE = Object.freeze({
  /** Device pixels across the loupe (odd, so one pixel is the center). */
  pixels: 11,
  /** CSS px of one magnified pixel (11 × 11 ≈ 120 px, the plan's size). */
  cellPx: 11,
  /** Gap between a mouse pointer and the loupe's corner. */
  pointerGapPx: 16,
  /** Gap between a finger and the loupe's bottom edge (the loupe sits above the finger). */
  touchGapPx: 48,
  /** Height of the hex label under the magnified pixels. */
  labelPx: 20,
})

/**
 * Snapping to the PDF's own drawing (PDF-3 plan; brief decision 8): the linework reader
 * (`src/integrations/pdf/linework.ts`) and its per-document cache
 * (`src/pdf/view/linework-cache.ts`). Lengths in page mm.
 */
export const PDF_CONTENT_SNAP = Object.freeze({
  /**
   * A page with more segments than this snaps to markups only ("too dense"); counted after clipping
   * and without hatch segments.
   */
  maxSegmentsPerPage: 500_000,
  /** Segments read at most before hatching is known; past this a page is too dense whatever it holds. */
  maxSegmentsRead: 2_000_000,
  /** A Bézier curve is a circular arc when it lies this close to a circle, mm. */
  arcFitMm: 0.05,
  /** Curves are flattened into segments no farther than this from the curve, mm. */
  curveFlatnessMm: 0.05,
  /** Side of one cell of the per-page uniform grid index, mm. */
  gridCellMm: 10,
  /** Cells of one page's grid at most; a page drawn far outside its box gets larger cells. */
  maxGridCells: 1_000_000,
  /** Operators read between two yields to the main thread (the transform work runs there). */
  operatorsPerChunk: 20_000,
  /** Joined lines: straight pieces this close in direction can lie on one line, rad (0.5°). */
  joinAngleRad: (0.5 * Math.PI) / 180,
  /** Joined lines: pieces this close along the normal lie on one line; also the touching slack, mm. */
  joinOffsetMm: 0.05,
  /** Joined lines: the largest gap between two dashes that joins, paper mm. */
  joinGapMm: 6,
  /** Hatching: straight lines this close in direction are one family, radians (0.5°). */
  hatchAngleRad: (0.5 * Math.PI) / 180,
  /** Hatching: separate parallel lines in a family at least (4 under a clip that is no rectangle). */
  hatchMinLines: 6,
  /** Hatching: the largest deviation of a spacing from the family's median spacing, as a fraction. */
  hatchSpacingSpread: 0.15,
  /**
   * Hatching: a horizontal or vertical group whose lines all start and end within this of each
   * other and lie at least `tableRowMinSpacingMm` apart is table rules (a revision block, a
   * schedule), not hatch, mm.
   */
  tableRowEndSlackMm: 0.5,
  /** Hatching: the smallest spacing of table rules (text rows), paper mm. */
  tableRowMinSpacingMm: 4,
})

/** Hidden drawing items under Reveal Hidden. */
export const PDF_HIDDEN_DRAWING = Object.freeze({
  /** How near a click or a right-click takes a hidden item, CSS pixels. */
  pickPx: 6,
  /** The picked group among the tinted ones (`PDF_REVEALED.tint`). */
  pickedTint: '#e8590c',
})

/**
 * Snapping while existing markups are edited: a dragged markup snaps by its own points.
 */
export const PDF_EDIT_SNAP = Object.freeze({
  /** A markup with more own snap points than this snaps by the corners and center of its bounds (E1). */
  maxDragPoints: 12,
  /** Side of the square marking an own point of the moved markup, CSS px. */
  ownMarkerPx: 7,
  /** Width of the outline of a hollow own-point marker, CSS px. */
  ownMarkerStrokePx: 1.5,
})

/**
 * Acquired tracking points in the PDF app's tools: drawings hold snap points everywhere, so a cross
 * takes a real stop and stands clear of the others.
 */
export const PDF_SNAP_ACQUIRE = Object.freeze({
  /** The pointer stops on a snap point this long to acquire it. */
  acquireDwellMs: 500,
  /** The pointer stops on a `+` this long to release it. */
  releaseDwellMs: 150,
  /** At most this many at once; one more drops the oldest. */
  maxAcquired: 3,
  /** A pointer that travels further than this, CSS px, has not stopped: the dwell starts again. */
  stillPx: 2,
  /** A point closer than this to another `+`, CSS px, is not acquired. */
  minSpacingPx: 8,
})

/**
 * How much of a page the two-line wall reader takes on (`src/pdf/drawing/wall-pairs.ts`).
 * Whole-page counts: no window helps.
 */
export const PDF_WALL_PAIRS = Object.freeze({
  /**
   * Pairing on the calling thread, the classes included, at most this many segments: about 400 ms
   * at 30,000. The level timeline reads while drawing, so it stops here unless the page is prepared.
   */
  inlineSegments: 25_000,
  /** Prepared in a worker (`prepareWallPairs`) at most this many: only extreme pages stop here. */
  preparedSegments: 200_000,
})

/** Ink a set repeats on its sheets (`src/pdf/drawing/sheet-furniture.ts`). Values from 26-009. */
export const PDF_SHEET_FURNITURE = Object.freeze({
  /** Sheets read, spread over the set: 3 found all of it, 6 tolerate a stray sheet. */
  sampleSheets: 6,
  /** Fewer readable sheets find none: three stacked plans passed 1,837 of their own segments. */
  minSheets: 5,
  /** Of the sheets read, the share that must draw a segment. */
  share: 0.8,
  /** Segment ends compare at this, paper mm. */
  keyMm: 0.02,
  /** Cells marking the drawing out, paper mm. */
  cellMm: 20,
})

/** The matcher of Hide similar (`src/pdf/drawing/similar.ts`). Paper mm unless said otherwise. */
export const PDF_HIDE_SIMILAR = Object.freeze({
  /** How near a click or a hover takes an item, CSS pixels (as Inspect's click). */
  pickPx: 5,
  /** The tool's highlight over the page: a group's and a hover's line width, CSS pixels (as selection). */
  highlightPx: 2.5,
  hoverPx: 1.5,
  /** What a text item's box is filled with in the highlight, as an opacity. */
  highlightTextOpacity: 0.25,
  /** A stroke lies on a gridline when both its ends are this close to it. */
  onGridMm: 0.3,
  /** A stroke lies on a dimension line when both its ends are this close to it. */
  onDimensionMm: 0.25,
  /** A path goes with an object when the object holds this share of its length: a hide takes it whole. */
  pathShare: 0.5,
  /** Dashes: the longest piece inside a run; Ryan's wall faces broken by columns run 34 to 96. */
  dashMaxMm: 25,
  /** Two pieces are a dashed run only when both are this short (47.6 + 47.6 is a wall). */
  dashPairMaxMm: 12,
  /** The gaps' share of a run, at least. */
  dashGapShare: 0.05,
  /** A run this short is the strokes of a mark, not a line. */
  dashMinSpanMm: 2,
  /** Text at most this long can be a tag. */
  tagMaxChars: 24,
  /** A leader is drawn within this many ops of its text, the strokes ringing a text within this. */
  tagReachOps: 3,
  ringOps: 40,
  /** A leader reaches at least this far past its text. */
  leaderMinMm: 3,
  /** A leader is at most this long, in at most this many segments. */
  leaderMaxMm: 80,
  leaderMaxSegments: 8,
  /** What a tag drew next to it: this close to the tag, at most this large and this many segments. */
  tagNearMm: 1.5,
  tagItemMaxMm: 60,
  tagItemMaxSegments: 40,
  /** Ops without a part of the tag that end the walk along the list. */
  tagMissOps: 6,
  /** The parts of one tag, at most. */
  tagMaxItems: 64,
  /** A white mask behind text: ops looked back over, its size at most, its segments at most. */
  maskOps: 16,
  maskMaxMm: 120,
  maskMaxSegments: 8,
  /** A path of more segments has no shape of its own for the Same shape chip. */
  shapeMaxSegments: 64,
  /** Under this share of a page's lines read as structure, Structure only keeps plain lines too. */
  structureMinShare: 0.35,
})

/** Fine strokes packed together (`src/pdf/drawing/dense-ink.ts`). Values from 26-009. */
export const PDF_DENSE_INK = Object.freeze({
  /** Strokes shorter than this count, paper mm. */
  maxStrokeMm: 1.5,
  /** Cells counting them, paper mm. */
  cellMm: 4,
  /** Strokes making a cell dense. */
  minStrokes: 40,
  /** Dense cells at most this many apart are one. */
  joinCells: 2,
  /** Strokes making it dense ink: ordinary plans reach about 950, the seal 8,037. */
  minSegments: 2500,
})

/**
 * What the page's drawing offers to snapping by prominence, stroke length and zoom
 * (`src/pdf/snap/relevance.ts`). Screen sizes only (R10): page mm per CSS pixel and CSS pixels,
 * whatever the sheet's calibrated scale. Values from the `SR-0` survey
 * (`scripts/pdf-surveys/snap-relevance-survey.local.test.ts`).
 */
export const PDF_SNAP_RELEVANCE = Object.freeze({
  /**
   * A stroke (a joined line by its whole length, an arc or flattened curve by its run) shorter
   * than this on screen offers its nearest point only: no endpoint, midpoint, crossing, center or
   * construction line, CSS px.
   */
  shortStrokePx: 20,
  /** A stroke shorter than this on screen offers nothing, CSS px. */
  tinyStrokePx: 6,
  /**
   * Zoomed out: above this many page mm per CSS pixel (a 36" sheet across fewer than about 2,300
   * px, so fit-to-sheet on any screen) only High targets of classified pages are offered.
   */
  lowZoomMmPerPx: 0.4,
  /** Zoomed in: below this many page mm per CSS pixel (a 3 mm tag about 30 px) everything is. */
  highZoomMmPerPx: 0.1,
  /**
   * Among snaps of one engine priority within this distance of the nearest, the more prominent
   * wins (`SnapTargets.weightBandMm`), CSS px.
   */
  tieBreakPx: 3,
  /** Pieces of a flattened curve walked at most each way to measure its run. */
  curveRunMaxPieces: 128,
  /**
   * The `pdf.snap-classes` job of a page is cancelled after running this long (its worker ended):
   * the page snaps unclassified, as before `SR-1`, ms. With `classesTimeoutPer100kSegmentsMs` more
   * per 100,000 segments of the page, up to `classesTimeoutMaxMs` (`snapClassesTimeoutMs`): 100 Main
   * Binding 1B's elevations (240,000 to 308,000 segments) classify in 2.8 to 3.4 s in Node, a slower
   * machine needs twice that or more; ordinary pages within 1 s.
   */
  classesTimeoutMs: 5000,
  /** Added to `classesTimeoutMs` per 100,000 segments of the page, ms. */
  classesTimeoutPer100kSegmentsMs: 2500,
  /** The timeout at most, whatever the page's segments, ms. */
  classesTimeoutMaxMs: 15000,
})

/** How long one page's `pdf.snap-classes` job may run (`PDF_SNAP_RELEVANCE`), ms. */
export function snapClassesTimeoutMs(segmentCount: number): number {
  const p = PDF_SNAP_RELEVANCE
  const scaled = p.classesTimeoutMs + (p.classesTimeoutPer100kSegmentsMs * segmentCount) / 100_000
  return Math.min(p.classesTimeoutMaxMs, Math.max(p.classesTimeoutMs, scaled))
}

/** Measurement (PDF-3 plan; brief decision 8). */
export const PDF_MEASURE = Object.freeze({
  /** Calibrate refuses two points closer than this on the page, paper mm. */
  minCalibrationPaperMm: 1,
  /** A scale's ratio (real mm per paper mm) must lie within this range, inclusive. */
  ratioRange: Object.freeze([0.001, 100_000] as const),
  /** Size of a count's symbol when its type sets none, paper mm (brief decision 5). */
  defaultCountSymbolMm: 3,
})

/**
 * Zones: how near traced borders count as meeting. Zones and takeoff objects traced over one
 * drawing line rarely share it exactly; these keep a hair's overlap from refusing a zone and a
 * hair's gap from splitting off a "(No value)" part. Page mm, so they shrink with the drawing; they
 * change no saved data.
 */
export const PDF_ZONES = Object.freeze({
  /**
   * Two zones of one set overlap when a piece of the area they share is larger than this, page
   * mm², and wider than `borderSnapMm` (a sliver along a common border is no overlap).
   */
  overlapAreaMm2: 1,
  /**
   * Splitting by zones: a piece of an edge outside every zone but no farther than this from one
   * zone's border goes to that zone, and so does a piece of an area outside every zone no wider
   * than this (2 · area / perimeter) that touches it. Page mm (about a pen width either side).
   */
  borderSnapMm: 0.5,
})

/** Detect on a Linear band. */
export const PDF_LINEAR_DETECT = Object.freeze({
  /** A pair of edges at the condition's width within this many CSS px of the cursor is taken. */
  reachPx: 14,
  /** A locked line lets go when the cursor is this many CSS px off the beam. */
  releasePx: 60,
  /** A click takes a run at least this many beam widths long; a shorter one draws as usual. */
  minRunWidths: 1,
  /** The cursor within this many CSS px of a run's end takes that end (a column's face). */
  endPx: 12,
  /** The drawn width may differ from the condition's by this share… */
  widthTolerance: 0.12,
  /** …at least by this much, paper mm. */
  minToleranceMm: 0.3,
  /** Real widths taken as a beam of another width than the condition's, mm. */
  otherWidthRangeMm: Object.freeze([150, 1500] as const),
  /** A beam of another width is at least this many widths long, and crossed by a column. */
  otherMinWidths: 4,
  /** A segment turns onto a beam when its angle to it is at least this, degrees. */
  turnDeg: 10,
  /** The last point moves onto a beam at most this many beam widths, or `seatPx` CSS px. */
  seatWidths: 3,
  seatPx: 30,
  /** Tab goes on to a wall whose axis crosses within this many widths of a run's end (LD9)… */
  cornerWidths: 1.2,
  /** …and straight on past a column at most this many widths across. */
  columnWidths: 4,
})

/**
 * Detect following single drawn lines. Distances in page mm are properties of the drawing; those in
 * CSS px are properties of the hand.
 */
export const PDF_DETECT_FOLLOW = Object.freeze({
  /** Line ends within this of a point meet there, page mm. */
  junctionMm: 0.2,
  /** Directions within this count as one, and as straight on, degrees. */
  straightDeg: 3,
  /** The largest gap a line carries straight over in the same style, page mm (DF7). */
  gapMm: 3,
  /** Two strokes are one weight within this share of the heavier… */
  widthShare: 0.1,
  /** …or this, page mm. */
  minWidthMm: 0.02,
  /** A joined line whose pieces cover less than this share of it is dashed. */
  dashCover: 0.98,
  /** The cursor takes a line this many CSS px off it. */
  grabPx: 10,
  /** A placed point lies on a drawn line this many CSS px off it (DF3). */
  onLinePx: 3,
  /** From a start off the lines, the cursor goes this many CSS px along a line first (DF3). */
  startPx: 16,
  /** A way off the current line has to be closer by this share of `grabPx` (DF17)… */
  switchShare: 0.5,
  /** …times this for a way in another style. */
  otherStyleFactor: 1.5,
  /** One step of the sweep looks this many `grabPx` along the lines, junctions included. */
  reachGrabs: 4,
  /** Lines one step of the sweep looks at, at most. */
  maxReachLines: 64,
  /** A long jump of the cursor is swept in at most this many steps. */
  maxSteps: 24,
  /** The route's strong highlight: its color, and its width on the page, mm. */
  routeColor: '#ff6a00',
  routeWidthMm: 0.9,
  /** The look-ahead's faint highlight (DF2): the route's color and width at this opacity. */
  aheadOpacity: 0.35,
  /**
   * Edges the look-ahead's walk goes along on one move, at most; a longer walk goes on at the next
   * move. Keeps a move under a frame on a long run.
   */
  aheadEdgesPerMove: 400,
  /** Walks kept per page, by line and direction, before the cache starts again. */
  aheadCacheSize: 512,
  /**
   * An Area's or Perimeter's route that ends within this many CSS px of the run's first point
   * closes the outline there, as a click on that point would (`SKETCH_HIT_PX`). The look-ahead
   * closes it where it passes within `onLinePx` of that point.
   */
  closePx: 8,
  /**
   * The route the cursor sweeps shows strong and a click commits it (the first build, DF1 to
   * DF18). Off since the revision of November 2 (DF19): only the helper line shows, for Tab and
   * ⌘/Ctrl-click; the route is still followed out of sight to know the way. A tool's
   * `ChainMeasureOptions.sweep` overrides it.
   */
  sweep: false,
  /**
   * A press while a swept route shows is a click when it travels at most this many CSS px before
   * the release (DF26): a hand's click often travels past the drag threshold (3 px).
   */
  pressSlopPx: 10,
  /** Edges the walk past a helper's stop goes along on one Tab, at most (DF20). */
  helperMaxEdges: 4000,
  /** Helpers one ⌘/Ctrl-click takes, at most (DF22). */
  loopMaxSteps: 100,
  /**
   * The ghost cursor after a Tab (DF30): within this many CSS px of where the real pointer was at
   * the Tab, the way shown last stays; past it the movement's direction chooses the way.
   */
  ghostDeadPx: 4,
  /** The real pointer this many CSS px from where it was at the Tab drops the ghost (DF30). */
  ghostReleasePx: 120,
  /** Half the ghost's crosshair, CSS px (DF30). */
  ghostArmPx: 9,
  /** The preview's dashed line: the helper's color at this share of its width, this opacity. */
  previewWidthShare: 0.5,
  previewOpacity: 0.6,
  /** The preview's corner dots (radius), the ring where it closes (radius), half its stop bar, CSS px. */
  previewDotPx: 2.5,
  previewRingPx: 7,
  previewBarPx: 7,
  /**
   * A painted path that is filled or closes on itself, its box at most this on its longer side, is
   * a small closed shape: a column (Between shapes), page mm.
   */
  shapeMaxMm: 15,
  /** Two parallel lines in one look at most this apart are one shape: a wall (DO5, DO11), page mm. */
  pairMaxMm: 8,
  /** Outline reads a side of a line this far off it and past the point it asks at (DO5), page mm. */
  sideProbeMm: 0.4,
  /** …and finds hatch on that side in a strip this long beside the line, page mm. */
  hatchProbeMm: 3,
  /** Edges whose junctions (DO6) are kept per page before the table starts again. */
  junctionCacheSize: 4096,
})

/**
 * Sized counts: the sizes a new Round or Rectangular condition starts with, and how footprints
 * draw. Presentation values change no saved data.
 */
export const PDF_SIZED_COUNT = Object.freeze({
  /** A Round condition's first diameter, real mm (18″). */
  defaultDiameterMm: 457.2,
  /** A Rectangular condition's first width and length, real mm (12″ × 24″). */
  defaultWidthMm: 304.8,
  defaultLengthMm: 609.6,
  /**
   * A footprint whose smaller extent is under this on screen, CSS px, draws as the count's symbol
   * so it stays visible zoomed out. The zoom is taken in steps of 2 (`footprintMinPaperMm`), so
   * the page's markups are drawn again only when a step is crossed.
   */
  minDrawPx: 6,
  /** A footprint's fill opacity, as a share of the style's, when its condition has no fill color. */
  outlineFillShare: 0.25,
  /**
   * Align to linework: the nearest straight line within this many CSS px of the cursor gives a
   * Rectangular point its angle, or within the footprint's half diagonal on the paper times
   * `alignReachShare` when that is larger (a column's center lies inside its outline).
   */
  alignReachPx: 12,
  alignReachShare: 1.25,
  /** With Align on, a turn grip snaps to the line's angle (each quarter) within this, degrees. */
  alignGripSnapDeg: 10,
  /**
   * Detect from drawing: an outline matches a condition when each side or the diameter is within
   * this of the condition's, real mm (about 1/4 inch).
   */
  matchToleranceMm: 6,
  /** Outlines larger than this (a side or the diameter), real mm, are not detected. */
  maxSizeMm: 3000,
  /** A detected quadrilateral's corners are square within this, degrees. */
  cornerToleranceDeg: 1,
  /** Segment ends closer than this on screen, CSS px, are joined into one path corner. */
  joinTolerancePx: 3,
  /**
   * Snapping to filled shapes: with Detect on, a point within this many CSS px of a solid filled
   * circle or rectangle of the condition's size (a column's poché) snaps to its center and angle,
   * as a click inside it does.
   */
  fillReachPx: 12,
})

/**
 * The reduced-print warning of the scale list (PDF-3 plan): a page whose shape is a larger standard
 * sheet's (File › New PDF's sizes) at a reduced size looks printed reduced, and a scale chosen from
 * the list warns.
 */
export const PDF_REDUCED_PRINT = Object.freeze({
  /**
   * The page's sides may differ from the reduced sheet's by this share of the sheet's (fit to page
   * leaves a margin on one side: ARCH D on Tabloid is 46 % across and 47 % along).
   */
  sideTolerance: 0.04,
  /**
   * Reductions above this share of the sheet's size are not reported: a near full-size match is
   * another standard sheet (ARCH E1 is A0 at 90 %), not a reduced print.
   */
  maxFactor: 0.85,
  /** Reductions below this share are not reported (no drawing is printed that small). */
  minFactor: 0.2,
  /**
   * Office sheets (`PAGE_SIZES` ids) never warn: a page of one of these sizes, within
   * `sideTolerance`, is taken as drawn at its own size. Letter is exactly ANSI C at 50 % and A4
   * exactly A2 at 50 %, so without this every scale chosen on them warned. ARCH C (24 × 18 in) is
   * exactly ARCH E at 50 % and a common sheet itself.
   */
  officeSheetIds: Object.freeze(['letter', 'legal', 'iso-a4', 'arch-c']),
})

/**
 * View › Crosshairs: one fixed color, which none of the sheet's other marks use for a line; about
 * 4.4:1 on a white sheet and 4.8:1 on black.
 */
export const PDF_CROSSHAIRS_COLOR = '#e0218a'

/** The Scale list of Calibrate's bar and dialog (S1 to S3). */
export const PDF_SCALE_LIST = Object.freeze({
  /** Recent rows at most: the scales this PDF uses, newest first. */
  recentCount: 5,
})

/**
 * Link markups (PDF-5 plan; brief decision 4): no fill and no saved stroke; a thin outline on hover
 * and selection in the selection blue of plan decision 19 (the pane's `PAGE_INTERACTION_COLORS`,
 * theme-dependent, so not repeated here).
 */
export const PDF_LINKS = Object.freeze({
  /** Width of a link's hover and selection outline, CSS px at any zoom. */
  outlineWidthPx: 1.5,
  /** The Link tool's rubber band while drawing a hotspot (the light theme's selection blue). */
  previewColor: '#4c8de8',
  /** Followed links kept on the Back stack (L2); the oldest drop off first. */
  backStackLimit: 50,
  /**
   * Desktop Locate file…: how long the app waits for the picked file's document to open (it opens
   * as Open file opens a file) before giving up without changing the link, ms.
   */
  locateWaitMs: 60_000,
  /**
   * The look of a new link before anyone sets one: Highlight, this fill at
   * `defaultHighlightOpacity`, no stroke, hover outline.
   */
  defaultHighlightColor: '#1f5fd1',
  defaultHighlightOpacity: 0.15,
  /**
   * Switching a link to Outline or Underline while it has no line (LK11): this color and width
   * (pt) and full opacity, so the choice shows at once.
   */
  defaultLineColor: '#1f5fd1',
  defaultLineWidthPt: 1,
  /** View › Show links (LK12): every link's outline in the selection blue at this opacity. */
  showLinksOpacity: 0.5,
  /**
   * Hover Invert (LK10): the hotspot filled with the pane's hover color at this opacity (a true
   * inversion of what lies under it is left to other viewers' `/H /I`).
   */
  invertHoverOpacity: 0.45,
  /**
   * Following a region link (region links only): the region is shown in the selection color at this
   * opacity for this long, ms.
   */
  arrivalFlashMs: 1200,
  arrivalFlashOpacity: 0.2,
  /** The hover preview: how long a link is hovered before it opens, ms. */
  previewDelayMs: 400,
  /** The hover preview's width, CSS px (its picture is drawn at this width times the pixel ratio). */
  previewWidthPx: 320,
  /** How long the preview stays after the pointer leaves the link and the preview, ms. */
  previewCloseDelayMs: 250,
  /** Gap between the link and its preview, CSS px. */
  previewGapPx: 8,
  /** Zoom inside a preview by the wheel: the most, as a share of the fitted picture. */
  previewMaxZoom: 8,
  /** Pictures kept in the preview cache (per link and target revision); the oldest go first. */
  previewCacheSize: 24,
  /** A pinned preview's smallest size, CSS px. */
  previewPinnedMinPx: 200,
})

/**
 * The hover card of a note and of a text markup's note (N17): drawn at screen size, so these are
 * CSS px at any zoom.
 */
export const PDF_NOTE_HOVER = Object.freeze({
  /** How long a note is hovered before its card shows, ms. */
  delayMs: 300,
  /** The card's text is cut after this many lines, with "…". */
  maxLines: 12,
  /** The card's width, CSS px. */
  widthPx: 280,
  /**
   * About how many characters of the card's text fit on one of its lines (13 px UI text at
   * `widthPx` less the padding), for cutting wrapped paragraphs.
   */
  charsPerLine: 40,
  /** Gap between the icon (or the markup) and the card, CSS px. */
  gapPx: 8,
})

/**
 * The `accept` list of a picker of images for the PDF app (`.heic` by name too: browsers give it no
 * type), and of the start page's Open PDF, which takes PDFs and images.
 */
export const PDF_IMAGE_ACCEPT =
  'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,image/heic,image/heif,image/svg+xml,image/tiff,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif,.heic,.heif,.svg,.tif,.tiff'
export const PDF_OPEN_FILE_ACCEPT = `.pdf,application/pdf,${PDF_IMAGE_ACCEPT}`

/**
 * Image markups and images as pages (owner answers Q4 and Q5). The pixel limits are estimates until
 * they are measured on a tablet.
 */
export const PDF_IMAGE = Object.freeze({
  /** Longer side of a stored image, pixels: a larger one is made smaller at import (Q5). */
  maxSidePx: 8192,
  /** Quality of a JPEG written at import (a turned photo, a converted format), 0 to 1. */
  jpegQuality: 0.9,
  /** Pixels per inch an image is placed at when its file states none: CSS pixels. */
  fallbackDpi: 96,
  /** A stated density outside this range is not believed (the fallback applies), dpi. */
  dpiRange: Object.freeze([10, 4800] as const),
  /** Pixels per inch an SVG is drawn at, of its stated size (Q4). */
  svgDpi: 300,
  /** Below this resolution at its size on the page the Inspector warns, pixels per inch. */
  lowPpi: 100,
  /** The limit Export's "Reduce images above … ppi" starts with, and its range. */
  reducePpi: 150,
  reducePpiRange: Object.freeze([36, 1200] as const),
  /** Offset between two images of one drop, to the right and down, page mm (Q10). */
  cascadeMm: 8,
  /** Pixels a placed image's texture holds at most (as PDF stamps, `PICTURES.maxPixels`). */
  maxTexturePixels: 4096 * 4096,
})

/**
 * Color modes of snapshots (owner answer Q8), applied by `src/pdf/color-processing/`.
 */
export const PDF_SNAPSHOT = Object.freeze({
  /**
   * A color this close to white counts as white, 0 to 255 per channel: a pixel whiter than this is
   * transparent, and the next band of the same width fades to opaque (the soft edge).
   */
  whiteTolerance: 10,
  /**
   * A white fill covering at least this share of the snapshot's box is its background, which
   * "white transparent" drops on a vector page; smaller white fills (wipeouts, masks) stay.
   */
  backgroundFillShare: 0.5,
  /** A new snapshot is cut with a transparent white background (`colors.whiteTransparent`). */
  whiteTransparentByDefault: true,
})

/**
 * A reader the PDF session keeps open with nobody using it (a closed tab, a Set member shown
 * before; `PDF_KEPT_READERS`) keeps its page tiles this long, ms, then only its low-resolution page
 * images: going back and forth between two members of a Set finds the tiles, a member left for
 * longer redraws them over its page images.
 */
export const PDF_PARKED_TILES_MS = 2 * 60 * 1000

/**
 * Fill area: the face map labels every face of the view holding the cursor (the page without its
 * title block when it has no views) in a raster of `RegionRaster`, with chords over gaps up to the
 * session's gap size. Paper mm unless said otherwise.
 */
export const PDF_FILL_AREA = Object.freeze({
  /**
   * The face map's smallest cell. A larger window gets larger cells (`RASTER_MAX_SIDE` along its
   * longer side): about 0.35 mm on a whole A1 sheet (FA-0 measurement).
   */
  cellMm: 0.25,
  /** "Close gaps up to" starts at this, real mm (a door with its frame). */
  defaultGapRealMm: 1200,
  /**
   * A gap closed is never wider than this on paper, mm: the real gap grows with the scale (1.2 m is
   * 25 mm at 1/4"), wide enough to bridge the dashes of gridlines and dimension lines and cut every
   * room they cross.
   */
  maxGapPaperMm: 12,
  /** Without a scale, a gap size in real mm is read at this ratio (1:100) on paper. */
  unscaledRatio: 100,
  /** A hover or click on a line takes the face within this many cells of it. */
  pickSlackCells: 2,
  /** An open face shows at most this many leak points. */
  leakPoints: 4,
  /** Face maps the client keeps, most recently used first (pages, views, gaps, boundaries). */
  cachedMaps: 6,
  /**
   * An open face over more than this share of the window's cells is the drawing's outside (a wall
   * line missing), refused however often it is clicked.
   */
  maxOpenShare: 0.25,
  /**
   * Merge: lines up to this many cells thick between selected rooms are filled, so rooms that
   * touch across one wall line make one outline (`bridgeMaskGaps`; about 1 mm on paper).
   */
  mergeBridgeCells: 3,
})

/**
 * The Paint bucket: a markup tool filling closed faces of the drawing and the markups with a
 * polygon, on Fill area's face map. Paper mm.
 */
export const PDF_PAINT_BUCKET = Object.freeze({
  /** "Close gaps up to" starts at this, paper mm (PB12); 0 closes none. */
  defaultGapPaperMm: 2,
  /** The fill's color when nothing is remembered (PB9). */
  defaultColor: '#4c9be8',
  /** The fill's opacity when nothing is remembered (PB9: 40 %). */
  defaultOpacity: 0.4,
  /** Drags (Separate and Merged) skip faces smaller than this many cells (a pen loop's crossings). */
  minDragFaceCells: 16,
  /** The hover tint's opacity at most. */
  hoverOpacity: 0.3,
})

/**
 * The Combine tool's look and drag: the picks tinted, the keeper's outline stronger, the result's
 * outline over them, Subtract's cutters dashed.
 */
export const PDF_COMBINE_TOOL = Object.freeze({
  pickColor: '#2563eb',
  pickOpacity: 0.15,
  pickWidthMm: 0.3,
  keeperWidthMm: 0.8,
  resultColor: '#ea580c',
  resultWidthMm: 0.5,
  removedColor: '#dc2626',
  /** A drag tests for markups every this many screen px along its path. */
  strokeStepPx: 4,
})

/**
 * Simplify: the safe cleanup's tolerances in page mm, and the special tools' default values. Steps
 * and corners are real lengths (mm through the page's calibration; page mm when uncalibrated);
 * Fewer nodes is page mm.
 */
export const PDF_SIMPLIFY = Object.freeze({
  /** A node within this distance of the line through its neighbours goes, page mm. */
  safeDeviationMm: 0.1,
  /** A node within this distance of the next one merges into it, page mm. */
  mergeDistanceMm: 0.25,
  /** Straighten steps: steps under this, real mm (3'-0"). */
  stepsUnderMm: 914.4,
  /** Sharpen corners: edges under this, real mm. */
  sharpenUnderMm: 300,
  /**
   * Straighten steps on an uncalibrated page (no real lengths there): steps under this, page mm.
   * A real 3'-0" read as 914.4 page mm would take in the whole sheet.
   */
  stepsUnderPageMm: 5,
  /** Sharpen corners on an uncalibrated page: edges under this, page mm. */
  sharpenUnderPageMm: 2,
  /** Square corners: within this of square, radians (2°). */
  squareWithinRadians: (2 * Math.PI) / 180,
  /** Fewer nodes: within this, page mm. */
  fewerNodesWithinMm: 0.5,
})

/**
 * Pen and highlighter smoothing: the Smoothing slider (0 to 100) drives both the smoothing of the
 * strokes as drawn (`smoothInk`, PS6, PS14) and, from `stabilizerFrom` up, the pulled string while
 * drawing (`freehandStringPx`, PS7, PS10, PS20). CSS px are converted with the stroke's mm per
 * pixel as drawn, so the feel is the same at every zoom (PS19).
 */
export const PDF_FREEHAND = Object.freeze({
  /** The slider's value when nothing is remembered (PS2). */
  defaultSmoothing: Object.freeze({ pen: 50, highlighter: 25 }),
  /**
   * The averaging radius along the stroke at 100, CSS px at the zoom drawn; the slider scales it
   * from 0 (PS14, PS19).
   */
  maxRadiusPx: 20,
  /** The even spacing the stroke is resampled at before averaging, CSS px (PS14). */
  resamplePx: 1,
  /** No string below this slider value; from it the string grows to `maxStringPx` at 100 (PS4). */
  stabilizerFrom: 30,
  /** The string's length at 100 with a mouse, CSS px; halved for a stylus or finger (PS10, PS20). */
  maxStringPx: 30,
  /** The simplify after smoothing, CSS px (the signature pad's 0.25, PS5). */
  smoothSimplifyPx: 0.25,
  /** The simplify of the strokes as drawn before they are saved, CSS px (PS13). */
  drawnSimplifyPx: 0.25,
  /** Turns sharper than this over `cornerSpanPx` are kept as corners, degrees (PS6). */
  cornerKeepDeg: 100,
  /** The span on each side of a point over which its turn is measured, CSS px (PS6). */
  cornerSpanPx: 6,
})

/**
 * The rooms pass (`src/pdf/drawing/detect-rooms.ts`): which views are read, and which faces of
 * their face maps are plausible rooms. Real mm unless said otherwise.
 */
export const PDF_DETECT_ROOMS = Object.freeze({
  /** A room is at least this large, m² (RM1: a closet is a room; as `PDF_ROOM_SPLIT.minRoomM2`). */
  minRoomM2: 1.5,
  /**
   * …and at most this large, m² (a retail unit on Block 6 is 230 m²; a closed face larger than this
   * is the drawing's outside or a band round the building).
   */
  maxRoomM2: 600,
  /** A face whose widest place is narrower than this is a sliver (a strip between two lines). */
  minRoomWidthRealMm: 600,
  /** A face sharing this share of its cells with wall bodies is a wall's cavity. */
  cavityShare: 0.5,
  /**
   * Hatch inside a face: hatch strokes this long per paper mm² of the face, page mm⁻¹ (strokes 4 mm
   * apart or closer over half the face), fill it: an unnamed hatched face is no room.
   */
  hatchDensity: 0.12,
  /**
   * Poché: a face no wider than `pocheMaxRealMm` (real) stippled with at least `stippleDensity`
   * specks per paper mm² (symbol clusters at most `stippleMaxMm` across: a concrete wall's dots and
   * triangles) is a wall drawn with its material, no room.
   */
  pocheMaxRealMm: 1200,
  stippleMaxMm: 1,
  stippleDensity: 0.05,
  /** A room filling less than this share of its box… */
  minBoxShare: 0.3,
  /** …or longer than this many times its width (area over width²) is an unusual shape. */
  maxElongation: 40,
  /** A view at a smaller scale than this (real mm per paper mm) is a key plan: not read (1/32" = 384). */
  maxViewRatio: 400,
  /** A view at a larger scale than this is a detail: not read (1/2" = 1'-0" is 24, 1:20 is 20). */
  minViewRatio: 20,
  /** A side of a door or virtual door is looked for up to this many cells off its line. */
  sideCells: 4,
  /**
   * Merge (RM1; the review strip and `take_off_rooms`): rooms are joined across gaps up to this,
   * real mm (outlines traced either side of a door's jamb line; a third of the thinnest wall
   * `RM-3` reads, so rooms across a wall stay apart).
   */
  mergeCloseRealMm: 25,
  /**
   * An accepted area's label within `labelNearMm` across and `labelClearMm` up or down of the
   * room's name on the drawing moves to `labelClearMm` from it, page mm.
   */
  labelNearMm: 15,
  labelClearMm: 9,
  /**
   * The Markups List text column each accepted proposal is named in (review strip and
   * `take_off_rooms` alike), so neither writes it twice.
   */
  listColumn: 'Detected room',
  /**
   * Detect rooms waits at most this long, ms, for the drawing index's views, grids and tables of
   * the asked pages (a run over a large set may reach a page late); a page then goes without what
   * is not read yet, said in the review strip. The wait looks again every `indexPollMs`.
   */
  indexWaitMs: 90_000,
  indexPollMs: 300,
  /**
   * The dialog's Close gaps up to and Split at openings up to in imperial documents: 4'-0" and
   * 6'-0" (the metric defaults are Fill area's 1200 mm and `PDF_ROOM_SPLIT`'s 1800 mm).
   */
  imperialGapRealMm: 1219.2,
  imperialMaxDoorRealMm: 1828.8,
})

/**
 * Where a sheet's plan is (`../pdf/drawing/plan-extent.ts`) and which faces are cells of a table or
 * legend, paper mm unless said otherwise.
 */
export const PDF_PLAN_EXTENT = Object.freeze({
  /** The coarse grid the asides and the linework clusters are found on: at least this cell… */
  cellMm: 2,
  /** …and at most this many cells along the window's longer side. */
  maxCells: 1200,
  /** A heading ("PLAN LEGEND") is at most this long, characters. */
  headingMaxChars: 40,
  /** A heading's legend is what is drawn or written joined to it across gaps up to this. */
  asideJoinMm: 8,
  /** …when that is at most this share of the window (else it is the drawing itself). */
  asideMaxShare: 0.3,
  /** Lines longer than this share of the window's shorter side (borders, rules) join no legend. */
  asideMaxLineShare: 0.4,
  /** Notes: phrases within this many text heights of each other are one block… */
  notesLinkHeights: 1.5,
  /** …of at least this many phrases… */
  notesMinPhrases: 6,
  /** …of which this many are sentences of at least `notesLongChars` characters. */
  notesMinLong: 3,
  notesLongChars: 25,
  /** At least this many gridlines bound the plan… */
  minGridLines: 3,
  /** …grown by this share of their extent's longer side on every side. */
  gridGrowShare: 0.04,
  /** Without gridlines, structure linework joined across gaps up to this is one cluster… */
  structureJoinMm: 6,
  /** …and the largest grown by this share of its longer side. */
  structureGrowShare: 0.03,
  /** A view over at least this share of the drawing area (the page without its title block) is the sheet. */
  sheetViewShare: 0.6,
  /** A face is an aside's when this share of its box lies in the aside. */
  asideFaceShare: 0.6,
  /** A face whose text covers this share of it is a cell (a table's or a legend's), not a room. */
  cellTextShare: 0.5,
  /**
   * A rectangle with text, at most this many of its text's heights across, with two more like it
   * in its row or column (sizes within `cellSizeTolerance`), is a table's cell.
   */
  cellTextHeights: 2.5,
  cellSizeTolerance: 0.2,
  /** A rectangle fills at least this share of its box. */
  cellBoxShare: 0.85,
})

/**
 * Fill area's outlines (steps 3 and 4): a traced face moved onto the drawing's lines, and Measure
 * to (F6) moving edges that lie on a wall to its centerline or outside face. Paper mm unless said
 * otherwise; cells are the face map's.
 */
export const PDF_FILL_OUTLINE = Object.freeze({
  /** A traced ring is simplified to this many cells before its edges are fitted to lines. */
  simplifyCells: 0.75,
  /** A traced edge moves onto a line at most this many cells from it (step 3: "within two cells"). */
  snapCells: 2,
  /** Added to the snapping reach, paper mm (a face traced exactly half a cell inside its line). */
  snapSlackMm: 0.05,
  /** A line runs along an edge when their directions differ by at most this, degrees. */
  maxAngleDeg: 8,
  /** ...and overlaps this share of the edge's length (of a long edge, this share of four reaches will do). */
  minOverlapShare: 0.3,
  /** An edge up to this many cells long may be a step of the cells along a slanted line (any angle). */
  stepCells: 6,
  /**
   * A crossing of two neighbouring lines further than this many cells from the traced corner is no
   * corner: a step joins the two lines there instead.
   */
  cornerCells: 4,
  /**
   * A sharp tip the cells stop short of: a run of edges on no line up to this many cells long,
   * between two lines whose segments meet beyond it, becomes their crossing...
   */
  tipCells: 8,
  /** ...when the crossing lies at most this many run lengths beyond the run (a 10° tip is about 6). */
  tipReachRuns: 8,
  /** An edge lies on a line when within this many cells of it (at least `onLineMinMm`). */
  onLineCells: 0.25,
  onLineMinMm: 0.05,
  /** Measure to: the thickest wall recognized, real mm (the condition's maximum, recommended 600). */
  maxWallRealMm: 600,
  /** An edge is a wall face when the lines it lies on cover this share of its length. */
  wallFaceShare: 0.5,
  /** Points along a wall face where its far side is looked for. */
  wallSamples: 5,
  /** A wall is recognized when the far side is found from this share of the points, at one thickness. */
  wallHitShare: 0.5,
  /** Far-side distances within this share of their median are the same thickness. */
  wallThicknessSpread: 0.15,
})

/**
 * Auto-setup from the drawing index: the footer button's glow and how often its suggestions are
 * read again.
 */
export const PDF_AUTO_SETUP = Object.freeze({
  /** The suggestions are computed again at most this often while the index or the PDF changes, ms. */
  recomputeMs: 1000,
  /** New work appears: the glow's hue moves this long, then the glow stays still (AS3), ms. */
  glowAnimateMs: 6000,
  /**
   * The glow (AS2): blue to teal, so it does not read as the agent chip's pink to purple; Tailwind
   * classes of the gradient's stops and of its opacity in the light and dark themes.
   */
  glow: Object.freeze({
    from: 'from-sky-400',
    to: 'to-teal-400',
    opacity: 'opacity-60 dark:opacity-40',
  }),
  /**
   * A scale region clipped by earlier views (AS7, AS14) to less than this share of its view's box
   * is skipped ("Overlaps view 3").
   */
  minClippedShare: 0.25,
})

/**
 * Splitting a drawing volume by discipline: when a designator or a prefix is a file of its own.
 */
export const PDF_VOLUME_SPLIT = Object.freeze({
  /**
   * A designator (VS4) or a prefix outside the UDS table (VS9) with fewer sheets than this in the
   * volume is a stray: it stays with the run around it. General is always its own file (VS3).
   */
  minGroupSheets: 2,
  /**
   * VS13: the largest source file the web app splits (pdf-lib parses the whole file in memory);
   * above it the web refuses and points to the desktop app, which has no limit.
   */
  maxSourceBytes: 300 * MIB,
  /**
   * A PDF added to the project is an issue of its drawings when at least this share of its numbered
   * sheets are sheet numbers of the project's visible drawings, split or not (or its file name is a
   * split volume's with a revision suffix, "Vol 2 Rev B").
   */
  reissueShare: 0.6,
  /** The fewest matching sheet numbers an issue needs (a 1-sheet bulletin counts). */
  reissueMinSheets: 1,
  /**
   * An issue is a full re-issue when its sheets cover at least this share of one split volume's
   * sheets (all its split files) or of one other member's sheets; below it, a partial issue (a
   * bulletin, ASI, addendum, sketch set) that never becomes a source.
   */
  fullReissueShare: 0.7,
})

/**
 * Intake of received volumes into project sheets (`src/pdf/intake`). The web's size limit is
 * `PDF_VOLUME_SPLIT.maxSourceBytes` (the desktop app has none).
 */
export const PDF_INTAKE = Object.freeze({
  /**
   * A page whose longer side is at most this (mm) is document-sized (Letter, A4, Legal); a volume
   * whose pages are mostly larger is a drawing set without reading its text.
   */
  documentPageMaxMm: 380,
  /** Share of document-sized pages above which a volume may be a spec book (its text decides). */
  documentPageShare: 0.8,
  /** Pages sampled for the footer `NNNNNN - n` when classifying a document-sized volume. */
  samplePages: 24,
  /** Share of sampled pages with a section footer that makes the volume a spec book (SH5). */
  specFooterShare: 0.3,
  /** Letters and digits per page above which a document-sized page without a footer reads as text. */
  textDensePageCharacters: 1_200,
  /** Files written, hashed and read at the same time (one volume is split one file at a time). */
  concurrency: 4,
  /**
   * Bytes of sheet files whose linework passes and pictures run at the same time at intake
   * (`pdf.sheet-index`), at most `concurrency` files: a file starts when the bytes in flight and
   * its own stay within this, and one file always runs. Each worker holds its file's operator lists
   * and canvases, which grow with the file. Binding 1A's 308 files are 0.46 MB at the median, 1.66
   * MB at p90 and 4.04 MB at most, so the median files still run four at a time and the largest
   * alone. With four files in flight whatever their size, Binding 1A's index took 116.8 s and the
   * renderer peaked at 4.74 GiB.
   */
  indexBytesInFlight: 4 * 1024 * 1024,
  /**
   * Sheet files a `pdf.sheet-index` worker indexes before it ends and a fresh one takes the next
   * (`JobRegistration.jobsPerWorker`): a worker keeps its pdf.js heap from file to file and gives
   * it back only when it ends. Binding 1A (October 23): the renderer peaked at 5.94 GiB during the
   * index with workers kept, 4.60 GiB at 2 files and 4.09 GiB at 1, with the index 84 s, 77 s and
   * 97 s (a worker's start is paid per file at 1).
   */
  sheetIndexJobsPerWorker: 2,
  /**
   * The room a drop asks the storage for before anything is written: each PDF stored as its source,
   * its sheet files (`splitGrowth` more than the volume: +3.5% on 100 Main), and a margin for the
   * index entries and pictures: `margin` of the PDFs, at least `minMarginBytes`.
   */
  room: Object.freeze({ splitGrowth: 0.035, margin: 0.1, minMarginBytes: 64 * 1024 * 1024 }),
  /**
   * Sheet files the background index queue reads at the same time (`src/jobs`): `preferred`
   * unless the caller asks for another count within `min` and `max`. One at a time: each reads its
   * sheet's text and linework on the main thread (a CAD sheet's operator list, often 100 MB and
   * more), and four at a time held 1.5–2 GB of the renderer and made the project tab's frames late
   * while the queue ran behind it (Binding 1A, October 22).
   */
  queueConcurrency: { min: 1, max: 4, preferred: 1 },
})

/**
 * Merging levels: when two levels of the project look like one floor named two ways (B8 in the
 * older structural set, P8 in the later issue).
 */
export const PDF_LEVEL_MERGE = Object.freeze({
  /**
   * Two levels whose elevations differ by at most this are at one height (mm, about a foot: an
   * architectural finish floor and a structural top of slab differ by a topping or a finish, two
   * floors by a storey).
   */
  elevationToleranceMm: 300,
  /**
   * "Complementary, or nearly": the views (or sheets) of the disciplines both levels hold, at most
   * this share of the smaller level's, and each holds a discipline the other lacks.
   */
  nearlyShare: 0.2,
})

/**
 * Finding levels renumbered between two issues: how levels are lined up by height, or without
 * heights by what their plans show.
 */
export const LEVEL_SHIFTS = Object.freeze({
  /** Two levels whose elevations differ by at most this are at one height (mm, about a foot). */
  elevationToleranceMm: 300,
  /** Without elevations, the share of grids and view title words that make two levels alike. */
  minSimilarity: 0.6,
  /** Without elevations one differing row proves nothing: the rows a suggestion needs. */
  minRowsWithoutElevations: 2,
  /**
   * What a row is worth when lining up: by height, by what the plans show, by the name alone, and
   * what a level with no counterpart costs. The same name only breaks ties, so a long run above a
   * skipped number still reads as a run.
   */
  score: Object.freeze({ height: 10, alike: 5, name: 3, sameName: 0.001, gap: -2 }),
})

/**
 * Edge classes shared by slab region detection and Fill area: what of the linework is structure and
 * what is annotation or a symbol, and how gaps are closed. Paper mm unless said otherwise.
 */
export const PDF_REGION_SYMBOLS = Object.freeze({
  /**
   * S8: lines on content groups (PDF layers) whose name holds one of these (any case) are
   * annotation, never edges. The default of the per-Set setting `SYM-4` adds; pass the setting's
   * list as `RegionsInput.annotationLayers` (an empty list turns the rule off).
   */
  annotationLayerNames: Object.freeze(['ANNO', 'SYMB', 'TEXT', 'DIM', 'TAG', 'IDEN', 'NOTE']),
  /** Symbols are drawn at paper size: a floating cluster fits in a box this large at most. */
  symbolMaxPaperMm: 20,
  /** S7: a small cluster repeated this many times on a sheet (same normalized shape) is a symbol. */
  repeatedCopies: 3,
  /** Repeated shapes are hashed with their points rounded to this, paper mm. */
  shapeHashMm: 0.25,
  /** S3: a label frame is at most this much larger than its text on each side… */
  labelFrameMarginMm: 3,
  /** …or this many text heights along the text (a frame padded at the ends of a word). */
  labelFrameMarginHeights: 2,
  /**
   * Page weights: the structure weight is the lightest stroke width at least this many times the
   * page's annotation weight (its most used solid width) carrying `structureLengthShare` of the
   * solid length; on TOWER1 0.13 → 0.34, on Mission Bay 12E 0.08 → 0.21.
   */
  structureWeightFactor: 1.8,
  structureLengthShare: 0.05,
  /** Small hatch patches: strokes at most this long, at least `hatchMinCount` side by side… */
  hatchMaxLengthMm: 6,
  hatchMinCount: 5,
  /** …this far apart at most (perpendicular), parallel within `hatchParallelDeg`. */
  hatchMaxSpacingMm: 2.5,
  hatchParallelDeg: 3,
  /**
   * Hatch fields of any size: strokes of one style (width and colour) not at the structure weight,
   * parallel within `hatchFieldParallelDeg`, side by side (overlapping along) at most
   * `hatchFieldMaxSpacingMm` apart, on at least `hatchFieldMinLines` separate lines spaced evenly
   * (`hatchFieldSpacingSpread` of the median spacing, a missing line allowed), that the reader did
   * not flag (each stroke its own path, interleaved with other paths: Revit's fill patterns on 960
   * Main A2.04). Fields along the page's axes need `hatchFieldAxisMinLines` lines at most
   * `hatchFieldAxisMaxSpacingMm` apart (stair treads, shelves and rules are axis-aligned too).
   */
  hatchFieldParallelDeg: 0.3,
  hatchFieldMaxSpacingMm: 3,
  hatchFieldMinLines: 8,
  hatchFieldSpacingSpread: 0.2,
  hatchFieldAxisMinLines: 12,
  hatchFieldAxisMaxSpacingMm: 2,
  /**
   * Wall ticks: strokes `wallTickMinMm` to `wallTickMaxMm` long (paper) slanted `wallTickMinDeg` to
   * `wallTickMaxDeg` across two parallel lines at least `wallTickFaceFactor` times as long, each end
   * within `wallTickTouchMm` of one, at least `wallTickMinCount` of one direction on a face.
   */
  wallTickMinMm: 0.3,
  wallTickMaxMm: 6,
  wallTickMinDeg: 15,
  wallTickMaxDeg: 75,
  wallTickFaceFactor: 1.5,
  wallTickTouchMm: 0.15,
  wallTickMinCount: 3,
  /** Heavy dashed lines are structure (S12) when at least this long, joined… */
  structuralDashedMinMm: 25,
  /** …and no parallel heavy dashed line runs within this (a beam's two sides). */
  beamPairMaxMm: 6,
  /** A window whose edge length lies within `orthogonalDeg` of two directions by this share… */
  orthogonalShare: 0.8,
  orthogonalDeg: 2,
  /** …refuses chords more than this off both, unless a diagonal edge ends at one of its ends. */
  diagonalChordDeg: 10,
  /**
   * SYM-3, steps: a solid structural line at least `stepMinMm` long with at least
   * `stepHatchMinCount` hatch strokes on one side (four times as many as on the other), each
   * starting within `stepTouchMm` of it and reaching at most `stepHatchMm` from it (the low side)…
   */
  stepMinMm: 2,
  stepHatchMm: 3,
  stepTouchMm: 0.6,
  stepHatchMinCount: 4,
  /** …the hatch covering this share of its length at least… */
  stepHatchCover: 0.4,
  /** …and optionally a depth ("2"", "50", "2" DEPR") within this of it, at most `stepDepthMaxMm`. */
  stepDepthTextMm: 15,
  stepDepthMaxMm: 600,
  /** S5: the faces on either side of a step are probed this far from its middle. */
  stepSeedMm: 0.8,
  /** Faces flooded across steps per page at most. */
  stepMaxFaces: 24,
})

/**
 * The classes `RM-3` adds to the edge classes: swing doors, the furniture and fixture kinds of
 * symbols, and wall bodies. Real mm unless said otherwise.
 */
export const PDF_ROOM_CLASSES = Object.freeze({
  /**
   * Doors: a swing arc of this radius (real; 4'-0" doors are 1219 mm, so a little past the
   * plan's 1200 mm)…
   */
  doorMinRealMm: 600,
  doorMaxRealMm: 1250,
  /**
   * …sweeping this many degrees (a quarter, or a leaf drawn open at 30° to 45° as Block 6 draws
   * its bathroom and closet doors; the arc's free end is still where the leaf closes)…
   */
  doorMinSweepDeg: 25,
  doorMaxSweepDeg: 100,
  /** …drawn as an arc or a polyline whose corners lie this share of the radius off the circle… */
  doorArcFit: 0.03,
  /** …each corner turning at most this many degrees, its pieces at most `doorPieceMaxMm` (paper)… */
  doorPieceMaxDeg: 35,
  doorPieceMaxMm: 8,
  /**
   * …with a straight leaf from its centre to one end: this share of the radius off the centre at
   * most, within `doorLeafDeg` of the end's direction, `doorLeafMinShare` to `doorLeafMaxShare` of
   * the radius long.
   */
  doorLeafReach: 0.1,
  doorLeafDeg: 8,
  doorLeafMinShare: 0.8,
  doorLeafMaxShare: 1.12,
  /**
   * A leaf drawn as a thin rectangle of separate strokes: its other long side (parallel, within this
   * share of the radius, along most of the leaf) and the short ends between them are the leaf too.
   */
  doorLeafThickShare: 0.1,
  /** The jamb line is carried on at each end to the first edge within this share of the radius. */
  doorJambReach: 0.25,
  /** Stopped ends of edges this share of the radius from a jamb's end are closed by the door. */
  doorClosedEndShare: 0.35,
  /** Two leaves are a double door when their free ends lie this share of the radius apart. */
  doorPairShare: 0.15,
  /** Furniture: a closed floating cluster of annotation weight this large (real), on a page with doors… */
  furnitureMinRealMm: 300,
  furnitureMaxRealMm: 3000,
  /**
   * Marks: a closed floating cluster of annotation weight under this (real), holding no fill, on a
   * page with doors (light fixtures, sprinkler heads, smoke detectors drawn as small circles): a
   * symbol, not a column. Without it each fixture is an obstacle that neck splitting cuts rooms at.
   */
  markMaxRealMm: 200,
  /** …a symbol within this (real) of a wall or line is a fixture (casework), else furniture. */
  fixtureWallRealMm: 150,
  /** Wall bodies: two parallel faces this far apart (real)… */
  wallMinRealMm: 75,
  wallMaxRealMm: 600,
  /** …running together this long at least (real)… */
  wallMinRunRealMm: 600,
  /** …parallel within this many degrees. */
  wallParallelDeg: 1.5,
})

/**
 * The takeoff outputs of a floor plan beside its rooms (`src/pdf/drawing/room-outputs.ts`): wall
 * centerline runs, wall faces, door centerlines, door areas and counts, and the building's
 * footprint. Paper mm unless said otherwise.
 */
export const PDF_ROOM_OUTPUTS = Object.freeze({
  /**
   * A door's height for its area (width × height) until a door says otherwise, real mm: 2134 mm,
   * 7'-0", the usual door height in North America.
   */
  doorHeightRealMm: 2134,
  /** Door counts group widths to this step, real mm (an inch: 914 and 916 mm are both 36"). */
  doorWidthStepRealMm: 25.4,
  /**
   * A door sits in the wall body parallel to its jamb line within this many degrees whose centerline
   * is at most half its thickness plus `doorHostSlack` of the thickness from the jamb (the jamb is
   * drawn on a face) and whose end is within `doorHostReach` of the door's width of the jamb's ends.
   */
  doorHostDeg: 5,
  doorHostSlack: 0.35,
  doorHostReach: 0.5,
  /**
   * Wall bodies in line are one run across a gap up to this share of the larger thickness (faces
   * broken at a junction, a stud drawn across); doors bridge their own openings.
   */
  wallJoinShare: 1.5,
  /** Wall bodies are in line within this many degrees, and at an L or T at least this far off. */
  wallLineDeg: 3,
  /**
   * An end reaches a crossing wall's centerline when the crossing is this share of the larger
   * thickness further than the half thicknesses (drawing slack), and a T's stem meets the through
   * wall's centerline this far from its ends at least (else it is an L).
   */
  wallJunctionSlack: 0.5,
  /** At a node, two pieces carry one run on when they turn at most this many degrees (a T's through wall). */
  wallStraightDeg: 45,
  /** …and their thicknesses differ by at most this share (else each is its own run). */
  wallSameThickness: 0.2,
  /**
   * More than this many wall bodies stacked side by side, each sharing a face with the next, are a
   * stair's treads or a hatch, not walls (a wall, a cavity and a wall is three).
   */
  wallMaxStack: 3,
  /** The wall faces' and footprint's raster: at most this many cells along the longer side… */
  rasterMaxSide: 2400,
  /** …and cells no smaller than this. */
  rasterMinCellMm: 0.2,
  /** Footprint: parts of the view's built mask smaller than this are dropped (tags, symbols), m² real. */
  footprintMinM2: 20,
  /**
   * Its closed faces opened by this radius (eroded, then grown back; square, so square corners
   * stay), real mm: faces narrower than twice it are dropped, as planter and curb strips drawn
   * along the façade are closed faces like rooms.
   */
  footprintOpenRealMm: 600,
  /**
   * …then closed by this radius (grown, then shrunk back), real mm: the walls between the rooms
   * kept, and the closets and cavities the opening dropped between them, are filled again (and
   * notches in the outline narrower than twice it).
   */
  footprintCloseRealMm: 900,
  /** …and the edges and wall bands within this of it taken in (the exterior walls), real mm. */
  footprintWallRealMm: 600,
  /** Lines this many cells thick or less poking out of the footprint (mullions) are cut off. */
  footprintSpurCells: 3,
  /** The footprint's outline is traced within this many cells. */
  footprintToleranceCells: 4,
})

/**
 * The agent's room tools (`detect_rooms`, `take_off_rooms`): how much one call reads and returns.
 */
export const PDF_ROOMS_AGENT = Object.freeze({
  /** Pages one `detect_rooms` call reads (about 1–2 s each, and a headless Worker's page budget). */
  maxPagesPerCall: 4,
  /** Rooms one answer lists by default, and with outlines… */
  defaultLimit: 100,
  defaultLimitWithOutlines: 25,
  /** …and at most. */
  maxLimit: 500,
  /** Pages whose detection is kept for paging and `take_off_rooms` (the oldest first out). */
  pagesKept: 8,
  /** Outline points are given to this many decimals of a PDF point. */
  outlineDecimals: 1,
  /** The takeoff folder new conditions go in and the layer of the markups (`take_off_rooms`). */
  folder: 'Detected rooms',
  layer: 'Rooms and walls',
})

/** Visual Search's bands (P5), measured on `SSR-0`'s samples. */
const VISUAL_SEARCH_STRONG_SCORE = 0.9
const VISUAL_SEARCH_REVIEW_SCORE = 0.75

/**
 * Visual Search: the vector matcher's thresholds at the top level (set from `SSR-0`'s samples),
 * then the raster fallback's (`raster`), tags and variants (`tags`), the set-wide job (`job`), the
 * agent tools (`agent`) and the section and overlay (`ui`). Paper mm unless said otherwise.
 */
export const PDF_VISUAL_SEARCH = Object.freeze({
  /** Exact: score at least this and extra ink at most `exactExtraInk` (P5). */
  exactScore: 0.98,
  exactExtraInk: 0.02,
  /** Strong: score at least this… */
  strongScore: VISUAL_SEARCH_STRONG_SCORE,
  /**
   * …and, where the clutter (unexplained ink inside the box, lines crossing it left out) is above
   * this share of the template's length, a coverage of `exactScore`: on the samples water closets
   * cut by a wall reach 0.22, a smoke alarm template over a range's grate 0.29.
   */
  strongClutter: 0.25,
  /** Review: score at least this. */
  reviewScore: VISUAL_SEARCH_REVIEW_SCORE,
  /** Similar, not the same (P9): coverage at least this, under the bands. */
  similarCoverage: 0.6,
  /** Score = coverage − this × extra ink (P4). */
  extraInkWeight: 1,
  /** Points sampled along the template's segments every this many mm (P4). */
  sampleMm: 0.2,
  /** A sample is covered by page ink of the template's pen within this (0.15 lets a burner cover a 2 mm alarm). */
  coverToleranceMm: 0.1,
  /** An anchor's length or radius matches within this share… */
  anchorTolerance: 0.03,
  /** …or this many mm, whichever is larger. */
  anchorToleranceMm: 0.1,
  /** The anchor is the rarest on the page of the template's this many longest segments. */
  anchorCandidates: 6,
  /** Straight segments shorter than this are anchors only when nothing longer exists. */
  minAnchorMm: 0.5,
  /** Paper size within this share of the template's (P2) when Any size is off. */
  sizeTolerance: 0.1,
  /** With Any size, scales from this to its inverse are searched. */
  anySizeMin: 0.2,
  /** Same rotation (P3): within this of the template's rotation, radians (2°). */
  sameRotationRad: (2 * Math.PI) / 180,
  /** Samples tried before a pose is verified in full; under `similarCoverage` × 0.8 of them it is dropped. */
  quickSamples: 12,
  /** At most this many poses are verified on one page (a guard for anchors with many twins). */
  maxPoses: 200_000,
  /** Similar groups' signatures quantize the ink inside the posed box to this. */
  signatureMm: 0.25,
  /** At most this many Similar groups per page, largest first. */
  maxSimilarGroups: 12,
  /**
   * Count as: a hit within this of a point of the same condition on its page is Already counted
   * and not added (P11), paper mm. The section and `place_symbol_counts` alike.
   */
  dedupeMm: 1.5,

  /**
   * The raster fallback: pages too dense to read, scans and image pages, templates boxed on an
   * image. Resolutions in pixels per mm; scores are zero-mean normalized cross-correlation.
   */
  raster: Object.freeze({
    /** Resolution a page is rendered at, dots per inch (≈ 3.9 px/mm). */
    dpi: 100,
    /** Pixels of one rendered page at most; a larger page is rendered at a lower resolution. */
    maxPixels: 16_000_000,
    /** The coarse pass runs at the most reduced pyramid level where the template's shorter side is still this many pixels. */
    coarseMinPx: 5,
    /** Never search coarser than this many halvings. */
    maxLevels: 4,
    /** A coarse window with less ink than this share of the template's is skipped unscored. */
    coarseMinInk: 0.5,
    /** A coarse local maximum at or above this score is followed down the pyramid. */
    coarseMinScore: 0.4,
    /** At most this many coarse candidates per page (best first). */
    maxCandidates: 10_000,
    /** At each finer level the position climbs to a better neighbour at most this many times. */
    refinePx: 3,
    /** A candidate scoring under this at a level above full resolution is dropped there. */
    refineMinScore: 0.5,
    /**
     * Bands of P5 for raster hits, the vector bands' Strong and Review; never Exact (a pixel match
     * proves no geometry), and no clutter guard or Similar groups (no geometry).
     */
    strong: VISUAL_SEARCH_STRONG_SCORE,
    review: VISUAL_SEARCH_REVIEW_SCORE,
    /** Hits whose outlines overlap more than this share of the smaller one keep the best score. */
    suppressOverlap: 0.5,
    /** With `fineAngles`, the template is also tried every this many degrees (a time cost). */
    fineAngleStepDeg: 15,
    /** With Any size (P2), the template is also tried at these scales. */
    anySizeScales: Object.freeze([0.5, 0.71, 1, 1.41, 2] as const),
    /** A vector template's segments are drawn this wide for a raster page, mm. */
    vectorLineMm: 0.3,
    /** White kept around a template's ink when it is cut from a page or drawn, mm. */
    templateMarginMm: 0.5,
    /** Gray below this (0 black, 255 white) is ink when a boxed template drops what crosses its edge. */
    inkGray: 160,
  }),

  /** Tags and variants. */
  tags: Object.freeze({
    /** A text run counts as inside a hit when its centre lies within this of the posed outline, mm. */
    outlineSlackMm: 0.5,
    /** Without an outline, text within the template's radius times this is inside the hit. */
    radiusShare: 1.1,
    /** Runs of one tag join when the gap between them is at most this many text heights. */
    joinGapHeights: 0.6,
    /** Near-misses' covered shares are grouped to steps of this (the coverage signature, P9). */
    coverageStep: 0.05,
    /** The extra ink's position (template mm, pose undone) is grouped to steps of this, mm. */
    extraInkStepMm: 1,
    /** Search these too boxes the variant's outline grown by this, mm. */
    variantBoxMarginMm: 0.5,
  }),

  /** The search across the set. */
  job: Object.freeze({
    /** Pages matched in the worker while the next page's linework is read on the page. */
    pagesInFlight: 2,
    /** Read each page's painted paths with its linework (the matcher keeps to the template's pen). */
    lineworkPaths: true,
    /** How long the run waits at its end for members indexed in the background (`AS8`), ms. */
    indexWaitMs: 20_000,
    /** The passes a member is indexed with first: the title block, sheet number and views. */
    indexPasses: Object.freeze(['views'] as const),
    /** View titles of enlarged plans ("ENLARGED TOILET PLAN", "PART PLAN"), for the twice note. */
    enlargedPlanTitle: /\bENLARGED\b|\bPART(?:IAL)?\s+(?:FLOOR\s+)?PLANS?\b|\bBLOW[- ]?UP\b/i,
    /** Counted view kinds with the Elevations switch off. */
    defaultViewKinds: Object.freeze(['plan', 'rcp'] as const),
    /** The view kind the Elevations switch adds. */
    elevationKind: 'elevation' as const,
  }),

  /** The agent tools (`find_symbols`, `place_symbol_counts`). */
  agent: Object.freeze({
    /** Hits returned per call of `find_symbols`, and the most a call may ask for. */
    pageSize: 100,
    maxPageSize: 500,
    /** Searches kept for paging and `place_symbol_counts` (the oldest first out). */
    searchesKept: 8,
    /** Hits of each Similar, not the same group listed (the rest counted). */
    similarSample: 5,
  }),

  /**
   * Count from legend: how a legend's rows are read; its counts are Count as's (`dedupeMm` above).
   */
  legend: Object.freeze({
    /** Line ends this close join one symbol's strokes (as `edgeClusters`' `joinMm`). */
    joinMm: 0.15,
    /** Strokes whose boxes come this close are one symbol (a circle and the bars across it). */
    mergeGapMm: 0.6,
    /** A symbol at most this wide and high; longer level or plumb lines are rules and frames. */
    maxSymbolMm: 25,
    /** A symbol at least this big on its longer side (smaller: a tick, a dot of a leader). */
    minSymbolMm: 1,
    /** Level or plumb lines ending this close to a rule are the rule's (a table's cell walls). */
    ruleTouchMm: 0.3,
    /** The description starts within this many text heights right of the symbol. */
    maxDescriptionGapHeights: 12,
    /** ...and at most this far, whatever the text height. */
    maxDescriptionGapMm: 60,
    /** A row's text lies across the symbol's middle within this many text heights. */
    rowToleranceHeights: 1,
    /** A wrapped description's next line starts this close to the first one's left edge. */
    wrapAlignMm: 1.5,
    /** ...and lies at most this many text heights below the line above it. */
    wrapSpacingHeights: 1.9,
    /** A description has at least this many letters (a callout's "132k" or "5/S5.1" is none). */
    minDescriptionLetters: 3,
    /** A text symbol (a mark in a symbol font) has at most this many characters. */
    textSymbolMaxChars: 3,
    /** ...and is followed by its description after a gap of at least this many text heights. */
    textSymbolGapHeights: 2,
    /** The box handed to `makeTemplate` is the symbol's grown by this. */
    templatePadMm: 0.4,
    /** Hits of two rows closer than this (page mm) are one symbol found by both. */
    sameHitMm: 1,
  }),

  /** Saved searches and their re-runs. */
  saved: Object.freeze({
    /**
     * A re-run hit and a counted point, or a decision and a hit, are the same symbol within this
     * distance, page mm: wider than the matcher's placement noise, well under any symbol's size.
     */
    sameSymbolMm: 2,
    /** The bands a re-run counts on its own; Review hits are listed, never added without a look. */
    countedBands: Object.freeze(['exact', 'strong'] as const),
    /** The longest name a saved search keeps. */
    nameMaxLength: 200,
    /** The template's picture (a PNG data URL, about 96 px a side) is refused beyond this length. */
    pictureMaxLength: 200_000,
    /** At most this many template segments are saved (`[ax, ay, bx, by]` each). */
    maxTemplateSegments: 4_000,
    /** The re-runs in the background start at most this often while the PDF changes, ms. */
    recomputeMs: 1500,
    /** New changes appear: the glow's hue moves this long, then stays still, ms (as Auto-setup). */
    glowAnimateMs: 6000,
    /** The footer badge and its glow: amber to orange (Tailwind classes). */
    glow: Object.freeze({
      from: 'from-amber-300',
      to: 'to-orange-400',
      opacity: 'opacity-60 dark:opacity-40',
    }),
    badgeClass: 'bg-amber-600 text-white',
  }),

  /** The section, the page overlay and Review: only what the user sees. */
  ui: Object.freeze({
    /** The overlay and the list's dots, `#rrggbb`, per band; Not counted is grey (P8). */
    bandColors: Object.freeze({ exact: '#2f9e44', strong: '#1c7ed6', review: '#f08c00' }),
    notCountedColor: '#868e96',
    /** The template's kept segments in the preview (the accent), and a hit that is out. */
    templateColor: '#d417c8',
    outColor: '#868e96',
    /** Outline width on the page, mm, at least `minPx` wide on screen; the current hit's. */
    outlineWidthMm: 0.3,
    currentWidthMm: 0.8,
    minPx: 1.5,
    opacity: 0.9,
    /** Review hits are dashed (page mm). */
    reviewDashMm: Object.freeze([1.2, 0.8] as const),
    /** The outline is drawn this far outside the posed template's hull, page mm. */
    outlineMarginMm: 0.6,
    /** A light fill of the current hit. */
    currentFillOpacity: 0.12,
    /** Find similar on a count: a box this many paper mm a side around its point (P2). */
    findSimilarBoxMm: 12,
    /** The thumbnails in the results tree and the template picture, CSS px a side. */
    thumbnailPx: 28,
    templatePicturePx: 72,
    /** Segments kept per hit for its thumbnail at most. */
    thumbnailMaxSegments: 400,
    /** Review: the hit's box grown by this factor when the view zooms to it. */
    reviewZoomFactor: 4,
    /** Review zooms to at least this much paper around the hit, mm a side. */
    reviewMinBoxMm: 30,
    /** The results tree's row height before one is measured (virtualized past 100 rows), CSS px. */
    rowHeightPx: 28,
  }),
})

/**
 * The PDF app's pick groups: which kinds of item a click, hover or marquee of the Select tool can
 * pick, in menu order. The preference `selection.pdfExcludedGroups` lists the ones turned off
 * (PSO14); `src/pdf/interaction/pick-groups.ts` puts every markup kind in one of them. Here so the
 * Settings page reads the ids and names without the PDF editor's code.
 */
export const PDF_PICK_GROUP_IDS = [
  'markups',
  'measurements',
  'zones',
  'links',
  'form-fields',
  'guide-lines',
  'scale-regions',
  'drawing-index',
] as const
export type PdfPickGroupId = (typeof PDF_PICK_GROUP_IDS)[number]

/** The pick groups' names, in the Selection options menu and the Settings dialog's row. */
export const PDF_PICK_GROUP_LABELS: Readonly<Record<PdfPickGroupId, string>> = {
  markups: 'Markups',
  measurements: 'Measurements',
  zones: 'Zones',
  links: 'Links',
  'form-fields': 'Form fields',
  'guide-lines': 'Guide lines',
  'scale-regions': 'Scale regions',
  'drawing-index': 'Drawing index items',
}
