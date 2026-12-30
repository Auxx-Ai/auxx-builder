/**
 * The PDF app's sample: a two-sheet plan set of a two-car garage, drawn as vector linework with
 * pdf-lib when Open sample first runs, so nothing is bundled. Sheet A-101 is the floor plan at 1/4″
 * = 1′-0″ (walls, an overhead door, a man door, dimensions, a slab note and a title block), A-201
 * the front and side elevations at the same scale. The pages carry the labels A-101 and A-201.
 *
 * The bytes are the same on every run (fixed dates and file identifier), so creating it again
 * while a copy is in the library opens that copy (the session finds a PDF by its hash).
 */
import {
  degrees,
  type PDFFont,
  PDFDocument,
  PDFHexString,
  PDFName,
  type PDFPage,
  PDFString,
  rgb,
  StandardFonts,
} from 'pdf-lib'

/** ARCH C landscape, in points. */
const PAGE: [number, number] = [24 * 72, 18 * 72]
/** 1/4″ = 1′-0″: one foot is 18 points of paper. */
const FOOT = 18
const INK = rgb(0, 0, 0)
const GREY = rgb(0.45, 0.45, 0.45)
/** Fixed, so the bytes repeat (see the module note). */
const FILE_ID = '5A4D504C45474152414745504C414E53'
const FIXED_DATE = new Date('2026-10-20T00:00:00Z')

export const SAMPLE_SHEETS = [
  { label: 'A-101', title: 'FLOOR PLAN' },
  { label: 'A-201', title: 'ELEVATIONS' },
] as const

interface Draw {
  page: PDFPage
  font: PDFFont
  bold: PDFFont
}

const line = (
  { page }: Draw,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  thickness = 0.5,
  color = INK,
) => page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness, color })

const rect = (draw: Draw, x: number, y: number, w: number, h: number, thickness = 0.5) =>
  draw.page.drawRectangle({
    x,
    y,
    width: w,
    height: h,
    borderColor: INK,
    borderWidth: thickness,
  })

const text = (
  { page, font, bold }: Draw,
  value: string,
  x: number,
  y: number,
  size = 9,
  heavy = false,
) => page.drawText(value, { x, y, size, font: heavy ? bold : font, color: INK })

/** A text centered on `x`. */
const centered = (draw: Draw, value: string, x: number, y: number, size = 9, heavy = false) => {
  const width = (heavy ? draw.bold : draw.font).widthOfTextAtSize(value, size)
  text(draw, value, x - width / 2, y, size, heavy)
}

/** A horizontal dimension string between x1 and x2 at height y, with ticks and its value. */
function dimensionX(draw: Draw, x1: number, x2: number, y: number, label: string) {
  line(draw, x1, y, x2, y, 0.4)
  for (const x of [x1, x2]) {
    line(draw, x, y - 6, x, y + 6, 0.4)
    line(draw, x - 3, y - 3, x + 3, y + 3, 0.9)
  }
  centered(draw, label, (x1 + x2) / 2, y + 4, 8)
}

/** A vertical dimension string between y1 and y2 at x, its value turned with it. */
function dimensionY(draw: Draw, y1: number, y2: number, x: number, label: string) {
  line(draw, x, y1, x, y2, 0.4)
  for (const y of [y1, y2]) {
    line(draw, x - 6, y, x + 6, y, 0.4)
    line(draw, x - 3, y - 3, x + 3, y + 3, 0.9)
  }
  const width = draw.font.widthOfTextAtSize(label, 8)
  draw.page.drawText(label, {
    x: x - 4,
    y: (y1 + y2) / 2 - width / 2,
    size: 8,
    font: draw.font,
    color: INK,
    rotate: degrees(90),
  })
}

/** The title block down the right edge: project, sheet title, scale and sheet number. */
function titleBlock(draw: Draw, sheet: (typeof SAMPLE_SHEETS)[number], index: number) {
  const [width, height] = PAGE
  const x = width - 4 * 72
  rect(draw, 36, 36, width - 72, height - 72, 1.5)
  line(draw, x, 36, x, height - 36, 1.5)
  const cx = x + 2 * 72 - 18
  centered(draw, 'AUXX SAMPLE PROJECT', cx, height - 90, 12, true)
  centered(draw, 'Two-car garage', cx, height - 108, 9)
  centered(draw, '1200 Example Street', cx, height - 122, 9)
  line(draw, x, height - 150, width - 36, height - 150, 0.8)
  centered(draw, 'SAMPLE FOR TUTORIALS: NOT FOR CONSTRUCTION', cx, height - 170, 7)
  line(draw, x, 220, width - 36, 220, 0.8)
  centered(draw, sheet.title, cx, 190, 14, true)
  centered(draw, 'SCALE: 1/4" = 1\'-0"', cx, 170, 9)
  line(draw, x, 150, width - 36, 150, 0.8)
  centered(draw, sheet.label, cx, 100, 28, true)
  centered(draw, `SHEET ${index + 1} OF ${SAMPLE_SHEETS.length}`, cx, 70, 8)
}

