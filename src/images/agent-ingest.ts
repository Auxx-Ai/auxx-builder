/**
 * The image ingest of agent tools, shared by the PDF tools (`place_image`, `import_images`,
 * `image-tools.ts`) and the builder's photo camera tools (`place_photo_camera`,
 * `import_photo_cameras`): one source of data, a path in a granted folder, a URL the server fetched
 * (`blob`) or a stored asset, each read and checked here and imported through `importImageFile` as
 * a drop is. Moved out of `src/pdf/agent/image-tools.ts` unchanged so there is one ingest, not two;
 * in `src/images` because the design app imports nothing of `src/pdf`.
 */
import { z } from 'zod'
import { AGENT_LIMITS } from '../config/agent-policy'
import { APP_NAME, fullAppText, PDF_ONLY } from '../config/app-edition'
import { imageFileBaseName } from './file-name'
import type { PdfImageInput } from './image-file'
import { type ImportedImage, importImageFile, type PdfImageCodec } from './import-image'

/**
 * What the ingest needs of a host's services (`PdfAgentServices` of the PDF app, the builder's
 * `DesignPhotoPort`): the asset store, the codec, paths in granted folders and the cloud.
 */
export interface AgentImageServices {
  /** Stores a file in the asset store; its id (SHA-256 hex). */
  putAsset(bytes: Uint8Array, mime: string): Promise<string>
  /** Decoding and encoding for `importImageFile`; absent: PNG and upright JPEG only. */
  imageCodec?(): PdfImageCodec
  /** An image at an absolute path inside a granted folder (desktop); absent: paths refused. */
  readImagePath?(path: string): Promise<{ fileName: string; bytes: Uint8Array; modifiedAt: string }>
  /** The image files directly in a granted folder; absent with `readImagePath`. */
  listImageFolder?(
    folder: string,
  ): Promise<{ path: string; fileName: string; modifiedAt: string; size: number }[]>
  /** A stored file's bytes by asset id. */
  assetBytes?(assetId: string): Promise<Uint8Array | null>
  /** An image the Auxx cloud fetched for this call and stored in workspace `orgId`'s blobs. */
  cloudImage?(ref: { orgId: string; sha256: string }): Promise<Uint8Array | null>
}

