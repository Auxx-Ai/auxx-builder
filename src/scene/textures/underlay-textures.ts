/**
 * Textures of underlay images: a cache from asset id to the decoded image. The blob is read through
 * an injected loader (the asset store's `get`; null = the file is missing), decoded with
 * `createImageBitmap` and uploaded as an sRGB texture with mipmaps. At most
 * `UNDERLAY.textureCacheCount` decoded images are kept: a 4096² texture with its mip chain is about
 * 90 MB.
 *
 * Who uses an image: a layer holds the id of every underlay it draws (`retain`, released when the
 * layer unmounts or its view is hidden). An image nobody holds stays cached until the limit needs
 * its place, the least recently used first, and its GPU texture is disposed then. An image a layer
 * holds is never dropped, so one view with more underlays than the limit shows the first ones and
 * leaves the others `deferred` (drawn as a frame, like a loading one) until a place is free. Paper
 * is the exception (`required`): a sheet viewport or a PDF raster must show every image it draws,
 * so its images load over the limit when nothing can be dropped, and the screen's wait instead.
 *
 * The cache logic (`createUnderlayTextureCache`) knows neither WebGL nor the asset store: the
 * loader, the decode step and the disposal are injected, so it is tested without a browser.
 */
import { createContext, useContext, useEffect, useSyncExternalStore } from 'react'
import { LinearFilter, LinearMipmapLinearFilter, SRGBColorSpace, Texture } from 'three'
import { UNDERLAY } from '../../config/underlay-policy'
import { readImageHeader } from '../../images/image-header'

/**
 * Reads the stored file of an asset id; null when the store has none (the file is missing). The
 * asset store's `get`.
 */
export type UnderlayAssetLoader = (id: string) => Promise<Blob | null>

/** The loader without a store: every file is missing. */
export const NO_UNDERLAY_ASSETS: UnderlayAssetLoader = () => Promise.resolve(null)

/**
 * The loader the underlay layers read their images through. The app provides the asset store's
 * `get` around the scene (`<UnderlayAssetsContext.Provider value={(id) => store.get(id)}>` around
 * `FoundationScene`; the canvas and its off-screen views inherit it). Keep the function's identity
 * stable: the texture cache belongs to it.
 */
export const UnderlayAssetsContext = createContext<UnderlayAssetLoader>(NO_UNDERLAY_ASSETS)

/** How the layers draw an underlay's image in 3D; a render option, never saved. */
export interface UnderlayDrawOptions {
  /** Keep the dark ink and leave the paper out (the sheet under takeoff in 3D). */
  inkOnly: boolean
}

/** Around a scene like `UnderlayAssetsContext`. Ordinary designs keep the image as it is. */
export const UnderlayDrawContext = createContext<UnderlayDrawOptions>({ inkOnly: false })

/**
 * What the cache knows of one asset id.
 *
 * - `loading`: the blob is being read or decoded.
 * - `ready`: the decoded image.
 * - `missing`: the store has no file for the id, or the file does not decode.
 * - `deferred`: not loaded, because the layers that draw now hold `capacity` other images; it
 *   loads when one of them is released.
 */
export type UnderlayTextureState<T> =
  | { status: 'loading' }
  | { status: 'ready'; texture: T }
  | { status: 'missing' }
  | { status: 'deferred' }

const LOADING = Object.freeze({ status: 'loading' }) satisfies UnderlayTextureState<never>
const MISSING = Object.freeze({ status: 'missing' }) satisfies UnderlayTextureState<never>
const DEFERRED = Object.freeze({ status: 'deferred' }) satisfies UnderlayTextureState<never>

export interface UnderlayTextureCacheOptions<T> {
  load: UnderlayAssetLoader
  /** Decodes a stored file; a rejection counts as a missing file. */
  decode: (blob: Blob) => Promise<T>
  /** Frees a decoded image the cache drops (the GPU texture). */
  dispose: (texture: T) => void
  /** Decoded images kept at most; `UNDERLAY.textureCacheCount` by default. */
  capacity?: number
}

export interface UnderlayTextureCache<T> {
  /**
   * The state of `id`: what its holders draw. An id nobody asked for yet reads `loading`. The
   * same object until the state changes (`useSyncExternalStore`).
   */
  state(id: string): UnderlayTextureState<T>
  /**
   * Holds `id` for a layer that draws it and loads it if needed; several holders share one read
   * and one decode. Returns the release. A held image is never dropped. `required` (paper) loads
   * the image even when every place is held, instead of deferring it.
   */
  retain(id: string, required?: boolean): () => void
  /**
   * Forgets what is known of `id` (a missing file that has been stored since, Replace file with
   * the same image) and reads it again if a layer holds it.
   */
  invalidate(id: string): void
  /** Calls `listener` after every state change; returns the unsubscribe. */
  subscribe(listener: () => void): () => void
  /** Drops every image and disposes its texture. */
  clear(): void
}

