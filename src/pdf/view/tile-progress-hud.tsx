/**
 * The development HUD of a page view's page images (`pageTileHud` flag; `tile-progress.ts`): a
 * chip in the view's corner with a bar of the wanted images drawn, the tile level asked and the
 * one the zoom needs, what is shown under and over them, the drawing pool's work, the pages that
 * show paper only, and a clock of the current wait with pdf.js's drawings in it. Takes no pointer.
 * Off in every build until `?flags=pageTileHud` (or `window.__AUXX_FLAGS__`).
 */
import { useEffect, useReducer, useSyncExternalStore } from 'react'
import { drawDelta, type TileProgress, type TileProgressStore } from './tile-progress'

/** How often the wait's clock is drawn while a wait lasts, ms. */
const TICK_MS = 100

const level = (value: number | null) => (value === null ? '–' : `L${value}`)
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`

/** The HUD's lines for `progress` at `now` (the store's clock); exported for tests. */
export function tileHudLines(progress: TileProgress, now: number): string[] {
  const percent = progress.total > 0 ? Math.round((100 * progress.ready) / progress.total) : 100
  const state = progress.done ? 'done' : progress.moving ? 'moving' : 'drawing'
  const lines = [
    `${percent}% · ${progress.ready}/${progress.total} images · tiles ${progress.tilesReady}/${progress.tilesTotal} · ${state}`,
    `level ${level(progress.level)} → ${level(progress.wantedLevel)} · under ${level(progress.fallbackLevel)} ${progress.fallbackShown} · over ${level(progress.keepLevel)} ${progress.keptShown}`,
  ]
  if (progress.pool)
    lines.push(
      `pool ${progress.pool.running}/${progress.pool.slots} running · ${progress.pool.queued} queued`,
    )
  else lines.push('pool: main thread')
  lines.push(
    `${progress.blankPages} of ${progress.pages} pages blank` +
      (progress.blankPages > 0 ? ' ← paper only' : ''),
  )
  if (progress.waitingSince !== null) {
    const drew = drawDelta(progress.drawAtWaitStart, progress.draw)
    lines.push(
      `waiting ${seconds(now - progress.waitingSince)} · drew ${drew.images} images (${drew.tiles} tiles) in ${Math.round(drew.drawMs)} ms`,
    )
  } else if (progress.lastWait)
    lines.push(
      `last wait ${seconds(progress.lastWait.ms)} · drew ${progress.lastWait.draw.images} images (${progress.lastWait.draw.tiles} tiles) in ${Math.round(progress.lastWait.draw.drawMs)} ms`,
    )
  return lines
}

export function TileProgressHud({ store }: { store: TileProgressStore }) {
  const progress = useSyncExternalStore(store.subscribe, store.read, store.read)
  const waiting = progress?.waitingSince !== null && progress?.waitingSince !== undefined
  const [, tick] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(tick, TICK_MS)
    return () => clearInterval(timer)
  }, [waiting])
  if (!progress) return null
  const percent = progress.total > 0 ? Math.round((100 * progress.ready) / progress.total) : 100
  const lines = tileHudLines(progress, performance.now())
  const tone = progress.done
    ? 'bg-emerald-500'
    : progress.blankPages > 0
      ? 'bg-red-500'
      : 'bg-amber-500'
  return (
    <div
      aria-hidden="true"
      data-testid="pdf-tile-hud"
      data-tile-hud-state={progress.done ? 'done' : progress.moving ? 'moving' : 'drawing'}
      className="pointer-events-none absolute left-2 top-2 z-10 w-[26rem] max-w-[calc(100%-1rem)] rounded-md border border-foreground/15 bg-popover/85 px-2 py-1.5 font-mono text-[11px] leading-4 tabular-nums text-popover-foreground shadow-sm shadow-black/10 backdrop-blur-lg dark:shadow-black/50"
    >
      <div className="mb-1 h-1.5 w-full overflow-hidden rounded bg-foreground/10">
        <div
          className={`h-full transition-[width] duration-100 ${tone}`}
          style={{ width: `${percent}%` }}
        />
      </div>
      {lines.map((line) => (
        <div key={line} className="truncate">
          {line}
        </div>
      ))}
    </div>
  )
}