/** The bytes of base64 `data` (a `data:` URL is fine), or null when it is not base64. */
export function base64Bytes(data: string): Uint8Array | null {
  const text = data.replace(/^data:[^;,]+;base64,/, '').replace(/\s+/g, '')
  if (!text || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null
  try {
    const binary = atob(text)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

export const SHA256 = /^[0-9a-f]{64}$/

/** The asset id a dry run's markups name (nothing is stored). */
export const DRY_RUN_ASSET = '0'.repeat(64)

export const NO_PATHS_TEXT = `Image paths are read only by the ${APP_NAME} desktop app, inside the folders the user granted in Settings › AI agents › Folders agents may read. Here, pass the image as data (base64)${fullAppText(' or a url')}.`

export const NO_URLS_TEXT =
  (PDF_ONLY
    ? 'This app does not fetch a url.'
    : 'A url is fetched by the Auxx cloud before the call reaches the app; this connection does not go through it.') +
  ' Pass the image as data (base64), or a path in a granted folder on the desktop app.'

/** A codec for hosts that lend none: PNG and upright JPEG pass, anything to convert is refused. */
const NO_CODEC: PdfImageCodec = {
  encodeImage: async () => {
    throw new Error(
      `converting this image needs the ${APP_NAME} app; pass a PNG or an upright JPEG.`,
    )
  },
  rasterizeSvg: async () => {
    throw new Error(`drawing an SVG needs the ${APP_NAME} app.`)
  },
}

/** A file of the workspace's blobs the Auxx cloud fetched for this call (`server/agent/image-urls.ts`). */
export const blobRef = z
  .strictObject({
    orgId: z.string().min(1).max(200),
    sha256: z.string().regex(SHA256, 'A blob is named by its SHA-256, 64 lowercase hex digits.'),
  })
  .describe('Set by the Auxx cloud for an image it fetched from a url; agents pass url instead')

export const hexSha256 = async (bytes: Uint8Array): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * The bytes of a fetched image the server stored (`blob`), downloaded by the host and checked: at
 * most `AGENT_LIMITS.maxImageFileBytes`, and hashing to the SHA-256 the call names; else the reason.
 */
export async function cloudImageBytes(
  services: AgentImageServices,
  ref: { orgId: string; sha256: string },
): Promise<Uint8Array | string> {
  if (!services.cloudImage)
    return 'This image was fetched by the Auxx cloud, and this app cannot download it (it is not signed in to that workspace). Pass the image as data, or a path in a granted folder on the desktop app.'
  let bytes: Uint8Array | null
  try {
    bytes = await services.cloudImage(ref)
  } catch (error) {
    return `The fetched image could not be downloaded: ${error instanceof Error ? error.message : String(error)}`
  }
  if (!bytes) return 'The fetched image is no longer stored; fetch it again with url.'
  if (bytes.byteLength > AGENT_LIMITS.maxImageFileBytes)
    return `The image is over ${Math.round(AGENT_LIMITS.maxImageFileBytes / (1024 * 1024))} MB.`
  if ((await hexSha256(bytes)) !== ref.sha256) return 'The fetched image did not arrive intact.'
  return bytes
}

export const codecOf = (services: AgentImageServices): PdfImageCodec =>
  services.imageCodec?.() ?? NO_CODEC

/** A file as read for an import: its name, bytes and when it was made or last changed. */
export interface ImageSourceFile {
  name: string
  bytes: Uint8Array
  /** ISO 8601: the photo's EXIF date when it has one, else the file's time; null: unknown. */
  date: string | null
}

/**
 * The capture date a photo states: the earliest EXIF-style date (`YYYY:MM:DD HH:MM:SS`) in its
 * first 256 KB (JPEG and HEIC both keep EXIF as text there), or null.
 */
export function photoDate(bytes: Uint8Array): string | null {
  const head = bytes.subarray(0, 256 * 1024)
  let text = ''
  for (let at = 0; at < head.length; at += 0x8000)
    text += String.fromCharCode(...head.subarray(at, at + 0x8000))
  let earliest: string | null = null
  for (const match of text.matchAll(/(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/g)) {
    const [, y, mo, d, h, mi, s] = match
    if (Number(y) < 1900 || Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1) continue
    const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}`
    if (!earliest || iso < earliest) earliest = iso
  }
  return earliest
}

/** An image imported and stored, ready to place. */
export interface StoredAgentImage {
  file: string
  image: PdfImageInput
  imported: ImportedImage | null
}

/** Imports `file` as a drop does and stores it; a refusal (its reason) when it is no image read. */
export async function storeAgentImage(
  services: AgentImageServices,
  file: ImageSourceFile,
  store = true,
): Promise<StoredAgentImage | { file: string; reason: string }> {
  const imported = await importImageFile(file.bytes, file.name, codecOf(services))
  if (imported.status === 'refused') return { file: file.name, reason: imported.message }
  const { image } = imported
  const fileName = imageFileBaseName(file.name)
  // A dry run stores nothing: its markups name a stand-in id, never saved.
  const assetId = store ? await services.putAsset(image.bytes, image.mediaType) : DRY_RUN_ASSET
  return {
    file: file.name,
    imported: image,
    image: {
      assetId,
      mediaType: image.mediaType,
      pixelWidth: image.pixelWidth,
      pixelHeight: image.pixelHeight,
      sizeMm: image.sizeMm,
      ...(fileName ? { fileName } : {}),
    },
  }
}

export const sourceFields = {
  data: z.string().min(8).optional().describe('Base64 image (a data: URL is fine)'),
  path: z
    .string()
    .min(1)
    .max(4096)
    .optional()
    .describe('Absolute path on the device, inside a folder the user granted to agents'),
  url: z.string().min(1).max(4096).optional().describe('An http(s) address, fetched by the server'),
  blob: blobRef.optional(),
  assetId: z
    .string()
    .regex(SHA256, 'An asset id is the SHA-256 of the file, 64 lowercase hex digits.')
    .optional()
    .describe('An image already in this document (find_assets)'),
  fileName: z
    .string()
    .min(1)
    .max(1000)
    .optional()
    .describe('The file name to keep on the markup (default: from the path or url)'),
}

/** The one source given, or why not. */
export function oneSource(input: {
  data?: string
  path?: string
  url?: string
  assetId?: string
  blob?: { orgId: string; sha256: string }
}) {
  const given = (['data', 'path', 'url', 'assetId', 'blob'] as const).filter(
    (key) => input[key] !== undefined,
  )
  return given.length === 1 ? given[0] : null
}

/**
 * The bytes of a `data`, `path` or `blob` source (a `url` arrives as `blob` or `data`, `server/agent/
 * image-urls.ts`).
 */
export async function readSource(
  services: AgentImageServices,
  source: 'data' | 'path' | 'url' | 'blob',
  input: {
    data?: string
    path?: string
    fileName?: string
    blob?: { orgId: string; sha256: string }
  },
): Promise<ImageSourceFile | string> {
  if (source === 'url') return NO_URLS_TEXT
  if (source === 'blob') {
    const bytes = await cloudImageBytes(services, input.blob!)
    if (typeof bytes === 'string') return bytes
    return { name: input.fileName ?? '', bytes, date: photoDate(bytes) }
  }
  if (source === 'data') {
    const bytes = base64Bytes(input.data!)
    if (!bytes) return 'The image is not base64.'
    return { name: input.fileName ?? '', bytes, date: photoDate(bytes) }
  }
  if (!services.readImagePath) return NO_PATHS_TEXT
  try {
    const read = await services.readImagePath(input.path!)
    return {
      name: input.fileName ?? read.fileName,
      bytes: read.bytes,
      date: photoDate(read.bytes) ?? read.modifiedAt,
    }
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

/** The files of one `folder`, `paths` or `files` source, in the order read, and the refusals. */
export interface ReadImageSources {
  files: ImageSourceFile[]
  refused: { file: string; reason: string }[]
}

/**
 * Reads the images of an import (`import_images`, `import_photo_cameras`): every image directly in
 * a granted `folder` (at most `AGENT_LIMITS.maxImportImages`), the `paths` in granted folders, or
 * `files` given as data or as fetched blobs. A `urls` source arrives as `files` with `blob`s (the
 * server fetched them); one reaching the host is refused. Returns the refusal of the whole call as a
 * string.
 */
export async function readImageSources(
  services: AgentImageServices,
  input: {
    folder?: string
    paths?: readonly string[]
    urls?: readonly string[]
    files?: readonly {
      data?: string
      blob?: { orgId: string; sha256: string }
      fileName?: string
    }[]
  },
): Promise<ReadImageSources | string> {
  const sources = (['folder', 'paths', 'urls', 'files'] as const).filter(
    (key) => input[key] !== undefined,
  )
  if (sources.length !== 1) return 'Give one of folder, paths, urls or files.'
  if (input.urls) return NO_URLS_TEXT
  const refused: { file: string; reason: string }[] = []
  const files: ImageSourceFile[] = []
  if (input.files) {
    for (const [index, file] of input.files.entries()) {
      const named = file.fileName ?? `#${index}`
      if ((file.data === undefined) === (file.blob === undefined)) {
        refused.push({ file: named, reason: 'Give each file data (base64).' })
        continue
      }
      const read = await readSource(services, file.blob ? 'blob' : 'data', file)
      if (typeof read === 'string')
        refused.push({ file: named, reason: file.blob ? read : 'Not base64.' })
      else files.push(read)
    }
    return { files, refused }
  }
  if (!services.readImagePath || !services.listImageFolder) return NO_PATHS_TEXT
  let paths: readonly string[]
  if (input.folder) {
    try {
      paths = (await services.listImageFolder(input.folder)).map((entry) => entry.path)
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    if (!paths.length) return `There are no images in “${input.folder}”.`
    if (paths.length > AGENT_LIMITS.maxImportImages)
      return `“${input.folder}” has ${paths.length} images; at most ${AGENT_LIMITS.maxImportImages} per call: pass paths in batches.`
  } else paths = input.paths!
  for (const path of paths) {
    const file = await readSource(services, 'path', { path })
    if (typeof file === 'string') refused.push({ file: path, reason: file })
    else files.push(file)
  }
  return { files, refused }
}
