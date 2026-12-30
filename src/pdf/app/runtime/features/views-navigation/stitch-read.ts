/**
 * The stitch read: the match lines of the pages Stitch still needs, read ahead of the run, then
 * told when some stay unread. The async body of the `[stitchReadKey]` effect in `use-stitch.ts`,
 * with its side effects passed in so a cleaned-up run says nothing (latent bug 1 of the effects
 * review: it set state and toasted after a tab change or unmount).
 *
 * Plain TypeScript, no React.
 */
import { type StitchReadRun, stitchReadFailure } from '../../../../overlay/stitch-view'

type StitchPageRef = { documentId: string; pageId: string }

/** What the latest render says of Stitch (`stitchReadNow`). */
export interface StitchReadNow {
  on: boolean
  key: string | null
  stitched: boolean
}

export interface StitchReadInput {
  key: string
  pages: readonly StitchPageRef[]
  /** One read per document (a project tab reads its pages by the tab). */
  reads: readonly { documentId: string; pageIds: string[] }[]
  analyze(documentId: string, pageIds: string[]): Promise<string | null>
  index: {
    status(documentId: string): StitchReadRun | null
    pagesFinished(documentId: string, pageIds: readonly string[]): Promise<unknown>
    idle(documentId: string): Promise<unknown>
  } | null
  /** The moment the index takes to show read pages (`STITCH_READ_SETTLE_MS`). */
  settled(): Promise<unknown>
  now(): StitchReadNow
  /** False once the effect that started the read was cleaned up: nothing more is said. */
  live(): boolean
  /** The sheet labels to name for the failed pages. */
  sheetsOf(failed: readonly StitchPageRef[]): string[]
  /** The failure text of the sheets named and the reason. */
  textOf(sheets: readonly string[], reason: string): string
  /** The read ended with pages left unread. */
  over(key: string): void
  /** Stitch is turned off with the text. */
  end(text: string): void
  /** Stitch stays on, the sheet left out named. */
  warn(text: string): void
}

export async function runStitchRead(input: StitchReadInput): Promise<void> {
  const { key, pages, index } = input
  const refusals = await Promise.all(
    input.reads.map(({ documentId, pageIds }) => input.analyze(documentId, pageIds)),
  )
  if (!input.live()) return
  const refusal = refusals.find(Boolean)
  if (refusal) return input.end(refusal)
  // A failed page is only on its run: the page stays unread, with nothing to wait for. These
  // pages, not the rest of a long run.
  const documents = [...new Set(pages.map((each) => each.documentId))]
  const failureNow = () =>
    stitchReadFailure(pages, (documentId) => index?.status(documentId) ?? null)
  await Promise.all(
    documents.map((documentId) =>
      index?.pagesFinished(
        documentId,
        pages.filter((each) => each.documentId === documentId).map((each) => each.pageId),
      ),
    ),
  )
  if (!input.live()) return
  let failure = failureNow()
  // Read, the index takes a moment to show them: unread after that, they will not be.
  if (!failure) await input.settled()
  if (!input.live()) return
  // A busy run can hold that moment up: only once it ends does unread mean unread.
  if (!failure && input.now().key === key) {
    await Promise.all(documents.map((documentId) => index?.idle(documentId)))
    if (!input.live()) return
    failure = failureNow()
    if (!failure) await input.settled()
    if (!input.live()) return
  }
  const now = input.now()
  if (!now.on || (!failure && now.key !== key)) return
  const failedIds = failure?.pageIds
  const failed = failedIds ? pages.filter((each) => failedIds.includes(each.pageId)) : pages
  const text = input.textOf(
    input.sheetsOf(failed),
    failure?.reason ?? 'The drawing index did not keep them.',
  )
  input.over(key)
  // What did join stays: the sheet left out is named.
  if (now.stitched) input.warn(text)
  else input.end(text)
}
