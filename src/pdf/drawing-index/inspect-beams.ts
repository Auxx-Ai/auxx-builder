/**
 * Beams Inspect reads off a plan with no beam schedule: a tag that carries its own size ("B1
 * 24x24") beside two parallel edges drawn at that width. The width of the tag and of the drawing
 * agreeing is what makes them a beam; nothing is read from the edges alone. Pure, page mm.
 */
import type { PdfTextRun } from '../../integrations/pdf'
import type { PageLinework } from '../../integrations/pdf/linework'
import { beamLinesOf, type BeamTag, placeBeams, type PlacedBeam } from '../drawing/beam-edges'
import { parseSize } from '../drawing/schedule'
import type { WallBody } from '../drawing/wall-bodies'

/** A beam's mark (TB3A) and its size, in one text. */
const SIZED_TAG = /^([A-Z]{0,2}B-?\d{1,4}[A-Z]?)[\s,(]+(\d[^()]*?[x×][^()]*?)\)?$/i

export interface InspectBeam {
  beam: PlacedBeam
  /** Its tag on the page, and every tag of its mark there. */
  run: PdfTextRun
  tags: PdfTextRun[]
}

interface Kept {
  runs: readonly PdfTextRun[]
  ratio: number
  beams: InspectBeam[]
}
const cache = new WeakMap<PageLinework, Kept>()

/** The page's beams, placed once per page and scale. */
export function inspectBeams(
  linework: PageLinework,
  ratio: number,
  runs: readonly PdfTextRun[],
): InspectBeam[] {
  const kept = cache.get(linework)
  if (kept && kept.runs === runs && kept.ratio === ratio) return kept.beams
  const tags: BeamTag[] = runs.flatMap((run, i) => {
    const read = SIZED_TAG.exec(run.text.trim())
    const sides = read && parseSize(read[2])
    if (!read || !sides || sides.length !== 2) return []
    return [
      {
        id: String(i),
        mark: read[1].toUpperCase(),
        boxMm: run.boxMm,
        widthMm: sides[0],
        depthMm: sides[1],
        ratio,
      },
    ]
  })
  let beams: InspectBeam[] = []
  if (tags.length) {
    const { lines, obstacles } = beamLinesOf(linework)
    beams = placeBeams(tags, lines, obstacles).beams.map((beam) => ({
      beam,
      run: runs[Number(beam.tagIds[0])],
      tags: tags.filter((tag) => tag.mark === beam.mark).map((tag) => runs[Number(tag.id)]),
    }))
  }
  cache.set(linework, { runs, ratio, beams })
  return beams
}

/** The four corners of a placed beam. */
export function beamOutline({ from, to, widthPaperMm }: PlacedBeam) {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1
  const n = {
    x: (-(to.y - from.y) / length) * (widthPaperMm / 2),
    y: ((to.x - from.x) / length) * (widthPaperMm / 2),
  }
  return [
    { x: from.x - n.x, y: from.y - n.y },
    { x: to.x - n.x, y: to.y - n.y },
    { x: to.x + n.x, y: to.y + n.y },
    { x: from.x + n.x, y: from.y + n.y },
  ]
}

/**
 * Whether a pair read as a wall is part of the beam: one of its faces is an edge of the beam and
 * its middle lies inside (an edge paired with the grid line, or the two edges themselves).
 */
export function wallOfBeam(wall: WallBody, { from, to, widthPaperMm }: PlacedBeam): boolean {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1
  const u = { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
  const off = (p: { x: number; y: number }) => Math.abs((p.y - from.y) * u.x - (p.x - from.x) * u.y)
  const [a, b] = wall.centerline
  const run = Math.hypot(b.x - a.x, b.y - a.y) || 1
  if (Math.abs(((b.x - a.x) * u.y - (b.y - a.y) * u.x) / run) > 0.03) return false
  const half = widthPaperMm / 2
  const slack = Math.max(0.3, widthPaperMm * 0.12)
  return off(a) < half && wall.faces.some((face) => Math.abs(off(face.a) - half) <= slack)
}
