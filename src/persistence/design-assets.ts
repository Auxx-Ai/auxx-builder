/**
 * Stored files a design names: the ids of every asset in the asset store that a record of the
 * design refers to. Each asset-bearing record kind reports here; the `.auxx` export and the store's
 * release scan read this one list.
 *
 * In `src/persistence` rather than `src/model` (P5-y): the PDF app's library dialog runs the
 * release scan after a permanent deletion, so this scan of stored designs is on the `/pdf` route,
 * which loads no building model module (`pnpm check:chunks`). The records it reads are declared
 * here.
 */

/** A stored file a record names. */
interface AssetRef {
  id: string
}
/** A family's image part (`ImagePart`). */
interface ImagePartAsset {
  kind: 'image'
  assetId: string
  name?: string
}
/** A CAD drawing in one view (`CadDrawingComponent`). */
interface CadDrawingAsset {
  type: 'cad'
  asset: AssetRef
  fileName: string
}
interface UnderlayAssets {
  asset: AssetRef
  source: { fileName: string; page?: number }
  cad?: { xrefs?: readonly { name: string; asset?: AssetRef }[] }
}
interface FamilyAssets {
  name: string
  parts?: readonly object[]
  meshes?: readonly { name: string; assetId: string; coarseAssetId?: string }[]
  revitSource?: { fileHash?: string }
}
interface LinkAsset {
  snapshotAssetId: string
  sourceName: string
}

/**
 * What this scan reads of a design: the records that name files. `DesignDocument` satisfies it; the
 * open code has no other name for these records.
 */
export interface AssetDesign {
  name: string
  records?: {
    links?: Record<string, LinkAsset>
    families?: Record<string, FamilyAssets>
    viewComponents?: Record<string, object>
    underlays?: Record<string, UnderlayAssets>
    photoCameras?: Record<string, { photo?: { assetId: string; fileName: string } }>
    materials?: Record<string, { name: string; appearance?: { textureAssetId?: string } }>
    imageTypes?: Record<string, { assetId: string; fileName: string }>
  }
  /** What IFC imports kept beside the records (`IfcImport.properties`, `baseline`). */
  ifcImports?: Record<
    string,
    { fileName: string; properties?: readonly string[]; baseline?: readonly string[] }
  >
  familyDocument?: {
    familyId: string
    published?: { package: { assetIds: readonly string[] } }
  }
}

/** The records of `document`. Without them the scan must fail: it would release files in use. */
function recordsOf(document: AssetDesign): NonNullable<AssetDesign['records']> {
  if (!document.records) throw new TypeError('A stored design has no records.')
  return document.records
}

/**
 * The design's links as saved, read through a narrow accessor: `records.links` arrives with the
 * links schema step (package `L1`), and a stored design from before it holds none.
 */
const linksOf = (document: AssetDesign): LinkAsset[] =>
  Object.values((recordsOf(document).links ?? {}) as Record<string, Partial<LinkAsset>>).flatMap(
    (link) =>
      typeof link?.snapshotAssetId === 'string' && link.snapshotAssetId
        ? [{ snapshotAssetId: link.snapshotAssetId, sourceName: link.sourceName ?? '' }]
        : [],
  )

/** The link snapshot assets the design's links name (DLK2), unique, in record order. */
export function linkSnapshotIdsOf(document: AssetDesign): string[] {
  return [...new Set(linksOf(document).map((link) => link.snapshotAssetId))]
}

/**
 * Unique asset ids (SHA-256 hex), in record order: the files its records name (with those of a
 * family document's published snapshot) and the snapshot assets of its links (DLK2, DLK6). The files a snapshot names are inside the snapshot, so reading
 * them needs the snapshot's bytes: `linkedAssetIdsOf` adds them.
 */
export function assetIdsOf(document: AssetDesign): string[] {
  const ids = new Set(recordAssetIdsOf(document))
  for (const id of linkSnapshotIdsOf(document)) ids.add(id)
  return [...ids]
}

/**
 * The files a link snapshot names (DLK2): the record files of the source document as stored, of any
 * supported schema and unvalidated. Not the snapshots of its own links: links are overlays, so a
 * linked design's links are not drawn (Attachment links). Empty for anything that is not a design
 * document.
 */
