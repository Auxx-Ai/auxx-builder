/**
 * Home's Timeline card (project Home; the overview's hero, under the tape stripe):
 * `projectTimeline` over the project's issues and register, and its estimates and their saved
 * revisions, whose bodies are read here for the drawings they priced (`SourceRevision`s), as the
 * sidebar's rows. Read only; an estimate revision's row opens its estimate.
 */
import { Calculator, FileStack, FileText } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { PDF_ONLY } from '../../config/app-edition'
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectLibraryEntry, ProjectRow } from '../project-workspace'
import { TreeRow } from '../components/tree-row'
import { Card, Empty, formatDate, ShowAll } from './parts'
import {
  pricedDocuments,
  projectTimeline,
  type TimelineBid,
  type TimelineEstimateRevision,
} from './timeline'

/** How many rows the card shows before Show all. */
const TIMELINE_ROWS = 6

/** The library call the timeline reads estimate bodies with (`LibraryStore`'s). */
interface TimelineLibrary {
  readEstimatorDocument(kind: 'estimate', id: string): Promise<unknown>
}

interface RevisionEntry {
  id: string
  trashed: boolean
  modifiedAt: string | null
  revisionOf?: { documentId: string; number: number; label?: string; savedAt?: string }
}

/** The bids and saved revisions of `estimates`, their bodies read for what they priced. */
function useTimelineSources(
  library: TimelineLibrary | null,
  estimates: readonly ProjectRow[],
  entries: readonly ProjectLibraryEntry[],
): { bids: TimelineBid[]; revisions: TimelineEstimateRevision[] } {
  const names = useMemo(() => new Map(estimates.map((row) => [row.id, row.name])), [estimates])
  const revisionEntries = useMemo(
    () =>
      (entries as readonly RevisionEntry[]).filter(
        (entry) => !entry.trashed && !!entry.revisionOf && names.has(entry.revisionOf.documentId),
      ),
    [entries, names],
  )
  const key = [
    ...estimates.map((row) => `${row.id}@${row.modifiedAt ?? ''}`),
    ...revisionEntries.map((entry) => entry.id),
  ].join(',')
  const [priced, setPriced] = useState<ReadonlyMap<string, ReadonlySet<string>>>(new Map())
  useEffect(() => {
    if (!library || !key) return
    let current = true
    const ids = key.split(',').map((part) => part.split('@')[0])
    void Promise.all(
      ids.map(async (id) => {
        const body = await library.readEstimatorDocument('estimate', id).catch(() => null)
        return [id, new Set(pricedDocuments(body))] as const
      }),
    ).then((rows) => current && setPriced(new Map(rows)))
    return () => {
      current = false
    }
  }, [library, key])
  return useMemo(() => {
    const none: ReadonlySet<string> = new Set()
    const revisions = revisionEntries.map((entry) => {
      const of = entry.revisionOf as NonNullable<RevisionEntry['revisionOf']>
      return {
        id: entry.id,
        of: of.documentId,
        ofName: names.get(of.documentId) ?? 'Estimate',
        number: of.number,
        ...(of.label && { label: of.label }),
        ...((of.savedAt ?? entry.modifiedAt) && { savedAt: of.savedAt ?? entry.modifiedAt ?? '' }),
        priced: priced.get(entry.id) ?? none,
      }
    })
    const bids = estimates.map((row) => {
      const all = new Set(priced.get(row.id) ?? none)
      for (const revision of revisions)
        if (revision.of === row.id) for (const id of revision.priced) all.add(id)
      return { id: row.id, name: row.name, priced: all }
    })
    return { bids, revisions }
  }, [estimates, revisionEntries, names, priced])
}

export function TimelineCard({
  project,
  library,
  estimates,
  entries,
  onOpenEstimate,
  className,
}: {
  project: ProjectDocument
  library: TimelineLibrary | null
  estimates: readonly ProjectRow[]
  entries: readonly ProjectLibraryEntry[]
  onOpenEstimate: (id: string) => void
  className?: string
}) {
  const { bids, revisions } = useTimelineSources(library, estimates, entries)
  const rows = useMemo(() => projectTimeline(project, bids, revisions), [project, bids, revisions])
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, TIMELINE_ROWS)
  return (
    <Card title="Timeline" stripe className={className}>
      {!rows.length && (
        <Empty>No drawing issues{PDF_ONLY ? '' : ' or estimate revisions'} yet.</Empty>
      )}
      <div className="flex flex-col" data-project-timeline>
        {shown.map((row) => {
          const Icon =
            row.kind === 'issue' ? FileStack : row.kind === 'sheet' ? FileText : Calculator
          return (
            <TreeRow
              key={`${row.kind}:${row.id}`}
              compact
              connector={false}
              icon={<Icon />}
              rowProps={{ 'data-project-timeline-row': row.kind }}
              ariaLabel={row.title}
              label={
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{row.title}</span>
                  {row.kind === 'issue' && (
                    <span className="truncate text-xs text-muted-foreground">
                      {row.documents} PDF{row.documents === 1 ? '' : 's'}
                      {row.revisions > 0 &&
                        ` · ${row.revisions} sheet revision${row.revisions === 1 ? '' : 's'}`}
                      {row.pricedIn.length > 0 && ` · Priced in ${row.pricedIn.join(', ')}`}
                      {row.notPricedIn.length > 0 && (
                        <span className="text-amber-700 dark:text-amber-400">
                          {` · Not yet priced in ${row.notPricedIn.join(', ')}`}
                        </span>
                      )}
                    </span>
                  )}
                  {row.kind === 'estimate' && row.issues.length > 0 && (
                    <span className="truncate text-xs text-muted-foreground">
                      Prices {row.issues.join(', ')}
                    </span>
                  )}
                </span>
              }
              secondary={formatDate(row.at)}
              onRowClick={
                row.kind === 'estimate' ? () => onOpenEstimate(row.estimateId) : undefined
              }
            />
          )
        })}
      </div>
      <ShowAll count={rows.length} limit={TIMELINE_ROWS} all={all} onToggle={() => setAll(!all)} />
    </Card>
  )
}
