/**
 * What to take out of the cells of a stitched plan (step 4): the asides of each member's page, from
 * its text and the index's tables, so no drawing is read for them. A sheet file's text is the
 * stored text pass's, with no reader asked; a PDF's comes from the reader the neighbour layer
 * already holds, once per member. Until a page's text arrives its cell has no aside taken out, and
 * a page that cannot be read keeps it so.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import { sheetFileOfPage } from '../../persistence/sheet-file-ref'
import { pageTextOf, readTextEntries, textKey } from '../drawing-index/text-pass'
import type { StitchCellOptions, StitchMember } from '../drawing-index/stitch-groups'
import { textPhrases } from '../drawing/text-phrases'
import type { PageContent } from '../store/types'
import type { LiveOverlaySources } from './live-overlay-sources'
import { stitchAsidesOf } from './stitch-view'

async function pageRuns(
  member: StitchMember,
  content: PageContent,
): Promise<readonly PdfTextRun[]> {
  const file = sheetFileOfPage(member.documentId, member.pageId)
  if (file) {
    const [entry] = await readTextEntries([textKey(file.sha256, file.sourceIndex)])
    if (entry) return pageTextOf(entry, file.sourceIndex).runs
  }
  return (await content.reader.pageText(content.sourceIndex)).runs
}

export interface StitchAsides {
  /** The asides known so far; a new function when more are known. */
  asides: NonNullable<StitchCellOptions['asides']>
  /** Asks for the asides of `members`; what is known or asked already is not read again. */
  want(members: readonly StitchMember[]): void
}

export function useStitchAsides(
  sources: LiveOverlaySources | null,
  tablesOf: (documentId: string, pageId: string) => readonly PdfBox[],
): StitchAsides {
  const [known, setKnown] = useState<ReadonlyMap<string, readonly PdfBox[]>>(new Map())
  const wanted = useRef<readonly StitchMember[]>([])
  const asked = useRef(new Set<string>())
  const latestTables = useRef(tablesOf)
  latestTables.current = tablesOf
  const latestSources = useRef(sources)
  latestSources.current = sources
  const read = useCallback(() => {
    const from = latestSources.current
    if (!from) return
    const reads = wanted.current.flatMap((member) => {
      if (asked.current.has(member.key)) return []
      const pdf = from.pdf(member.documentId)
      const content = pdf && typeof pdf !== 'string' ? pdf.contentOf(member.pageId) : null
      if (!content) return []
      asked.current.add(member.key)
      return [
        pageRuns(member, content).then(
          (runs) =>
            [
              member.key,
              stitchAsidesOf(
                member,
                textPhrases(runs),
                latestTables.current(member.documentId, member.pageId),
              ),
            ] as const,
          () => null,
        ),
      ]
    })
    if (!reads.length) return
    void Promise.all(reads).then((found) => {
      const some = found.flatMap((each) => (each && each[1].length ? [each] : []))
      if (some.length) setKnown((before) => new Map([...before, ...some]))
    })
  }, [])
  // A reader opens later than it is asked for.
  useEffect(() => {
    if (!sources) return
    read()
    return sources.subscribe(read)
  }, [sources, read])
  const asides = useMemo(
    () =>
      (member: StitchMember): readonly PdfBox[] =>
        known.get(member.key) ?? [],
    [known],
  )
  const want = useCallback(
    (members: readonly StitchMember[]) => {
      wanted.current = members
      read()
    },
    [read],
  )
  return { asides, want }
}