/** The garage's bottom left corner on A-101 (outside faces of the walls). */
const PLAN_ORIGIN = { x: 360, y: 400 }
/** 24′ × 24′ outside, 6″ walls. */
const GARAGE = 24 * FOOT
const WALL = 0.5 * FOOT

function floorPlan(draw: Draw) {
  const { x, y } = PLAN_ORIGIN
  // The walls: outside and inside faces, with the overhead door (16′, centered) in the front
  // (bottom) wall and the man door (3′) in the right wall, 4′ from the back.
  const door = 16 * FOOT
  const doorStart = x + (GARAGE - door) / 2
  const thick = 1.2
  line(draw, x, y + GARAGE, x + GARAGE, y + GARAGE, thick)
  line(draw, x + WALL, y + GARAGE - WALL, x + GARAGE - WALL, y + GARAGE - WALL, thick)
  line(draw, x, y, x, y + GARAGE, thick)
  line(draw, x + WALL, y + WALL, x + WALL, y + GARAGE - WALL, thick)
  const manDoorTop = y + GARAGE - 4 * FOOT
  const manDoorBottom = manDoorTop - 3 * FOOT
  line(draw, x + GARAGE, y, x + GARAGE, manDoorBottom, thick)
  line(draw, x + GARAGE, manDoorTop, x + GARAGE, y + GARAGE, thick)
  line(draw, x + GARAGE - WALL, y + WALL, x + GARAGE - WALL, manDoorBottom, thick)
  line(draw, x + GARAGE - WALL, manDoorTop, x + GARAGE - WALL, y + GARAGE - WALL, thick)
  for (const [a, b] of [
    [x, doorStart],
    [doorStart + door, x + GARAGE],
  ] as const) {
    line(draw, a, y, b, y, thick)
    line(draw, Math.max(a, x + WALL), y + WALL, Math.min(b, x + GARAGE - WALL), y + WALL, thick)
  }
  // Wall ends at the openings.
  line(draw, doorStart, y, doorStart, y + WALL, thick)
  line(draw, doorStart + door, y, doorStart + door, y + WALL, thick)
  line(draw, x + GARAGE - WALL, manDoorBottom, x + GARAGE, manDoorBottom, thick)
  line(draw, x + GARAGE - WALL, manDoorTop, x + GARAGE, manDoorTop, thick)
  // The overhead door: its track drawn dashed inside.
  draw.page.drawLine({
    start: { x: doorStart, y: y + WALL + 2 },
    end: { x: doorStart + door, y: y + WALL + 2 },
    thickness: 0.5,
    color: GREY,
    dashArray: [6, 4],
  })
  // The man door: leaf and swing.
  line(draw, x + GARAGE, manDoorTop, x + GARAGE + 3 * FOOT, manDoorTop, 0.6)
  draw.page.drawSvgPath(`M 0 0 A ${3 * FOOT} ${3 * FOOT} 0 0 1 ${3 * FOOT} ${3 * FOOT}`, {
    x: x + GARAGE,
    y: manDoorBottom,
    borderColor: GREY,
    borderWidth: 0.4,
    scale: 1,
  })
  // Slab note and the drain at the center.
  const cx = x + GARAGE / 2
  const cy = y + GARAGE / 2
  draw.page.drawCircle({ x: cx, y: cy, size: 5, borderColor: INK, borderWidth: 0.6 })
  centered(draw, '4" CONCRETE SLAB ON GRADE', cx, cy + 40, 9, true)
  centered(draw, 'SLOPE TO DRAIN 1/8" PER FOOT', cx, cy + 27, 8)
  centered(draw, 'FLOOR DRAIN', cx, cy - 16, 7)
  centered(draw, '16\'-0" x 7\'-0" OVERHEAD DOOR', cx, y + 22, 8)
  text(draw, '3\'-0" DOOR', x + GARAGE + 8, manDoorBottom - 12, 7)
  // Dimensions.
  dimensionX(draw, x, x + GARAGE, y + GARAGE + 40, '24\'-0"')
  dimensionX(draw, doorStart, doorStart + door, y - 40, '16\'-0"')
  dimensionX(draw, x, doorStart, y - 40, '4\'-0"')
  dimensionX(draw, doorStart + door, x + GARAGE, y - 40, '4\'-0"')
  dimensionY(draw, y, y + GARAGE, x - 40, '24\'-0"')
  // The drawing title.
  centered(draw, 'FLOOR PLAN', x + GARAGE / 2, y - 100, 12, true)
  centered(draw, 'SCALE: 1/4" = 1\'-0"', x + GARAGE / 2, y - 114, 8)
  line(draw, x + GARAGE / 2 - 60, y - 103, x + GARAGE / 2 + 60, y - 103, 1)
  // A legend of the sheets.
  text(draw, 'SHEET INDEX', 80, 1180, 10, true)
  SAMPLE_SHEETS.forEach((sheet, index) => {
    text(draw, sheet.label, 80, 1162 - index * 14, 9)
    text(draw, sheet.title, 130, 1162 - index * 14, 9)
  })
}

