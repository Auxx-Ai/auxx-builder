/**
 * Design bodies of the library store checked on demand (`library-store.ts`): a read or write of
 * whole documents starts from the parse without design bodies, and each stored design is checked
 * when its body is first read, through the repository's `checked` revision cache, or written back
 * as stored when nobody read it. A design of an older supported schema too (LDU): only reading its
 * body upgrades it, and the write that read it (opening it) stores it upgraded.
 */
import { isPlainObject as plainObject } from '../model/validation'
import { countLibrary } from './library-stats'
import type {
  CheckedDocument,
  LibraryCollection,
  StoredDesignCodec,
  StoredEntry,
} from './library-store'

/**
 * What a repository has checked after it wrote `collection`: what it checked before for every
 * document the write left as it was, and each design the write put, which was validated on its way
 * in (`save`, a rename, a cloud copy), as the save path kept them before. A set, template or guide
 * the write put is checked again by the next read, as before.
 */
export function checkedAfterWrite(
  collection: LibraryCollection,
  before: ReadonlyMap<string, CheckedDocument>,
  codec: StoredDesignCodec | null,
): Map<string, CheckedDocument> {
  const checked = new Map<string, CheckedDocument>()
  for (const [id, entry] of Object.entries(collection.documents)) {
    // A design body nobody asked for is still as stored, unchecked: it stays unchecked.
    if (lazyDesigns.get(entry)?.resolved === false) continue
    const kept = before.get(id)
    if (kept && kept.kind === entry.kind && kept.document === entry.document) checked.set(id, kept)
    else if (entry.kind === 'design' && codec)
      checked.set(id, {
        kind: 'design',
        stored: entry.document,
        revision: codec.revision(id, entry.document),
        document: entry.document,
      })
  }
  return checked
}

/**
 * Design bodies checked on demand: the stored design an entry of a lazy collection
 * (`deferDesignBodies`) still holds as stored, and whether it was asked for since.
 */
interface LazyDesign {
  stored: unknown
  resolved: boolean
}
const lazyDesigns = new WeakMap<object, LazyDesign>()

const dataProperty = (entry: object, value: unknown) =>
  Object.defineProperty(entry, 'document', {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  })

/**
 * The checked design of `stored`, the body of design entry `id`: the one checked before when its
 * stored value is the same object or at the same revision, else `codec.parse` (counted as a
 * design body parse), which `checked` then keeps for the next read.
 */
export function checkedDesignBody(
  id: string,
  stored: unknown,
  trashed: boolean,
  codec: StoredDesignCodec,
  checked: () => Map<string, CheckedDocument>,
): unknown {
  const kept = checked().get(id)
  const revision = codec.revision(id, stored)
  if (
    kept?.kind === 'design' &&
    (kept.stored === stored || (revision !== null && kept.revision === revision))
  )
    return kept.document
  countLibrary('designBodyParses')
  const label = plainObject(stored) && typeof stored.name === 'string' ? stored.name : id
  const document = codec.parse(id, stored, trashed, label)
  checked().set(id, {
    kind: 'design',
    stored,
    revision: codec.revision(id, document),
    document,
  })
  return document
}

/**
 * Makes every design entry of `collection` (a parse without design bodies, this call's own copy)
 * that still holds its stored body check that body when its `document` is first read
 * (`checkedDesignBody`), so a write or a read checks only the designs it reads, never every stored
 * design (a library of 58 designs took 30 s per page load). A design that fails its check fails
 * where it is read, as opening it does. Assigning `document` replaces the body unchecked.
 */
export function deferDesignBodies(
  collection: LibraryCollection,
  codec: StoredDesignCodec,
  checked: () => Map<string, CheckedDocument>,
): LibraryCollection {
  for (const [id, entry] of Object.entries(collection.documents)) {
    if (entry.kind !== 'design') continue
    const known = checked().get(id)
    if (known?.kind === 'design' && known.document === entry.document) continue
    const state: LazyDesign = { stored: entry.document, resolved: false }
    lazyDesigns.set(entry, state)
    Object.defineProperty(entry, 'document', {
      enumerable: true,
      configurable: true,
      get() {
        const document = checkedDesignBody(id, state.stored, entry.trashed, codec, checked)
        state.resolved = true
        dataProperty(entry, document)
        return document
      },
      set(value: unknown) {
        state.resolved = true
        dataProperty(entry, value)
      },
    })
  }
  return collection
}

/**
 * An entry's document without checking it: a design body not read yet (`deferDesignBodies`) as
 * stored, unvalidated, else the entry's document. For readers of a few fields that treat the body
 * as unknown (a listing's metadata), so they do not check every stored design.
 */
export function uncheckedDocument(entry: StoredEntry): unknown {
  const lazy = lazyDesigns.get(entry)
  return lazy && !lazy.resolved ? lazy.stored : entry.document
}

/**
 * Puts back, as stored, the design bodies of `collection` nobody read (`deferDesignBodies`), so a
 * write stores them unchanged and never checks them.
 */
export function storedDesignBodies(collection: LibraryCollection): void {
  for (const entry of Object.values(collection.documents)) {
    const state = lazyDesigns.get(entry)
    if (state && !state.resolved) dataProperty(entry, state.stored)
  }
}

/**
 * The revision of an entry's document. A design body not read yet (`deferDesignBodies`) is not
 * checked for it: a conflict check compares the revision the stored design names, which its check
 * and upgrade never change.
 */
export function revisionOf(entry: StoredEntry): string {
  const lazy = lazyDesigns.get(entry)
  if (lazy && !lazy.resolved)
    return (plainObject(lazy.stored) ? lazy.stored.revisionId : undefined) as string
  return entry.document.revisionId
}
