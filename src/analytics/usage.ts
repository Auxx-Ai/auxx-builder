/**
 * The document, import and export events of product analytics, called where the work ends. A file's
 * name is read for its extension only and never sent; an unknown extension sends nothing.
 */
import { trackAnalyticsEvent } from './client'
import {
  type AnalyticsEvent,
  bucketCount,
  bucketFileSizeMB,
  EXPORT_FORMATS,
  type ExportFormat,
} from './contract'

type EventOf<N extends AnalyticsEvent['name']> = Extract<AnalyticsEvent, { name: N }>
export type UsageDocumentKind = EventOf<'document.created'>['kind']
export type UsageDocumentSource = EventOf<'document.created'>['source']
export type UsageImportFormat = EventOf<'import.completed'>['format']

/** A document a person made (not a sample, a copy or a cloud download). */
export function trackDocumentCreated(kind: UsageDocumentKind, source: UsageDocumentSource): void {
  trackAnalyticsEvent({ name: 'document.created', kind, source })
}

/** The export format of a file name, or null for one that is no export (settings, images of a list). */
export function exportFormatOf(fileName: string): ExportFormat | null {
  const extension = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase()
  return EXPORT_FORMATS.find((format) => format === extension) ?? null
}

/** A file handed to the person: every download goes through the platform's `saveFile`. */
export function trackFileSaved(fileName: string): void {
  const format = exportFormatOf(fileName)
  if (format) trackAnalyticsEvent({ name: 'export.completed', format })
}

const elapsed = (startedAt: number) =>
  Math.min(3_600_000, Math.max(0, Math.round(performance.now() - startedAt)))

/** An export that ended without a file; `startedAt` from `performance.now()`. */
export function trackExportFailed(format: ExportFormat, startedAt: number): void {
  trackAnalyticsEvent({
    name: 'export.failed',
    format,
    durationMs: elapsed(startedAt),
    errorCode: 'failed',
  })
}

export interface UsageImportCounts {
  imported: number
  skipped?: number
}

export interface UsageImport {
  /** A function where the counts are read from a result: its failure is never the import's. */
  done(counts: UsageImportCounts | (() => UsageImportCounts)): void
  failed(errorCode?: string): void
}

/** An import that starts now. The first of `done` and `failed` counts; a canceled one calls neither. */
export function startUsageImport(format: UsageImportFormat, bytes: number): UsageImport {
  const startedAt = performance.now()
  const fileSizeBucket = bucketFileSizeMB(bytes)
  let ended = false
  const end = (send: () => void) => {
    if (ended) return
    ended = true
    try {
      send()
    } catch {
      /* analytics never stops the app */
    }
  }
  return {
    done: (counts) =>
      end(() => {
        const { imported, skipped = 0 } = typeof counts === 'function' ? counts() : counts
        trackAnalyticsEvent({
          name: 'import.completed',
          format,
          fileSizeBucket,
          durationMs: elapsed(startedAt),
          importedBucket: bucketCount(imported),
          skippedBucket: bucketCount(skipped),
        })
      }),
    failed: (errorCode = 'failed') =>
      end(() =>
        trackAnalyticsEvent({
          name: 'import.failed',
          format,
          fileSizeBucket,
          durationMs: elapsed(startedAt),
          errorCode,
        }),
      ),
  }
}