export function snapshotAssetIdsIn(snapshot: unknown): string[] {
  if (typeof snapshot !== 'object' || snapshot === null) return []
  const records = (snapshot as { records?: unknown }).records
  if (typeof records !== 'object' || records === null) return []
  try {
    return recordAssetIdsOf(snapshot as AssetDesign).filter((id) => typeof id === 'string')
  } catch {
    // A record of an unexpected shape names nothing more.
    return []
  }
}

/**
 * `assetIdsOf` with the files each link snapshot names (DLK6): what the `.auxx` export bundles and
 * the release scan keeps. `read` gives a snapshot's parsed JSON, or null when it is missing or
 * unreadable (then it names nothing more).
 */
export async function linkedAssetIdsOf(
  document: AssetDesign,
  read: (snapshotAssetId: string) => Promise<unknown | null>,
): Promise<string[]> {
  const ids = new Set(assetIdsOf(document))
  for (const snapshotId of linkSnapshotIdsOf(document)) {
    const snapshot = await read(snapshotId).catch(() => null)
    for (const id of snapshotAssetIdsIn(snapshot)) ids.add(id)
  }
  return [...ids]
}

/**
 * The files attached to `underlay`'s xrefs (`cad.xrefs[].asset.id`), in list order. Read
 * defensively: a stored design the scan reads as saved may be of an older schema or unvalidated.
 */
function xrefAssetIdsOf(underlay: Pick<UnderlayAssets, 'cad'>): string[] {
  const xrefs = underlay.cad?.xrefs
  if (!Array.isArray(xrefs)) return []
  return xrefs.flatMap((xref) =>
    typeof xref?.asset?.id === 'string' && xref.asset.id ? [xref.asset.id] : [],
  )
}

/**
 * The image parts of every family's saved parts (title block logos): the `ImagePart`s whose
 * `assetId` is text. Read defensively, as `xrefAssetIdsOf`.
 */
function familyImagePartsOf(document: AssetDesign): { part: ImagePartAsset; family: string }[] {
  const found: { part: ImagePartAsset; family: string }[] = []
  for (const family of Object.values(recordsOf(document).families ?? {})) {
    const parts: unknown = family?.parts
    if (!Array.isArray(parts)) continue
    for (const part of parts as Partial<ImagePartAsset>[])
      if (part?.kind === 'image' && typeof part.assetId === 'string' && part.assetId)
        found.push({ part: part as ImagePartAsset, family: family.name })
  }
  return found
}

/**
 * The CAD drawings in one view (`cad` view components) whose asset id is text. Read defensively, as
 * `xrefAssetIdsOf`.
 */
function cadDrawingsOf(document: AssetDesign): CadDrawingAsset[] {
  const found: CadDrawingAsset[] = []
  for (const component of Object.values(recordsOf(document).viewComponents ?? {})) {
    const candidate = component as Partial<CadDrawingAsset> | undefined
    if (candidate?.type === 'cad' && typeof candidate.asset?.id === 'string' && candidate.asset.id)
      found.push(candidate as CadDrawingAsset)
  }
  return found
}

/** The files each IFC import names, and what they hold. Read defensively, as `xrefAssetIdsOf`. */
const ifcFilesOf = (document: AssetDesign): { id: string; name: string }[] =>
  Object.values(document.ifcImports ?? {}).flatMap((each) =>
    [
      { ids: each?.properties as unknown, holds: 'properties' },
      { ids: each?.baseline as unknown, holds: 'imported state' },
    ].flatMap(({ ids, holds }) =>
      Array.isArray(ids)
        ? (ids as unknown[]).flatMap((id) =>
            typeof id === 'string' && id ? [{ id, name: `${each.fileName} (${holds})` }] : [],
          )
        : [],
    ),
  )

