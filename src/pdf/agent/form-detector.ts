/**
 * Detect for the agent's `detect_form_fields` (integration of `FA-i` and `FA-l`): the open PDF's
 * pages read through the agent host (text runs and the reader's linework on the PDF layers the tab
 * shows: the file's defaults under the tab's overrides, hidden layers read nothing, as in the app),
 * then the same detection the Edit form session runs (`detectFormFieldsOnPages`), so the agent and
 * the toolbar propose the same fields.
 */
import {
  detectFormFieldsOnPages,
  type FormDetectPageRead,
  formFieldBoxesOn,
} from '../forms/detect-run'
import { formDetectGeometry } from '../forms/detect'
import { createLineworkIndex } from '../view/linework-cache'
import type { PdfFormFieldDetector, PdfFormFieldProposal } from './form-tools'

export const agentFormDetector: PdfFormFieldDetector = async ({
  host,
  document,
  pageIds,
  form,
}) => {
  // The PDF layers shown in the tab (its overrides over the file's defaults).
  const overrides = host.layerVisibility?.() ?? {}
  const read: FormDetectPageRead = async (pageId, signal) => {
    const page = document.pages.find((item) => item.id === pageId)
    if (!page) return null
    const text = await host.pageText(pageId)
    // The page's own file (Seam 2): a sheet's may not be the document's; its layers' defaults are
    // that file's.
    const content = await host.contentOf(page.id).catch(() => null)
    const linework = content
      ? await content.reader.linework(content.sourceIndex, signal).catch(() => null)
      : null
    const defaults: Record<string, boolean> = content
      ? Object.fromEntries(
          (await content.reader.layers().catch(() => [])).map((layer) => [
            layer.id,
            layer.visibleByDefault,
          ]),
        )
      : {}
    const shown = (id: string) => overrides[id] ?? defaults[id]
    const { segments, circles } = formDetectGeometry(
      linework ? createLineworkIndex(linework, shown, undefined, { hatch: false }) : null,
    )
    return {
      pageId,
      runs: text.runs,
      segments,
      circles,
      fieldBoxes: formFieldBoxesOn(form, pageId),
    }
  }
  const result = await detectFormFieldsOnPages(pageIds, read, {
    taken: form.fields.map((field) => field.name),
  })
  return result.proposals.map((proposal): PdfFormFieldProposal => {
    const out: PdfFormFieldProposal = {
      kind: proposal.kind,
      pageId: proposal.pageId,
      box: { ...proposal.box },
      name: proposal.name,
    }
    if (proposal.tooltip) out.label = proposal.tooltip
    if (proposal.onValue !== undefined) out.onValue = proposal.onValue
    if (proposal.multiline) out.multiline = true
    return out
  })
}