interface Entry<T> {
  state: UnderlayTextureState<T>
  holders: number
  /** Holders that must not be deferred (paper). */
  required: number
  /** Larger = used (held or released) more recently. */
  used: number
  /** The read in flight: a later read of the same id (`invalidate`) supersedes it. */
  read?: object
}

/** An async cache of decoded underlay images by asset id (see the module comment). */
export function createUnderlayTextureCache<T>(
  options: UnderlayTextureCacheOptions<T>,
): UnderlayTextureCache<T> {
  const { load, decode, dispose } = options
  const capacity = Math.max(1, options.capacity ?? UNDERLAY.textureCacheCount)
  const entries = new Map<string, Entry<T>>()
  const listeners = new Set<() => void>()
  let clock = 0

  const notify = () => {
    for (const listener of [...listeners]) listener()
  }
  /** Entries that hold or will hold a decoded image. */
  const decoded = () =>
    [...entries.values()].filter(
      (entry) => entry.state.status === 'ready' || entry.state.status === 'loading',
    ).length
  const drop = (id: string) => {
    const entry = entries.get(id)
    if (!entry) return
    entries.delete(id)
    if (entry.state.status === 'ready') dispose(entry.state.texture)
  }
  /** Makes room for one more image by dropping unheld ones; false when every image is held. */
  const makeRoom = (): boolean => {
    while (decoded() >= capacity) {
      let oldest: string | null = null,
        used = Infinity
      for (const [id, entry] of entries)
        if (
          entry.holders === 0 &&
          (entry.state.status === 'ready' || entry.state.status === 'loading') &&
          entry.used < used
        ) {
          oldest = id
          used = entry.used
        }
      if (oldest === null) return false
      drop(oldest)
    }
    return true
  }
  const start = (id: string, entry: Entry<T>) => {
    // Not counted, and not a candidate, while room is made for it.
    entry.state = DEFERRED
    if (!makeRoom() && entry.required === 0) return
    entry.state = LOADING
    const read = (entry.read = {})
    /** The entry still waits for this read: not dropped, not read again since. */
    const current = () => entries.get(id) === entry && entry.read === read
    const settle = (state: UnderlayTextureState<T>) => {
      entry.read = undefined
      entry.state = state
      // A missing file frees its place: a deferred id may load now.
      if (state.status === 'missing') promote()
      notify()
    }
    // A loader that throws counts as a missing file too.
    Promise.resolve()
      .then(() => load(id))
      .then((blob) => (blob ? decode(blob) : null))
      .then(
        (texture) => {
          if (current()) settle(texture === null ? MISSING : { status: 'ready', texture })
          // Dropped or invalidated while it decoded: nobody draws this image.
          else if (texture !== null) dispose(texture)
        },
        () => {
          if (current()) settle(MISSING)
        },
      )
  }
  /** Loads held ids that wait for a place, the one that asked first, while there is room. */
  const promote = () => {
    const waiting = [...entries]
      .filter(([, entry]) => entry.state === DEFERRED && entry.holders > 0)
      .sort(([, a], [, b]) => a.used - b.used)
    for (const [id, entry] of waiting) {
      start(id, entry)
      if (entry.state === DEFERRED) break
    }
  }

  return {
    state: (id) => entries.get(id)?.state ?? LOADING,
    retain(id, required = false) {
      let entry = entries.get(id)
      const known = !!entry
      if (!entry) entries.set(id, (entry = { state: LOADING, holders: 0, required: 0, used: 0 }))
      entry.holders += 1
      if (required) entry.required += 1
      entry.used = ++clock
      const before = entry.state
      if (!known || before === DEFERRED) start(id, entry)
      if (entry.state !== before) notify()
      let released = false
      const held = entry
      return () => {
        if (released) return
        released = true
        held.holders -= 1
        if (required) held.required -= 1
        held.used = ++clock
        if (entries.get(id) !== held) return
        // A deferred id nobody draws any more is forgotten; an unheld image may give its place.
        if (held.holders === 0 && held.state === DEFERRED) entries.delete(id)
        if (held.holders === 0) promote()
        notify()
      }
    },
    invalidate(id) {
      const entry = entries.get(id)
      if (!entry) return
      drop(id)
      if (entry.holders > 0) {
        // The holders keep their hold: the entry stays the one their releases know.
        entry.state = LOADING
        entries.set(id, entry)
        start(id, entry)
      }
      promote()
      notify()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    clear() {
      for (const id of [...entries.keys()]) drop(id)
      notify()
    },
  }
}

/**
 * The largest side, in pixels, a decoded image is uploaded at: what every WebGL 2 device takes
 * (larger files are downsampled at decode, RRI3).
 */
export const TEXTURE_LIMIT_PX = 8192

/** Bytes read ahead of the decode to learn the pixel size (a JPEG's frame header may follow EXIF). */
const HEADER_BYTES = 256 * 1024

/**
 * The size an image of `width` × `height` pixels is decoded at to fit `limit` on its longer side,
 * its proportions kept (whole pixels, at least 1); null when it fits as it is.
 */
export function textureFitSize(
  width: number,
  height: number,
  limit: number = TEXTURE_LIMIT_PX,
): { width: number; height: number } | null {
  if (!(width > 0 && height > 0) || Math.max(width, height) <= limit) return null
  const k = limit / Math.max(width, height)
  return {
    width: Math.max(1, Math.min(limit, Math.round(width * k))),
    height: Math.max(1, Math.min(limit, Math.round(height * k))),
  }
}

/**
 * Decodes a stored underlay image into a texture: sRGB, with mipmaps, upright with the image's
 * lower-left corner at uv 0, 0. The bitmap is decoded flipped (`imageOrientation: 'flipY'`, as
 * WebGL ignores `flipY` for an `ImageBitmap`) and unpremultiplied, without a colour conversion.
 */
export async function decodeUnderlayTexture(blob: Blob): Promise<Texture> {
  // RRI3: a placed raster image is stored as it came (no 4,096 px cap): one larger than the
  // texture limit is downsampled while it is decoded, its proportions kept.
  const header = readImageHeader(new Uint8Array(await blob.slice(0, HEADER_BYTES).arrayBuffer()))
  const fit = header ? textureFitSize(header.pixelWidth, header.pixelHeight) : null
  const bitmap = await createImageBitmap(blob, {
    imageOrientation: 'flipY',
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
    ...(fit ? { resizeWidth: fit.width, resizeHeight: fit.height, resizeQuality: 'high' } : {}),
  })
  const texture = new Texture(bitmap)
  texture.flipY = false
  texture.colorSpace = SRGBColorSpace
  texture.generateMipmaps = true
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

/** Frees a texture of `decodeUnderlayTexture`: the GPU texture and the decoded bitmap. */
export function disposeUnderlayTexture(texture: Texture): void {
  texture.dispose()
  ;(texture.image as Partial<ImageBitmap> | null)?.close?.()
}

const caches = new WeakMap<UnderlayAssetLoader, UnderlayTextureCache<Texture>>()

/** The texture cache of one loader (one per asset store), created on first use. */
export function underlayTextureCacheOf(loader: UnderlayAssetLoader): UnderlayTextureCache<Texture> {
  let cache = caches.get(loader)
  if (!cache) {
    cache = createUnderlayTextureCache({
      load: loader,
      decode: decodeUnderlayTexture,
      dispose: disposeUnderlayTexture,
    })
    caches.set(loader, cache)
  }
  return cache
}

/**
 * Reads the file of `assetId` again in the cache of `loader`: call it after the store received a
 * file that was missing (import of the same image, Relink), so the layers that show the crossed
 * frame draw the image.
 */
export function invalidateUnderlayTexture(loader: UnderlayAssetLoader, assetId: string): void {
  caches.get(loader)?.invalidate(assetId)
}

/**
 * The texture state of an underlay's image for the layer that draws it, read through the loader of
 * `UnderlayAssetsContext`. The layer holds the image while it is mounted and its view is shown (a
 * kept, hidden view disconnects the effect and lets go).
 */
export function useUnderlayTexture(
  assetId: string,
  /** Drawn on paper (a sheet viewport, a PDF raster): never deferred. */
  required = false,
): UnderlayTextureState<Texture> {
  const cache = underlayTextureCacheOf(useContext(UnderlayAssetsContext))
  useEffect(() => cache.retain(assetId, required), [cache, assetId, required])
  return useSyncExternalStore(cache.subscribe, () => cache.state(assetId))
}
