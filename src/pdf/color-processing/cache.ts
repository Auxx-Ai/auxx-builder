/**
 * The processed pictures of this page: an asset through a color mode, made once per
 * `processedAssetKey` and shared by the screen and the export, so both draw the same bytes. Kept in
 * memory, not in the asset store: the store is keyed by the bytes' own hash and releases what no
 * document names, and the processed picture is derived again from the asset and the mode whenever
 * it is missing.
 */
import { decodeBrowserPixels, rasterizeBrowserImage } from './browser-pixels'
import { isIdentityColors, type PdfPictureColors, processedAssetKey } from './colors'
import { type PictureAsset, type ProcessPictureOptions, processPictureAsset } from './process'

/** The most processed pictures kept; the oldest is let go first. */
const KEPT = 48

const processed = new Map<string, Promise<PictureAsset | null>>()

/**
 * `assetId` (read by `bytesOf`) through `colors`: the original when `colors` changes nothing, null
 * when the asset is missing. A picture that cannot be processed comes back as it is stored.
 */
export async function processedPicture(input: {
  assetId: string
  mediaType: string
  colors: PdfPictureColors | null | undefined
  bytesOf: (assetId: string) => Promise<Uint8Array | null>
  decodePixels?: ProcessPictureOptions['decodePixels']
  rasterizeImage?: ProcessPictureOptions['rasterizeImage']
}): Promise<PictureAsset | null> {
  const { assetId, mediaType, colors, bytesOf } = input
  if (!colors || isIdentityColors(colors)) {
    const bytes = await bytesOf(assetId)
    return bytes ? { bytes, mediaType } : null
  }
  const key = await processedAssetKey(assetId, colors)
  let picture = processed.get(key)
  if (picture) {
    // Most recently used last.
    processed.delete(key)
    processed.set(key, picture)
    return picture
  }
  picture = bytesOf(assetId).then(async (bytes) => {
    if (!bytes) return null
    const asset = { bytes, mediaType }
    return processPictureAsset(asset, colors, {
      decodePixels: input.decodePixels ?? decodeBrowserPixels,
      rasterizeImage: input.rasterizeImage ?? rasterizeBrowserImage,
    }).catch(() => asset)
  })
  processed.set(key, picture)
  // A missing asset may arrive later (an import, another tab): ask again next time.
  void picture.then((done) => {
    if (!done && processed.get(key) === picture) processed.delete(key)
  })
  while (processed.size > KEPT) processed.delete(processed.keys().next().value as string)
  return picture
}