/** The files the design's records name, without its links' snapshots. */
function recordAssetIdsOf(document: AssetDesign): string[] {
  const ids = new Set<string>()
  // A document from before schema 48 (a stored design the scan reads as saved) holds none.
  for (const underlay of Object.values(recordsOf(document).underlays ?? {})) {
    ids.add(underlay.asset.id)
    // Schema `CAD_XREFS_SCHEMA`: the files attached to a CAD underlay's xrefs, after its own
    // `.dwg`.
    for (const id of xrefAssetIdsOf(underlay)) ids.add(id)
  }
  // Schema 110: the photo of each photo camera.
  for (const camera of Object.values(recordsOf(document).photoCameras ?? {}))
    if (camera.photo) ids.add(camera.photo.assetId)
  // Schema `FAMILY_IMPROVEMENTS_SCHEMA`: imported meshes, their Coarse meshes, and the base-color
  // textures of their materials.
  for (const family of Object.values(recordsOf(document).families ?? {}))
    for (const mesh of family.meshes ?? []) {
      ids.add(mesh.assetId)
      if (mesh.coarseAssetId) ids.add(mesh.coarseAssetId)
    }
  for (const material of Object.values(recordsOf(document).materials ?? {}))
    if (material.appearance?.textureAssetId) ids.add(material.appearance.textureAssetId)
  // `RASTER_IMAGES_SCHEMA`: every image type's file, used or not, so undoing an image's deletion
  // always finds its file.
  for (const type of Object.values(recordsOf(document).imageTypes ?? {}))
    if (typeof type?.assetId === 'string' && type.assetId) ids.add(type.assetId)
  // The image parts of 2D families: title block logos and pictures.
  for (const { part } of familyImagePartsOf(document)) ids.add(part.assetId)
  // Design step `cad-drawings`: each CAD drawing's `.dwg` or CAD content asset (a CAD underlay's is
  // listed with the underlays).
  for (const drawing of cadDrawingsOf(document)) ids.add(drawing.asset.id)
  // Design steps `ifc-properties` and `ifc-import-baseline`: what each IFC import kept.
  for (const { id } of ifcFilesOf(document)) ids.add(id)
  // Schema `FAMILY_PACKAGES_SCHEMA`: the meshes and textures of a family document's published
  // snapshot, which may no longer be in its working family.
  const snapshotAssets = document.familyDocument?.published?.package.assetIds
  if (Array.isArray(snapshotAssets)) for (const id of snapshotAssets) ids.add(id)
  // A family document keeps its family's `.rfa` as an asset named by `revitSource`'s file hash.
  // Only there: in a design the hash fingerprints the file, whose bytes are not kept.
  const familyId = document.familyDocument?.familyId
  const kept = familyId
    ? recordsOf(document).families?.[familyId]?.revitSource?.fileHash
    : undefined
  // An asset id is SHA-256 hex (`isAssetId` in model/underlay, not imported: see the header).
  if (typeof kept === 'string' && /^[0-9a-f]{64}$/.test(kept)) ids.add(kept)
  return [...ids]
}

/**
 * What the user knows asset `id` by: the file name of the first record that names it (an
 * underlay's `source.fileName`, with the page of a PDF; a CAD underlay's xref by its name and the
 * host drawing's; an imported mesh's name; a material's texture; a CAD drawing's file name), or undefined when no record does. For
 * notices that name a file, such as an export that leaves one out.
 */
export function assetNameOf(document: AssetDesign, id: string): string | undefined {
  for (const underlay of Object.values(recordsOf(document).underlays ?? {}))
    if (underlay.asset.id === id) {
      const { fileName, page } = underlay.source
      return page === undefined ? fileName : `${fileName} (page ${page})`
    }
  // An xref's file: the xref's name with the host drawing's.
  for (const underlay of Object.values(recordsOf(document).underlays ?? {}))
    for (const xref of underlay.cad?.xrefs ?? [])
      if (xref.asset?.id === id) return `${xref.name} (xref of ${underlay.source.fileName})`
  for (const camera of Object.values(recordsOf(document).photoCameras ?? {}))
    if (camera.photo?.assetId === id) return camera.photo.fileName
  for (const family of Object.values(recordsOf(document).families ?? {}))
    for (const mesh of family.meshes ?? [])
      if (mesh.assetId === id || mesh.coarseAssetId === id) return mesh.name
  for (const material of Object.values(recordsOf(document).materials ?? {}))
    if (material.appearance?.textureAssetId === id) return `${material.name} texture`
  for (const type of Object.values(recordsOf(document).imageTypes ?? {}))
    if (type?.assetId === id) return type.fileName
  for (const { part, family } of familyImagePartsOf(document))
    if (part.assetId === id) return `${part.name || 'Image'} (${family})`
  for (const drawing of cadDrawingsOf(document))
    if (drawing.asset.id === id) return drawing.fileName
  for (const file of ifcFilesOf(document)) if (file.id === id) return file.name
  for (const link of linksOf(document))
    if (link.snapshotAssetId === id) return `${link.sourceName || 'Linked design'} (link)`
  return undefined
}
