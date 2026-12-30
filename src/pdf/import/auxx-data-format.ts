/**
 * The Auxx data written into a saved PDF: a FlateDecode stream on the catalog key `/AuxxData`
 * holding the PDF document as JSON, so one PDF reopens with everything (takeoff, zones, groups,
 * columns, statuses, links, scales). Shared by the writer (`../export/auxx-data.ts`) and the reader
 * (`./auxx-data.ts`); no pdf-lib here.
 *
 * - Each annotation we write carries `/AuxxId` (the markup id) and `/NM`; a markup written as
 *   several annotations (a count's points) carries the same `/AuxxId` on each.
 * - `annotations` gives each written markup's `/NM` and the digest of what was written
 *   (`annotationDigest`): at open the same digest means the annotation is as we wrote it.
 * - Markup files (stamps, images, kept appearances) are streams named by the stream dictionary's
 *   `/AuxxAssets` (real references, so a rewrite that renumbers objects keeps them); `assets`
 *   repeats them as `"<n> 0 R"` text for reading the payload alone.
 * - Annotations written for something that is not a markup of its own (Include zones' polygons)
 *   carry `/AuxxDerived true`: not imported back with the Auxx data (their records are in it),
 *   never drawn in the drawing copy, taken off the pages by the next export.
 *
 * - A measurement's annotations also carry its condition (`/AuxxCondition`, the id, and
 *   `/AuxxConditionName`): an open that cannot use the payload (another app dropped it, a newer app
 *   wrote it, its pages no longer match) keeps the condition ids and names the missing conditions
 *   (`missing-conditions.ts`) instead of the kind's Default. Added in version 1: a reader that does
 *   not know the keys keeps them as unmodeled keys.
 *
 * The payload's `document` is the whole PDF document but its `source`: every record, so the takeoff
 * setup (conditions, condition folders, zone sets and their properties, zones, custom columns, the
 * Summary setup and views) travels with the markups.
 *
 * Versions: `auxxDataVersion` 1. An older version is upgraded when read; a newer one opens through
 * the PDF-4 import alone (D3.5).
 */
import { sha256Hex } from '../../persistence/asset-store'

export const AUXX_DATA_VERSION = 1
/** The catalog key. */
export const AUXX_DATA_KEY = 'AuxxData'
/** The stream dictionary's `/Type` (also the byte marker an open looks for). */
export const AUXX_DATA_TYPE = 'AuxxData'
/** The stream dictionary's dictionary of asset streams by asset id. */
export const AUXX_ASSETS_KEY = 'AuxxAssets'
/** An asset stream's media type. */
export const AUXX_MIME_KEY = 'AuxxMime'
/** The markup id on each annotation we write. */
export const AUXX_ID_KEY = 'AuxxId'
/** On annotations derived from records (zones as polygons): never imported back. */
export const AUXX_DERIVED_KEY = 'AuxxDerived'
/** A measurement's condition id on each of its annotations. */
export const AUXX_CONDITION_KEY = 'AuxxCondition'
/** A measurement's condition name on each of its annotations. */
export const AUXX_CONDITION_NAME_KEY = 'AuxxConditionName'

/** A written page, in the file's page order (the size of the unrotated page, points). */
export interface AuxxDataPage {
  pageId: string
  widthPt: number
  heightPt: number
  rotation: number
}

/** What `/AuxxData` holds (JSON). */
export interface AuxxDataPayload {
  auxxDataVersion: number
  /** The app version that wrote it. */
  app: string
  pdfSchemaVersion: number
  /** The PDF document without `source` (the file it is in is the source). */
  document: Record<string, unknown>
  /** Each written markup: its annotation's `/NM` and the digest of its annotations. */
  annotations: Record<string, { nm: string; digest: string }>
  /** The written pages in file order. */
  pages: AuxxDataPage[]
  /** Asset streams by asset id, as `"<n> 0 R"` (the stream dictionary's `/AuxxAssets` is read). */
  assets: Record<string, string>
  /**
   * Earlier page versions (slip sheets): their pages written as one PDF asset (`pageVersionsAsset`),
   * in this order. Absent without versions.
   */
  pageVersions?: AuxxDataPage[]
  pageVersionsAsset?: string
}

/** Keys left out of the digest: added by apps that tag files without changing the markup. */
const DIGEST_SKIPPED = new Set(['StructParent'])

const REFERENCE = /\b\d+\s+\d+\s+R\b/g

/**
 * The canonical text of a markup's annotations for its digest: each annotation's keys (sorted, as
 * serialized by pdf-lib's `toString()`), references written as `R` so renumbered objects compare
 * equal, whitespace runs as one space; annotations in the order given.
 */
export function annotationDigestText(annotations: readonly Record<string, string>[]): string {
  return annotations
    .map((serialized) =>
      Object.keys(serialized)
        .filter((key) => !DIGEST_SKIPPED.has(key))
        .sort()
        .map((key) => `/${key} ${serialized[key].replace(REFERENCE, 'R').replace(/\s+/g, ' ')}`)
        .join('\n'),
    )
    .join('\n--\n')
}

/** SHA-256 hex of `annotationDigestText`. */
export async function annotationDigest(
  annotations: readonly Record<string, string>[],
): Promise<string> {
  return sha256Hex(new TextEncoder().encode(annotationDigestText(annotations)))
}

const MARKER = new TextEncoder().encode(`/${AUXX_DATA_TYPE}`)

/**
 * Whether the bytes mention `/AuxxData` (the stream's `/Type`, never inside a compressed object
 * stream): a quick test before the annotations are read at open. A false positive costs a read.
 */
export function hasAuxxDataMarker(bytes: Uint8Array): boolean {
  const first = MARKER[0]
  let at = bytes.indexOf(first)
  while (at >= 0 && at + MARKER.length <= bytes.length) {
    let match = true
    for (let i = 1; i < MARKER.length; i++)
      if (bytes[at + i] !== MARKER[i]) {
        match = false
        break
      }
    if (match) return true
    at = bytes.indexOf(first, at + 1)
  }
  return false
}

/** The media type of an asset's bytes from their first bytes (PDF, PNG, JPEG), else binary. */
export function assetMime(bytes: Uint8Array): string {
  const starts = (...sig: number[]) => sig.every((byte, i) => bytes[i] === byte)
  if (starts(0x25, 0x50, 0x44, 0x46)) return 'application/pdf'
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png'
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
  return 'application/octet-stream'
}
