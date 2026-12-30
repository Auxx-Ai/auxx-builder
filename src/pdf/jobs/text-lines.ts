/**
 * Text runs joined into lines (risks: "matching joins neighboring runs on one baseline before
 * matching"). Exporters split a sheet number such as `A-101` into several runs (`A-`, `101`), or
 * write a callout `5/A-501` as three; reading a label from a region (L6) and Batch Link (L5) match
 * the joined line instead. Pure: the text scan job (`./text-scan.ts`) runs it in a worker, the unit
 * tests in Node.
 */
import { dot } from '../../geometry/vec2'
import type { PdfBox, PdfPoint, PdfTextRun } from '../../integrations/pdf'

/** One run's characters in a line's text: `[start, end)` of `PdfTextLine.text` are run `run`'s. */
export interface PdfTextLineSpan {
  /** The run's index in the runs the lines were made from (the page's runs). */
  run: number
  start: number
  end: number
}

/**
 * Neighboring runs on one baseline as one line, in page millimetres like the runs. `text` holds the
 * runs' text in order, a space inserted where a gap stands for one; `spans` says which characters
 * come from which run (an inserted space belongs to none).
 */
export interface PdfTextLine {
  text: string
  spans: PdfTextLineSpan[]
  /** The baseline from the first run's start to the last run's end. */
  startMm: PdfPoint
  endMm: PdfPoint
  /** The tallest run's up vector (its font height across the line). */
  upMm: PdfPoint
  /** The union of the runs' boxes. */
  boxMm: PdfBox
}

/** How runs join, in fractions of the font height. */
export const TEXT_LINE_JOIN = {
  /** Runs whose baselines lie closer than this across the text share a line. */
  baselineTolerance: 0.25,
  /** A run starting further than this past the line's end starts a new line (a column, a field). */
  maxGap: 1,
  /** A gap wider than this between two runs reads as a space. */
  spaceGap: 0.15,
  /** Runs overlapping the line's end by more than this are not its continuation. */
  maxOverlap: 0.5,
  /** Directions within this (1 − cos of the angle) are one direction. */
  directionTolerance: 0.001,
  /** Lines whose baselines lie closer than this read as one row (left to right). */
  rowTolerance: 0.5,
} as const

interface RunFrame {
  index: number
  run: PdfTextRun
  height: number
  /** Across the text (up) and along it, in the direction cluster's axes. */
  across: number
  from: number
  to: number
}

interface Direction {
  /** Unit vector along the text, and up across it. */
  along: PdfPoint
  up: PdfPoint
  runs: RunFrame[]
}

interface OpenLine {
  frames: RunFrame[]
  across: number
  to: number
  height: number
}

/** A run's unit direction along its baseline (from its up vector when it has no length). */
function alongOf(run: PdfTextRun): PdfPoint {
  const dx = run.endMm.x - run.startMm.x
  const dy = run.endMm.y - run.startMm.y
  const length = Math.hypot(dx, dy)
  if (length > 1e-9) return { x: dx / length, y: dy / length }
  const up = Math.hypot(run.upMm.x, run.upMm.y)
  return up > 1e-9 ? { x: run.upMm.y / up, y: -run.upMm.x / up } : { x: 1, y: 0 }
}

/**
 * The runs as lines in reading order: per text direction (in the order the directions first
 * appear), rows from top to bottom, lines in a row from start to end. A run joins a line when it
 * runs the same way, its baseline lies within `baselineTolerance` of the line's, and it starts at
 * most `maxGap` past the line's end (and overlaps it by at most `maxOverlap`). Blank runs join as
 * their neighbors do; a line of blank runs only is left out.
 */
export function textLines(runs: readonly PdfTextRun[]): PdfTextLine[] {
  const directions: Direction[] = []
  runs.forEach((run, index) => {
    const along = alongOf(run)
    let direction = directions.find(
      (item) => 1 - dot(item.along, along) <= TEXT_LINE_JOIN.directionTolerance,
    )
    if (!direction) {
      direction = { along, up: { x: -along.y, y: along.x }, runs: [] }
      directions.push(direction)
    }
    const from = dot(run.startMm, direction.along)
    direction.runs.push({
      index,
      run,
      height: Math.max(Math.hypot(run.upMm.x, run.upMm.y), 1e-6),
      across: dot(run.startMm, direction.up),
      from,
      to: Math.max(from, dot(run.endMm, direction.along)),
    })
  })

  const lines: PdfTextLine[] = []
  for (const direction of directions) {
    const open: OpenLine[] = []
    const ordered = [...direction.runs].sort((a, b) => a.from - b.from || a.index - b.index)
    for (const frame of ordered) {
      let best: OpenLine | null = null
      let bestScore = Number.POSITIVE_INFINITY
      for (const line of open) {
        const height = Math.max(line.height, frame.height)
        const offset = Math.abs(frame.across - line.across)
        const gap = frame.from - line.to
        if (offset > TEXT_LINE_JOIN.baselineTolerance * height) continue
        if (gap > TEXT_LINE_JOIN.maxGap * height || gap < -TEXT_LINE_JOIN.maxOverlap * height)
          continue
        const score = offset / height + Math.abs(gap) / height
        if (score < bestScore) {
          best = line
          bestScore = score
        }
      }
      if (best) {
        best.frames.push(frame)
        best.to = Math.max(best.to, frame.to)
        best.height = Math.max(best.height, frame.height)
      } else {
        open.push({ frames: [frame], across: frame.across, to: frame.to, height: frame.height })
      }
    }
    const kept = open.filter((line) => line.frames.some((frame) => frame.run.text.trim()))
    // Top to bottom (larger `across` is higher), then rows from start to end.
    kept.sort((a, b) => b.across - a.across)
    const rows: OpenLine[][] = []
    for (const line of kept) {
      const row = rows.at(-1)
      if (row && row[0].across - line.across <= TEXT_LINE_JOIN.rowTolerance * row[0].height)
        row.push(line)
      else rows.push([line])
    }
    for (const row of rows) {
      row.sort((a, b) => a.frames[0].from - b.frames[0].from)
      for (const line of row) lines.push(lineOf(line.frames))
    }
  }
  return lines
}

function lineOf(frames: readonly RunFrame[]): PdfTextLine {
  let text = ''
  const spans: PdfTextLineSpan[] = []
  let up = frames[0].run.upMm
  let upLength = frames[0].height
  let reached = Number.NEGATIVE_INFINITY
  frames.forEach((frame) => {
    if (
      text &&
      !/\s$/.test(text) &&
      !/^\s/.test(frame.run.text) &&
      frame.from - reached > TEXT_LINE_JOIN.spaceGap * Math.max(upLength, frame.height)
    )
      text += ' '
    reached = Math.max(reached, frame.to)
    spans.push({ run: frame.index, start: text.length, end: text.length + frame.run.text.length })
    text += frame.run.text
    if (frame.height > upLength) {
      up = frame.run.upMm
      upLength = frame.height
    }
  })
  const boxes = frames.map((frame) => frame.run.boxMm)
  return {
    text,
    spans,
    startMm: { ...frames[0].run.startMm },
    endMm: { ...frames.at(-1)!.run.endMm },
    upMm: { ...up },
    boxMm: {
      minX: Math.min(...boxes.map((box) => box.minX)),
      minY: Math.min(...boxes.map((box) => box.minY)),
      maxX: Math.max(...boxes.map((box) => box.maxX)),
      maxY: Math.max(...boxes.map((box) => box.maxY)),
    },
  }
}
