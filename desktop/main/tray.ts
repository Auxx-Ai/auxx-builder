/**
 * The menu bar (macOS) and system tray (Windows) item of the app that keeps running after its last
 * window closes (headless document tools; `background.ts`): its menu (the open windows and recent
 * projects and documents, DW10, then Open Auxx Builder and Quit Auxx Builder), and its picture,
 * drawn here as a PNG so no image file has to ship: a garage (a roof over a door), black on
 * transparent as a macOS template image (the system tints it for the menu bar), mid grey with a
 * light edge elsewhere.
 *
 * Pure (`node:zlib` and types only), so `tray.test.ts` runs it without Electron; `main.ts` makes the `Tray`.
 */
import { APP_NAME } from './app-edition.ts'
import { deflateSync } from 'node:zlib'
import { type NativeMenuWindow, type NativeRecent, TRAY_RECENT_LIMIT } from './native-menus.ts'

/** The tray's tooltip. */
export const TRAY_TOOLTIP = APP_NAME

/** One item of the tray menu, as `Menu.buildFromTemplate` takes it. */
export type TrayMenuItem =
  | { label: string; click: () => void; accelerator?: string; type?: 'checkbox'; checked?: boolean }
  | { type: 'separator' }

/** What the tray menu lists besides its two commands (DW10; `native-menus.ts`'s state). */
export interface TrayMenuState {
  /** The open document windows, oldest first; `current` is checked. */
  readonly windows: readonly NativeMenuWindow[]
  /** Recent projects and documents, newest first (`recentItems`, at most `TRAY_RECENT_LIMIT`). */
  readonly recent: readonly NativeRecent[]
}

export interface TrayMenuActions {
  open(): void
  quit(): void
  /** Brings an open window forward (DW10). */
  focusWindow?(windowId: string): void
  /** Opens a recent project or document by DW2. */
  openRecent?(recent: NativeRecent): void
}

/**
 * The tray menu (DW10): the open windows (choosing one brings it forward), a separator, the five
 * most recent projects and documents, a separator, Open Auxx Builder, then Quit Auxx Builder.
 */
export function trayMenuTemplate(
  actions: TrayMenuActions,
  state: TrayMenuState = { windows: [], recent: [] },
): TrayMenuItem[] {
  const windows: TrayMenuItem[] = actions.focusWindow
    ? state.windows.map((window) => ({
        label: window.title,
        type: 'checkbox' as const,
        checked: window.current,
        click: () => actions.focusWindow?.(window.windowId),
      }))
    : []
  const recent: TrayMenuItem[] = actions.openRecent
    ? state.recent.slice(0, TRAY_RECENT_LIMIT).map((item) => ({
        label: item.name,
        click: () => actions.openRecent?.(item),
      }))
    : []
  const sections = [windows, recent].filter((section) => section.length)
  return [
    ...sections.flatMap((section) => [...section, { type: 'separator' as const }]),
    { label: `Open ${APP_NAME}`, click: actions.open },
    { type: 'separator' },
    { label: `Quit ${APP_NAME}`, click: actions.quit },
  ]
}

/** Whether a click on the item itself opens the app (Windows and Linux; macOS opens the menu). */
export const clickOpens = (platform: NodeJS.Platform): boolean => platform !== 'darwin'

type Point = readonly [number, number]

/** The glyph in a 16 × 16 box: a roof and the walls, with the door cut out. */
const OUTLINE: readonly Point[] = [
  [8, 1.5],
  [15, 7],
  [13.5, 7],
  [13.5, 14.5],
  [2.5, 14.5],
  [2.5, 7],
  [1, 7],
]
const DOOR: readonly Point[] = [
  [5, 8.5],
  [11, 8.5],
  [11, 14.5],
  [5, 14.5],
]

const inside = (polygon: readonly Point[], x: number, y: number): boolean => {
  let hit = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]!
    const [xj, yj] = polygon[j]!
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

/** The glyph's coverage at `size` × `size` pixels (0 to 1 each), 4 × 4 samples per pixel. */
export function glyphCoverage(size: number): Float32Array {
  const coverage = new Float32Array(size * size)
  const scale = 16 / size
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      let hits = 0
      for (let sy = 0; sy < 4; sy++)
        for (let sx = 0; sx < 4; sx++) {
          const x = (px + (sx + 0.5) / 4) * scale
          const y = (py + (sy + 0.5) / 4) * scale
          if (inside(OUTLINE, x, y) && !inside(DOOR, x, y)) hits++
        }
      coverage[py * size + px] = hits / 16
    }
  return coverage
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(new TextEncoder().encode(type), 4)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

/** An RGBA image as PNG bytes. */
export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header.set([8, 6, 0, 0, 0], 8)
  const rows = new Uint8Array(height * (width * 4 + 1))
  for (let y = 0; y < height; y++)
    rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1)
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', new Uint8Array(deflateSync(rows))),
    chunk('IEND', new Uint8Array()),
  ]
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/**
 * The tray picture at `size` pixels: black with coverage as alpha (a template image) on macOS,
 * mid grey elsewhere.
 */
export function trayIconPng(size: number, platform: NodeJS.Platform): Uint8Array {
  const coverage = glyphCoverage(size)
  const rgba = new Uint8Array(size * size * 4)
  const [r, g, b] = platform === 'darwin' ? [0, 0, 0] : [0x8a, 0x8f, 0x98]
  for (let i = 0; i < coverage.length; i++) {
    rgba.set([r, g, b, Math.round(coverage[i]! * 255)], i * 4)
  }
  return encodePng(size, size, rgba)
}
