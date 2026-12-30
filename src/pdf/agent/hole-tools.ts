/**
 * `set_hole_fields`: the agent's write of a holes field, as the Inspector's rows make it. A hole is
 * named by its loop (`get_markup_details` lists each area's `holes` with their loop, size and
 * values; below 0 a seam notch, whose piece alone is written). One undo step per call; refusals as
 * text.
 */
import { z } from 'zod'
import { HOLE_FIELD_TEXTS, setHoleFieldValuesMutation } from '../commands/hole-fields'
import { regionHoles } from '../measure/quantities'
import { isHoleField, type PdfField, type PdfFieldValue } from '../model/field'
import { definePdfEditTool, type PdfEditTool } from './define'
import { isFieldRefRefusal, pdfFieldChoiceName, pdfFieldOf } from './field-refs'
import { measurementSummary } from './summaries'

const choiceName = z.string().min(1).max(200)

/** `value` by its choices' spelling, or the refusal. A name no choice has is the write's to refuse. */
function holeValueOf(
  field: PdfField,
  value: string | readonly string[],
): PdfFieldValue | { refusal: string } {
  if (typeof value === 'string') return pdfFieldChoiceName(field, value)
  const names: string[] = []
  for (const ref of value) {
    const name = pdfFieldChoiceName(field, ref)
    if (isFieldRefRefusal(name)) return name
    names.push(name)
  }
  return names
}

const setHoleFields = definePdfEditTool({
  name: 'set_hole_fields',
  title: 'Set hole fields',
  description:
    'Sets a holes field (a choice field with appliesTo holes, made with manage_takeoff_fields, such as a project’s own Hole type) on holes of one area markup. `field`: id, name or id prefix. `value`: a choice by id or name, a list for a tags field; a name the field does not hold is refused, so add the choice first. null clears what the hole holds, and it goes back to what it inherits: its condition’s, family’s or field’s default (list_takeoff_fields lists a field’s; set_takeoff_field with conditionId or familyId sets the others). `loops` are the holes as get_markup_details lists them under `holes` (below 0 the piece of a hole cut by a sheet seam; write each piece); omitted: every hole of the area. A hole comes out of [Area] whatever its value; formulas read values as [Hole count · Field: Choice], [Hole area · Field: Choice], [Hole perimeter · Field: Choice] and [Untagged hole count], [Untagged hole area], [Untagged hole perimeter]. Returns the area’s holes with their values, and its quantities. One undo step.',
  input: z.strictObject({
    markupId: z.string().min(1),
    loops: z.array(z.number().int()).min(1).max(500).optional(),
    field: z.string().min(1),
    value: z.union([choiceName, z.array(choiceName).max(200)]).nullable(),
  }),
  plan(host, input) {
    const document = host.document()
    const markup = document.records.markups.find((item) => item.id === input.markupId)
    if (!markup) return `There is no markup ${input.markupId}.`
    if (markup.kind !== 'measure-area') return HOLE_FIELD_TEXTS.notArea
    const field = pdfFieldOf(document, input.field, { writable: true })
    if (isFieldRefRefusal(field)) return field.refusal
    if (!isHoleField(field)) return HOLE_FIELD_TEXTS.notHoleField(field.name)
    const holes = regionHoles(markup.geometry).map((hole) => hole.loop)
    const loops = input.loops ?? holes
    if (!loops.length) return 'The area has no holes.'
    const wrong = loops.find((loop) => !holes.includes(loop))
    if (wrong !== undefined)
      return `${wrong < 0 ? HOLE_FIELD_TEXTS.noNotch : HOLE_FIELD_TEXTS.notHole(wrong)} Its holes are loops ${holes.join(', ') || 'none'}.`
    const value = input.value === null ? null : holeValueOf(field, input.value)
    if (isFieldRefRefusal(value)) return value.refusal
    return {
      label: 'Set hole fields',
      mutate: setHoleFieldValuesMutation(
        { markupId: markup.id, loops: [...new Set(loops)] },
        { [field.id]: value },
      ),
      result: (after) => {
        const area = after.records.markups.find((item) => item.id === markup.id)
        if (area?.kind !== 'measure-area') return { markupId: markup.id }
        const summary = measurementSummary(after, area)
        return { markupId: markup.id, holes: summary.holes ?? [], quantities: summary.quantities }
      },
    }
  },
})

/** The hole tools `apply_batch` runs. */
export const PDF_HOLE_EDIT_TOOLS: readonly PdfEditTool[] = [
  setHoleFields,
] as unknown as PdfEditTool[]
