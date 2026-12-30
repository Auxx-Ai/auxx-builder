/**
 * A page view's page-image progress for the development HUD (`tile-progress-hud.tsx`; the
 * `pageTileHud` flag): what the scene reports after each render (`TileProgressSample`, the same
 * counts the canvas writes to `data-tiles` for the specs) and, kept here, how long the view has
 * been incomplete and what pdf.js drew meanwhile. Session memory only; nothing is saved.
 *
 * A wait starts with the first report that is not `done` after one that was (or the first report)
 * and ends with the next `done` report; its length is kept as `lastWait`. The drawing stats at the
 * start of a wait are kept, so the HUD shows the drawings of this wait, not of the session.
 */

/** pdf.js's drawings so far (`pageTileDrawStats`). */
export interface TileDrawStats {
  drawMs: number
  images: number
  tiles: number
}

/** What the scene reports after a render. */
export interface TileProgressSample {
  /** Images wanted now (`TileSchedule.jobs`) and those of them drawn. */
  total: number
  ready: number
  /** Of the wanted images, the tiles (not the low-resolution page images). */
  tilesTotal: number
  tilesReady: number
  /** Images of an earlier level or revision still shown under the wanted ones. */
  fallbackShown: number
  /** Finer tiles kept over the wanted ones while the view moves. */
  keptShown: number
  /** Pages drawn (visible and around) that show no image at all: paper only. */
  blankPages: number
  pages: number
  /** The tile resolution asked now, the one the zoom needs at rest, and the ones shown under and over. */
  level: number | null
  wantedLevel: number | null
  fallbackLevel: number | null
  keepLevel: number | null
  moving: boolean
  /** The rule of `data-tiles-done`: at rest, at the wanted level, every wanted image drawn. */
  done: boolean
  /** The app drawing pool now, or null without workers. */
  pool: { running: number; queued: number; slots: number } | null
  draw: TileDrawStats
}

export interface TileProgress extends TileProgressSample {
  /** When the current wait began (the store's clock), or null while the view is complete. */
  waitingSince: number | null
  /** The drawings at the start of the current wait (for the HUD's deltas). */
  drawAtWaitStart: TileDrawStats
  /** The last finished wait: how long it took and what was drawn in it. */
  lastWait: { ms: number; draw: TileDrawStats } | null
}

export interface TileProgressStore {
  report(sample: TileProgressSample): void
  read(): TileProgress | null
  subscribe(listener: () => void): () => void
}

const NO_DRAW: TileDrawStats = Object.freeze({ drawMs: 0, images: 0, tiles: 0 })

/** `after` minus `before`, per field. */
export function drawDelta(before: TileDrawStats, after: TileDrawStats): TileDrawStats {
  return {
    drawMs: after.drawMs - before.drawMs,
    images: after.images - before.images,
    tiles: after.tiles - before.tiles,
  }
}

const sameSample = (a: TileProgressSample, b: TileProgressSample) =>
  a.total === b.total &&
  a.ready === b.ready &&
  a.tilesTotal === b.tilesTotal &&
  a.tilesReady === b.tilesReady &&
  a.fallbackShown === b.fallbackShown &&
  a.keptShown === b.keptShown &&
  a.blankPages === b.blankPages &&
  a.pages === b.pages &&
  a.level === b.level &&
  a.wantedLevel === b.wantedLevel &&
  a.fallbackLevel === b.fallbackLevel &&
  a.keepLevel === b.keepLevel &&
  a.moving === b.moving &&
  a.done === b.done &&
  a.pool?.running === b.pool?.running &&
  a.pool?.queued === b.pool?.queued &&
  a.pool?.slots === b.pool?.slots &&
  a.draw.drawMs === b.draw.drawMs &&
  a.draw.images === b.draw.images &&
  a.draw.tiles === b.draw.tiles

export function createTileProgressStore(
  now: () => number = () => performance.now(),
): TileProgressStore {
  let current: TileProgress | null = null
  const listeners = new Set<() => void>()
  return {
    report(sample) {
      const previous = current
      if (previous && sameSample(previous, sample)) return
      let waitingSince = previous?.waitingSince ?? null
      let drawAtWaitStart = previous?.drawAtWaitStart ?? NO_DRAW
      let lastWait = previous?.lastWait ?? null
      if (!sample.done && waitingSince === null) {
        waitingSince = now()
        drawAtWaitStart = sample.draw
      } else if (sample.done && waitingSince !== null) {
        lastWait = { ms: now() - waitingSince, draw: drawDelta(drawAtWaitStart, sample.draw) }
        waitingSince = null
      }
      current = { ...sample, waitingSince, drawAtWaitStart, lastWait }
      for (const listener of [...listeners]) listener()
    },
    read: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
