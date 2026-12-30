/**
 * The building design as the open code names it. Shared modules that Auxx PDF loads carry designs
 * through without reading them: the library, the platform, the `.auxx` format. They take
 * `AnyDesign` from here instead of `DesignDocument` from the design model, which is closed.
 *
 * `types.ts` fills the slot where it declares `DesignDocument`, so in the full app `AnyDesign` is
 * exactly `DesignDocument`. In the public repository nothing fills it, and it is the little every
 * library document has.
 */
// biome-ignore lint/suspicious/noEmptyInterface: filled by declaration merging in `types.ts`.
export interface DesignSlot {}

/** What the open code may read of a design. */
export interface OpaqueDesign {
  readonly id: string
  readonly revisionId: string
  name: string
}

export type AnyDesign = DesignSlot extends { document: infer Document } ? Document : OpaqueDesign
