/**
 * Detail board tools: the input fields several tools share (which board, boxes and points).
 */
import { z } from 'zod'
import { type BoardRegion } from '../../../board/model'
import { ptToMm } from '../define'

export const boardIdField = z
  .string()
  .min(1)
  .optional()
  .describe("A board of the library (list_boards). Absent: the board in the PDF app's active tab.")

export const ptBox = z.strictObject({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
})
export const boardPoint = z.strictObject({
  x: z.number().finite().describe('Board millimeters to the right'),
  y: z.number().finite().describe('Board millimeters up'),
})

/** A region in PDF points as page mm. */
export const regionOfInput = (input: {
  box?: z.output<typeof ptBox>
  polygon?: { x: number; y: number }[]
}): BoardRegion =>
  input.polygon
    ? { kind: 'polygon', points: input.polygon.map((p) => ({ x: ptToMm(p.x), y: ptToMm(p.y) })) }
    : {
        kind: 'box',
        box: {
          x: ptToMm(input.box!.x),
          y: ptToMm(input.box!.y),
          width: ptToMm(input.box!.width),
          height: ptToMm(input.box!.height),
        },
      }
