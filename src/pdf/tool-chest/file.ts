/**
 * The Tool Chest file (`.auxxtools`; brief decision 9): tool sets shared between browsers. A JSON
 * document `{ format: "auxx-pdf-tools", version: 1, sets, assets }`; `assets` carries the files the
 * tools' stamps and images name (base64, keyed by their SHA-256 id) so a tool set stamps the same
 * pictures in another browser. Import checks every set (atomically: one invalid set refuses the
 * file) and drops a file whose bytes do not match its id.
 *
 * The file's version follows the Tool Chest's shape (version 9: the chest's version 7). The current
 * version is the oldest one read (`TOOLS_FILE_CHAIN`): a file of an older or newer version is
 * refused whole.
 */
import { sha256Hex } from '../import'
import { stampPicture } from '../model/stamp'
import { toolAssetIds } from './from-pdf'
import { createUpgradeChain, UpgradeRefusal } from '../../upgrade-chain/chain'
import { type PdfChestTool, type PdfToolSet, toolSetErrors } from './model'

export const PDF_TOOLS_FILE_FORMAT = 'auxx-pdf-tools'
export const PDF_TOOLS_FILE_VERSION = 9
export const PDF_TOOLS_FILE_EXTENSION = '.auxxtools'
export const PDF_TOOLS_FILE_MIME = 'application/json'

export const TOOLS_FILE_REFUSALS = Object.freeze({
  notJson: 'This file is not an .auxxtools tool set.',
  version: 'This .auxxtools file was written by a newer version.',
  older: 'This .auxxtools file was written by an older version that is no longer supported.',
  invalid: 'This .auxxtools file holds an invalid tool set.',
  empty: 'This .auxxtools file holds no tool sets.',
})

/** A file a tool names, as the asset store keeps it. */
export interface PdfToolAsset {
  assetId: string
  bytes: Uint8Array
  mediaType: string
}

interface ToolsFileAsset {
  id: string
  mediaType: string
  data: string
}

interface ToolsFile {
  format: typeof PDF_TOOLS_FILE_FORMAT
  version: typeof PDF_TOOLS_FILE_VERSION
  sets: PdfToolSet[]
  assets: ToolsFileAsset[]
}

/** The file's upgrade chain: its current version is its oldest. */
export const TOOLS_FILE_CHAIN = createUpgradeChain({
  versionKey: 'version',
  baseline: PDF_TOOLS_FILE_VERSION,
  steps: [],
  noun: '.auxxtools file',
})

const toBase64 = (bytes: Uint8Array): string => {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

const fromBase64 = (data: string): Uint8Array | null => {
  try {
    const text = atob(data)
    const bytes = new Uint8Array(text.length)
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

/** The media type each file a tool names was saved with. */
function toolAssetMediaTypes(tools: readonly PdfChestTool[]): Map<string, string> {
  const types = new Map<string, string>()
  for (const tool of tools) {
    for (const markup of tool.markups) {
      if (markup.kind === 'image') types.set(markup.geometry.assetId, markup.geometry.mediaType)
      else if (markup.kind === 'stamp') {
        const picture = stampPicture(markup.geometry.source)
        if (picture) types.set(picture.assetId, picture.mediaType)
      }
    }
  }
  return types
}

/** A safe file name for a set: its name with characters file systems refuse replaced. */
export function toolsFileName(name: string): string {
  const base = name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Tool Chest'
  return `${base}${PDF_TOOLS_FILE_EXTENSION}`
}

/**
 * The `.auxxtools` text of `sets`, with the files their tools name read through `assetBytes`
 * (`session.assetBytes`); a missing file is left out (the markup draws as a placeholder there).
 */
export async function writeToolsFile(
  sets: readonly PdfToolSet[],
  assetBytes: (assetId: string) => Promise<Uint8Array | null>,
): Promise<string> {
  const tools = sets.flatMap((set) => set.tools)
  const types = toolAssetMediaTypes(tools)
  const assets: ToolsFileAsset[] = []
  for (const id of new Set(tools.flatMap(toolAssetIds))) {
    const bytes = await assetBytes(id).catch(() => null)
    if (bytes)
      assets.push({
        id,
        mediaType: types.get(id) ?? 'application/octet-stream',
        data: toBase64(bytes),
      })
  }
  const file: ToolsFile = {
    format: PDF_TOOLS_FILE_FORMAT,
    version: PDF_TOOLS_FILE_VERSION,
    sets: structuredClone([...sets]),
    assets,
  }
  return JSON.stringify(file)
}

/** A file read: its sets and files. */
export type ReadToolsFileResult =
  | { sets: PdfToolSet[]; assets: PdfToolAsset[] }
  | { refusal: string }

/** The sets and files of an `.auxxtools` text, or why it is refused (nothing is taken then). */
export async function readToolsFile(text: string): Promise<ReadToolsFileResult> {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { refusal: TOOLS_FILE_REFUSALS.notJson }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { refusal: TOOLS_FILE_REFUSALS.notJson }
  if ((value as { format?: unknown }).format !== PDF_TOOLS_FILE_FORMAT)
    return { refusal: TOOLS_FILE_REFUSALS.notJson }
  let file: Partial<ToolsFile>
  try {
    file = TOOLS_FILE_CHAIN.upgrade(value) as Partial<ToolsFile>
  } catch (error) {
    if (!(error instanceof UpgradeRefusal)) throw error
    return {
      refusal: error.reason === 'older' ? TOOLS_FILE_REFUSALS.older : TOOLS_FILE_REFUSALS.version,
    }
  }
  if (!Array.isArray(file.sets)) return { refusal: TOOLS_FILE_REFUSALS.invalid }
  if (!file.sets.length) return { refusal: TOOLS_FILE_REFUSALS.empty }
  if (file.sets.some((set) => toolSetErrors(set).length))
    return { refusal: TOOLS_FILE_REFUSALS.invalid }
  const assets: PdfToolAsset[] = []
  for (const asset of Array.isArray(file.assets) ? file.assets : []) {
    if (!asset || typeof asset.id !== 'string' || typeof asset.data !== 'string') continue
    const bytes = fromBase64(asset.data)
    if (!bytes || (await sha256Hex(bytes)) !== asset.id) continue
    assets.push({
      assetId: asset.id,
      bytes,
      mediaType: typeof asset.mediaType === 'string' ? asset.mediaType : 'application/octet-stream',
    })
  }
  return { sets: file.sets, assets }
}
