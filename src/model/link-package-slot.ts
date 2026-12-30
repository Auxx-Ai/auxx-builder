/**
 * A linked design's package as the open code names it, as `design-slot.ts` does for the design: the
 * package cache is part of the asset release scan, which Auxx PDF runs, and stores packages without
 * reading what is in them.
 *
 * `placement/links/package-types.ts` fills the slot where it declares `LinkPackage`, so in the full
 * app `AnyLinkPackage` is exactly `LinkPackage`.
 */
// biome-ignore lint/suspicious/noEmptyInterface: filled by declaration merging in `package-types.ts`.
export interface LinkPackageSlot {}

/** What the cache reads of a package. */
export interface OpaqueLinkPackage {
  version: number
  stats: { bytes: number }
}

export type AnyLinkPackage = LinkPackageSlot extends { package: infer Package }
  ? Package
  : OpaqueLinkPackage

/** The detail levels a package is baked at (DLK38: Coarse first, the others when asked). */
export type LinkDetail = 'coarse' | 'medium' | 'fine'
