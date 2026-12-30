/**
 * The `app://` protocol (desktop app plan, D4): the renderer loads the desktop build from
 * `app://bundle/`, so absolute paths in the builder (`/models`, `/textures`, `/vendor`, the
 * geometry WASM, workers, the PDF.js worker) resolve against the build folder as they do against
 * the web host. Pure functions only, so they run under `node --test` without Electron.
 */
import { PDF_ONLY } from './app-edition.ts'
import { extname, isAbsolute, join, relative, sep } from 'node:path'

export const APP_SCHEME = 'app'
const APP_HOST = 'bundle'
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`
/** The renderer's HTML entry inside the build folder (`vite.desktop.config.ts`). */
const APP_ENTRY = PDF_ONLY ? 'pdf.html' : 'desktop.html'
export const APP_START_URL = `${APP_ORIGIN}/`

/**
 * The page's Content Security Policy, sent with every `app://` response. Nothing is loaded from
 * the network: every source is the app itself, `data:` or `blob:` URLs the app makes.
 *
 * - `wasm-unsafe-eval`: the geometry kernel, the relationship solvers, PDF.js and the texture
 *   transcoder compile WebAssembly.
 * - `blob:` scripts and workers: troika-three-text and three's KTX2 loader start their workers
 *   from blob URLs and load code into them from blob URLs.
 * - `unsafe-eval`: the Basis texture transcoder (`public/textures/basis/basis_transcoder.js`, an
 *   Emscripten embind build) creates functions with `new Function`, and troika rebuilds its
 *   worker functions the same way. Without it the Realistic textures never transcode. Remove it
 *   when both run without eval.
 * - `unsafe-inline` styles: React and the UI libraries write inline styles.
 */
/** The help center's clips play from the web app (`vite.desktop.config.ts`). */
const HELP_VIDEO_ORIGIN = 'https://builder.auxx.ai'

export const CONTENT_SECURITY_POLICY = contentSecurityPolicy(null)

/**
 * The policy with the cloud: the page opens its document room's WebSocket to the API (`wss://`, or
 * `ws://` for a local Worker) and shows a Google account's picture. Every other request to the API
 * goes through the main process (`cloud-ipc.ts`), so nothing else is added.
 */
export function contentSecurityPolicy(apiBase: string | null): string {
  const cloud = apiBase ? cloudSources(apiBase) : null
  return [
    "default-src 'self'",
    "script-src 'self' blob: 'unsafe-eval' 'wasm-unsafe-eval'",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${cloud ? ` ${cloud.images}` : ''}`,
    "font-src 'self' data:",
    `connect-src 'self' data: blob:${cloud ? ` ${cloud.socket}` : ''}`,
    `media-src 'self' data: blob: ${HELP_VIDEO_ORIGIN}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ')
}

function cloudSources(apiBase: string): { socket: string; images: string } {
  const url = new URL(apiBase)
  return {
    socket: `${url.protocol === 'https:' ? 'wss:' : 'ws:'}//${url.host}`,
    images: 'https://lh3.googleusercontent.com',
  }
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.ico': 'image/x-icon',
  '.ktx2': 'image/ktx2',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.onnx': 'application/octet-stream',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.pfb': 'application/octet-stream',
  '.bcmap': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8',
}

export function contentTypeFor(path: string): string {
  return CONTENT_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream'
}

/**
 * The bytes a `Range` header asks of a file of `size` bytes (both ends included), so a video can be
 * seeked: null serves the whole file (no header, several ranges or a form this does not read, as
 * RFC 9110 allows), `unsatisfiable` is a 416.
 */
export function byteRange(
  header: string | null,
  size: number,
): { start: number; end: number } | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '')
  if (!match || (!match[1] && !match[2])) return null
  // `-n`: the last n bytes.
  if (!match[1]) {
    const length = Math.min(Number(match[2]), size)
    return length > 0 ? { start: size - length, end: size - 1 } : 'unsatisfiable'
  }
  const start = Number(match[1])
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  if (match[2] && Number(match[2]) < start) return null
  return start < size ? { start, end } : 'unsatisfiable'
}

export type AppRequestTarget =
  /** A file of the build folder. */
  | { kind: 'file'; path: string }
  /**
   * A path with no file extension the build serves: a route of the single-page app
   * (`/design/<id>`, or a project's Sheets tab `/project/<pid>/pdf/sheets.<pid>`), served the entry
   * if no such file exists, as the web host's fallback to `index.html`.
   */
  | { kind: 'route'; path: string; entry: string }
  /** Not ours: another host, a malformed URL or a path outside the build folder. */
  | { kind: 'refused' }

/**
 * Maps an `app://` URL to a file under `root` (an absolute path). Never resolves outside `root`,
 * whatever the URL encodes.
 */
export function resolveAppRequest(url: string, root: string): AppRequestTarget {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { kind: 'refused' }
  }
  if (parsed.protocol !== `${APP_SCHEME}:` || parsed.host !== APP_HOST) return { kind: 'refused' }
  let pathname: string
  try {
    pathname = decodeURIComponent(parsed.pathname)
  } catch {
    return { kind: 'refused' }
  }
  if (pathname.includes('\0') || pathname.includes('\\')) return { kind: 'refused' }
  const entry = join(root, APP_ENTRY)
  if (pathname === '/' || pathname === '') return { kind: 'file', path: entry }
  const path = join(root, pathname)
  const inside = relative(root, path)
  if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    return { kind: 'refused' }
  }
  // A dot in an id (`sheets.<pid>`) is no file extension: only the build's own types are files.
  if (!Object.hasOwn(CONTENT_TYPES, extname(pathname).toLowerCase()))
    return { kind: 'route', path, entry }
  return { kind: 'file', path }
}
