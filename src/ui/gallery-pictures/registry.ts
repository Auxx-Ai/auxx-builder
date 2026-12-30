/**
 * Gallery pictures the open code cannot draw: drawn from the closed catalog or building model. A
 * picture module (`rebar-shapes.tsx`, `member-cuts.tsx`) adds its own when it loads, and whatever
 * names one of its keys imports it, so the pictures are there before the first tile asks and no app
 * loads them for nothing.
 */
import type { ReactNode } from 'react'

type Draw = () => ReactNode

const pictures: Record<string, Draw> = {}
const lookups = new Set<(key: string) => ReactNode | undefined>()

/** Adds pictures by key, and `lookup` for keys that carry their own data. */
export function registerGalleryPictures(
  added: Readonly<Record<string, Draw>>,
  lookup?: (key: string) => ReactNode | undefined,
): void {
  Object.assign(pictures, added)
  if (lookup) lookups.add(lookup)
}

export function registeredPicture(key: string): ReactNode | undefined {
  const draw = pictures[key]
  if (draw) return draw()
  for (const lookup of lookups) {
    const picture = lookup(key)
    if (picture) return picture
  }
  return undefined
}

export const registeredPictureKeys = (): string[] => Object.keys(pictures)