/** An elevation of a gable wall `width` feet wide, 9′ to the plate, with a 6/12 roof. */
function elevation(
  draw: Draw,
  x: number,
  y: number,
  width: number,
  title: string,
  opening: { width: number; height: number } | null,
  gable: boolean,
) {
  const w = width * FOOT
  const plate = 9 * FOOT
  // Grade and the wall.
  line(draw, x - 30, y, x + w + 30, y, 1.5)
  rect(draw, x, y, w, plate, 1)
  // The roof: a gable (6/12 over half the width) or the eave line of the long side.
  const overhang = FOOT
  if (gable) {
    const ridge = y + plate + (width / 2) * 0.5 * FOOT
    line(draw, x - overhang, y + plate - 0.5 * FOOT, x + w / 2, ridge, 1)
    line(draw, x + w / 2, ridge, x + w + overhang, y + plate - 0.5 * FOOT, 1)
  } else {
    const ridge = y + plate + 6 * FOOT
    rect(draw, x - overhang, y + plate, w + 2 * overhang, ridge - y - plate, 1)
  }
  if (opening) {
    const ow = opening.width * FOOT
    const ox = x + (w - ow) / 2
    rect(draw, ox, y, ow, opening.height * FOOT, 0.8)
    for (let i = 1; i < 4; i++)
      line(
        draw,
        ox,
        y + (i * opening.height * FOOT) / 4,
        ox + ow,
        y + (i * opening.height * FOOT) / 4,
      )
  }
  // The plate height.
  text(draw, 'T.O. PLATE', x + w + 40, y + plate - 3, 7)
  line(draw, x + w + 4, y + plate, x + w + 36, y + plate, 0.4)
  text(draw, 'T.O. SLAB', x + w + 40, y - 3, 7)
  centered(draw, title, x + w / 2, y - 40, 12, true)
  centered(draw, 'SCALE: 1/4" = 1\'-0"', x + w / 2, y - 54, 8)
}

/** The bytes of the sample plan set (deterministic). */
export async function createSamplePdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  SAMPLE_SHEETS.forEach((sheet, index) => {
    const draw: Draw = { page: pdf.addPage(PAGE), font, bold }
    titleBlock(draw, sheet, index)
    if (index === 0) floorPlan(draw)
    else {
      elevation(draw, 140, 760, 24, 'FRONT ELEVATION', { width: 16, height: 7 }, true)
      elevation(draw, 140, 240, 24, 'SIDE ELEVATION', null, false)
    }
  })
  // The sheet numbers as page labels.
  pdf.catalog.set(
    PDFName.of('PageLabels'),
    pdf.context.obj({
      Nums: SAMPLE_SHEETS.flatMap((sheet, index) => [
        index,
        pdf.context.obj({ P: PDFString.of(sheet.label) }),
      ]),
    }),
  )
  pdf.setTitle('Sample garage plans')
  pdf.setCreator('Auxx PDF')
  pdf.setProducer('Auxx PDF')
  pdf.setCreationDate(FIXED_DATE)
  pdf.setModificationDate(FIXED_DATE)
  const id = PDFHexString.of(FILE_ID)
  pdf.context.trailerInfo.ID = pdf.context.obj([id, id])
  return pdf.save({ useObjectStreams: true })
}
