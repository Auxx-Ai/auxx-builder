/**
 * Running Detect over pages (`FA-i`): This page, Selected pages or All pages, one page after
 * another on the main thread.
 *
 * - **Why not a job (`src/jobs/`):** a page's input is already read off the main thread (text by
 *   pdf.js in its worker, linework through the reader) and kept in the tab's caches (the page text
 *   cache of the text tools and Detect scales, the linework cache of snapping); detection itself is
 *   a few milliseconds a page. A worker would read every page a second time. Pages are read in
 *   turn with a yield to the browser between them, progress after each, and Cancel (an abort)
 *   keeps the proposals of the pages read so far, as Detect scales does.
 * - **Names** are given once over all pages (`nameFormProposals`), so two pages' `name` fields
 *   become `name` and `name_2`.
 */
import type { PdfPageTextPort } from '../tools/text/page-text'
import type { LineworkVisibility } from '../view/linework-cache'
import {
  detectUnnamed,
  type FormDetectLinework,
  type FormDetectPage,
  type FormFieldProposal,
  formDetectGeometry,
  nameFormProposals,
} from './detect'
import type { PdfDocumentForm } from './document-form'

/** Reads the detection input of a page, or null for a page that cannot be read. */
export type FormDetectPageRead = (
  pageId: string,
  signal?: AbortSignal,
) => Promise<FormDetectPage | null>

/** Where the reader gets a page's text, linework and fields. */
export interface FormDetectSources {
  text: PdfPageTextPort
  /**
   * A page's linework cache (`LineworkCache.load`: null when the page is too dense) and its page
   * there, through the page's content (`contentLinework`); null for a page without content.
   */
  lineworkOf(pageId: string): {
    cache: {
      load(
        pageIndex: number,
        visibility?: LineworkVisibility,
        options?: { hatch?: boolean },
      ): Promise<FormDetectLinework | null>
    }
    pageIndex: number
  } | null
  /** The tab's layer visibility now: hidden layers give no boxes. */
  visibility?(): LineworkVisibility | undefined
  /** The document's form now (`documentForm`): its widgets are never proposed again. */
  form(): Pick<PdfDocumentForm, 'pageWidgets'>
}

/** The boxes of the widgets on `pageId`. */
export const formFieldBoxesOn = (form: Pick<PdfDocumentForm, 'pageWidgets'>, pageId: string) =>
  form.pageWidgets(pageId).map((entry) => entry.widget.box)

/** A page reader over the tab's caches. */
export function formDetectPageReader(sources: FormDetectSources): FormDetectPageRead {
  return async (pageId) => {
    const linework = sources.lineworkOf(pageId)
    if (!linework) return null
    const runs = sources.text.loaded
      ? await sources.text.loaded(pageId)
      : (sources.text.runs(pageId) ?? [])
    const index = await linework.cache
      .load(linework.pageIndex, sources.visibility?.(), { hatch: false })
      .catch(() => null)
    const { segments, circles } = formDetectGeometry(index)
    return {
      pageId,
      runs,
      segments,
      circles,
      fieldBoxes: formFieldBoxesOn(sources.form(), pageId),
    }
  }
}

export interface DetectOnPagesOptions {
  /** Field names in use. */
  taken?: Iterable<string>
  /** Cancel: the pages read so far are kept. */
  signal?: AbortSignal
  onProgress?(done: number, total: number): void
}

export interface DetectOnPagesResult {
  proposals: FormFieldProposal[]
  /** The pages read (all of them unless cancelled). */
  pageIds: string[]
  cancelled: boolean
}

const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** Detect on `pageIds` in turn (FA30); proposals in page order, then reading order. */
export async function detectFormFieldsOnPages(
  pageIds: readonly string[],
  read: FormDetectPageRead,
  options: DetectOnPagesOptions = {},
): Promise<DetectOnPagesResult> {
  const found: ReturnType<typeof detectUnnamed> = []
  const done: string[] = []
  let cancelled = false
  for (const pageId of pageIds) {
    if (options.signal?.aborted) {
      cancelled = true
      break
    }
    const page = await read(pageId, options.signal).catch(() => null)
    if (options.signal?.aborted) {
      cancelled = true
      break
    }
    if (page) found.push(...detectUnnamed(page))
    done.push(pageId)
    options.onProgress?.(done.length, pageIds.length)
    await yieldToBrowser()
  }
  return { proposals: nameFormProposals(found, options.taken ?? []), pageIds: done, cancelled }
}
