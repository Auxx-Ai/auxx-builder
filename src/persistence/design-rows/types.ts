/**
 * A design stored as rows: one head row, one row per top-level field other than `records`, and the
 * records of each collection in buckets of about `BUCKET_TARGET` by a stable hash of their id. Each
 * record keeps its place in its collection (`ord`), because rows read by key do not come back in
 * the collection's order. Every row a save writes carries that save's sequence number (`seq`), so a
 * reader that kept an older sequence reads only the rows written since.
 *
 * Rows are plain data, written to IndexedDB (`designRows`, key path `['designId', 'part',
 * 'slot']`) and to nothing else.
 */

/** Records per bucket the layout aims for (buckets of about 32). */
export const BUCKET_TARGET = 32

/** The `part` of the head row. */
export const HEAD_PART = 'head'
/** The `part` of a top-level field's row; its `slot` is the field name. */
export const FIELD_PART = 'field'

/** A row's key: `[designId, part, slot]`. */
export type DesignRowKey = readonly [designId: string, part: string, slot: string]

interface DesignRowBase {
  designId: string
  part: string
  slot: string
  /** The save that last wrote this row (`DesignHeadRow.seq` of that save). */
  seq: number
}

/** A collection of `records` as the head lists it, in the document's key order. */
export interface StoredCollection {
  name: string
  /** Bucket count, a power of two; bucket rows `0` to `buckets - 1` all exist (maybe empty). */
  buckets: number
}

/** The head row (`part` `head`, `slot` empty): order, layout and the save sequence. */
export interface DesignHeadRow extends DesignRowBase {
  part: typeof HEAD_PART
  slot: ''
  /** The document's top-level keys in order, `records` included at its place. */
  fields: string[]
  /** The record collections in `records`' key order. */
  collections: StoredCollection[]
  /**
   * Raised by every full write and every rebucketing: a reader whose kept generation differs
   * reads every row of the design again.
   */
  generation: number
}

/** One top-level field other than `records` (`part` `field`, `slot` the field name). */
export interface DesignFieldRow extends DesignRowBase {
  part: typeof FIELD_PART
  value: unknown
}

/** One bucket of a collection (`part` the collection name, `slot` the bucket index in decimal). */
export interface DesignBucketRow extends DesignRowBase {
  /** `[id, ord, record]`, in no particular order. */
  records: [id: string, ord: number, record: unknown][]
}

export type DesignRow = DesignHeadRow | DesignFieldRow | DesignBucketRow

/** The layout of one collection, as the storage keeps it between saves. */
export interface CollectionLayout {
  buckets: number
  /** Record ids in stored order (by `ord`). */
  order: string[]
  /** Each record's `ord`. */
  ord: Map<string, number>
  /** The `ord` the next added record takes (one past the largest ever given). */
  nextOrd: number
  /** Record ids per bucket index. */
  members: Map<number, Set<string>>
}

/**
 * What the storage keeps of a stored design between saves, to plan the next save without reading
 * it. Treated as immutable: a plan returns a new state, sharing the collections it did not touch.
 */
export interface DesignLayoutState {
  designId: string
  seq: number
  generation: number
  fields: string[]
  collections: ReadonlyMap<string, CollectionLayout>
}

/** A save's rows: put these, remove those keys, in one transaction with the library index. */
export interface DesignRowsWrite {
  put: DesignRow[]
  remove: DesignRowKey[]
  /** Counts for `library-stats` and the benchmark. */
  counts: { records: number; buckets: number; fields: number }
}

/**
 * How to save `after` over the stored `before`: only the rows that changed, or the whole design
 * (`reason` says why: no known base, unrelated documents, most records changed, another design).
 */
export type DesignSavePlan =
  | ({ kind: 'changes'; state: DesignLayoutState } & DesignRowsWrite)
  | { kind: 'full'; reason: string }

/** A refused read: a stored design whose rows do not make a whole document. */
export class DesignRowsError extends Error {}

/**
 * What changed between two documents of one design, record by record (the desktop journal,
 * PRS8): top-level fields set or removed, per collection the records put and removed, and the
 * new key order where it changed. Applying it to `before` (as JSON) gives `after`.
 */
export interface DesignRecordChanges {
  designId: string
  revisionId: unknown
  /** Top-level fields other than `records`, set to these values. */
  setFields: Record<string, unknown>
  removeFields: string[]
  /** The top-level key order, when it changed. */
  fieldOrder?: string[]
  /** Per collection; a collection absent from `after` is in `removeCollections`. */
  collections: Record<string, { put: Record<string, unknown>; remove: string[]; order?: string[] }>
  removeCollections: string[]
  /** `records`' key order, when it changed. */
  collectionOrder?: string[]
}

/** What the rows and the change journal read of a design by name; the rest is copied by key. */
export interface StoredDesign {
  readonly designId: string
  readonly revisionId: string
  readonly records: object
}
