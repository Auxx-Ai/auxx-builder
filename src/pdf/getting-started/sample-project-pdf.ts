/**
 * The sample project's sheets: a plain structural plan per level, drawn with pdf-lib when the
 * sample is first made, so nothing is bundled. Bay lines every 20′ over the 200′ × 150′ plan and a
 * title, at 1″ = 10′ (`src/pdf/project/sample-project.ts`). Made up.
 */
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib'

/** ISO A1 landscape, in mm, in points below. */
export const SAMPLE_SHEET_MM = { width: 841, height: 594 } as const
const POINTS_PER_MM = 72 / 25.4
/** 1″ = 10′: a foot of the plan is this many points of paper. */
const FOOT = 2.54 * POINTS_PER_MM
const GRID = rgb(0.75, 0.75, 0.75)
const INK = rgb(0, 0, 0)
const FIXED_DATE = new Date('2026-10-31T00:00:00Z')

/** The bytes of a sheet per level. */
export async function createSampleProjectPdf(
  pages: readonly { label: string }[],
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const width = SAMPLE_SHEET_MM.width * POINTS_PER_MM
  const height = SAMPLE_SHEET_MM.height * POINTS_PER_MM
  for (const { label } of pages) {
    const page = pdf.addPage([width, height])
    // Page mm run up from the bottom left, as PDF points do, so the plan sits on that corner.
    const y = (feet: number) => feet * FOOT
    for (let feet = 0; feet <= 200; feet += 20)
      page.drawLine({
        start: { x: feet * FOOT, y: y(0) },
        end: { x: feet * FOOT, y: y(150) },
        thickness: 0.4,
        color: GRID,
      })
    for (let feet = 0; feet <= 150; feet += 10)
      page.drawLine({
        start: { x: 0, y: y(feet) },
        end: { x: 200 * FOOT, y: y(feet) },
        thickness: 0.4,
        color: GRID,
      })
    page.drawRectangle({
      x: 0,
      y: y(0),
      width: 200 * FOOT,
      height: 150 * FOOT,
      borderColor: INK,
      borderWidth: 0.8,
    })
    page.drawText(`LEVEL ${label} STRUCTURAL PLAN`, {
      x: 540 * POINTS_PER_MM,
      y: height - 40 * POINTS_PER_MM,
      size: 20,
      font: bold,
    })
    page.drawText('SAMPLE, MADE UP. SCALE: 1" = 10\'-0"', {
      x: 540 * POINTS_PER_MM,
      y: height - 50 * POINTS_PER_MM,
      size: 11,
      font,
    })
  }
  pdf.setTitle('Sample structural set')
  pdf.setCreator('Auxx PDF')
  pdf.setProducer('Auxx PDF')
  pdf.setCreationDate(FIXED_DATE)
  pdf.setModificationDate(FIXED_DATE)
  return pdf.save({ useObjectStreams: true })
}
