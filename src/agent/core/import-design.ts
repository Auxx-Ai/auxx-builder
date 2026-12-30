/**
 * `import_design`: what the cloud MCP's workspace tool and the app's own tool share. The bytes come
 * as `path` (an absolute path the desktop app reads on its computer) or `data` (base64), exactly
 * one of them; `data` is bounded by the bytes a relayed call may carry
 * (`AGENT_LIMITS.maxRelayedImageBytes`). The import itself, its checks and its reasons are the
 * app's (`src/app/agent-import-design.ts`). Imports only the agent policy.
 */
import { AGENT_LIMITS } from '../../config/agent-policy'

export const IMPORT_DESIGN_TOOL = 'import_design'

/** The most bytes `data` may decode to. */
export const IMPORT_DESIGN_MAX_DATA_BYTES = AGENT_LIMITS.maxRelayedImageBytes

/** `IMPORT_DESIGN_MAX_DATA_BYTES` in whole megabytes, as descriptions name it. */
export const IMPORT_DESIGN_MAX_DATA_MB = Math.round(IMPORT_DESIGN_MAX_DATA_BYTES / (1024 * 1024))

/** The longest `data` text: base64 of the largest file, with room for line breaks. */
export const IMPORT_DESIGN_MAX_DATA_CHARS =
  Math.ceil(IMPORT_DESIGN_MAX_DATA_BYTES / 3) * 4 + 1024 * 1024

/** A `path` sent where no desktop app reads it. */
export const IMPORT_DESIGN_PATH_NEEDS_DESKTOP =
  'path needs the desktop app on that computer; send data instead (the file as base64).'

export const IMPORT_DESIGN_ONE_SOURCE = 'Give exactly one of path and data.'

const megabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`

/** The refusal for an input that names neither or both of `path` and `data`, else null. */
export function importDesignSourceRefusal(input: {
  path?: unknown
  data?: unknown
}): string | null {
  const given = (value: unknown) => typeof value === 'string' && value.trim() !== ''
  return given(input.path) === given(input.data) ? IMPORT_DESIGN_ONE_SOURCE : null
}

/**
 * `data`'s bytes, or the refusal: text that is not base64 (line breaks and spaces are ignored), or
 * bytes over `IMPORT_DESIGN_MAX_DATA_BYTES`.
 */
export function decodeImportData(
  data: string,
  maxBytes = IMPORT_DESIGN_MAX_DATA_BYTES,
): { bytes: Uint8Array } | { refusal: string } {
  const text = data.replace(/\s+/g, '')
  if (!text || text.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text))
    return {
      refusal: 'data is not base64: send the .auxx file’s bytes as base64.',
    }
  if (Math.floor((text.length * 3) / 4) - (text.match(/=+$/)?.[0].length ?? 0) > maxBytes)
    return {
      refusal: `data is larger than ${megabytes(maxBytes)}; give path to the desktop app on that computer instead.`,
    }
  let binary: string
  try {
    binary = atob(text)
  } catch {
    return {
      refusal: 'data is not base64: send the .auxx file’s bytes as base64.',
    }
  }
  const bytes = new Uint8Array(binary.length)
  for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at)
  return { bytes }
}
