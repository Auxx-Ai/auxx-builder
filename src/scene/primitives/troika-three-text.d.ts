// The part of troika-three-text (no bundled types) that AnnotationText uses.
declare module 'troika-three-text' {
  import type { BufferGeometry, Color, Material, Mesh, Object3DEventMap } from 'three'

  export interface TextEventMap extends Object3DEventMap {
    syncstart: object
    synccomplete: object
  }

  /** One SDF text block; properties take effect on the next `sync`. */
  export class Text extends Mesh<BufferGeometry, Material, TextEventMap> {
    text: string
    /** URL of a .ttf, .otf or .woff file. */
    font: string | null
    fontSize: number
    anchorX: number | string
    anchorY: number | string
    whiteSpace: 'normal' | 'nowrap'
    color: string | number | Color | null
    sdfGlyphSize: number | null
    /** Lays the text out (in a worker) and calls `callback` when the geometry is updated. */
    sync(callback?: () => void): void
    /**
     * A text material derived from `baseMaterial`: a prototype copy (no constructor runs) that
     * reads the base's settings and holds the block's own colour and uniforms. Assigned to
     * `material`, the block draws it as is; disposing it leaves the base alone.
     */
    createDerivedMaterial(baseMaterial: Material): Material
    dispose(): void
  }

  /** Loads `font` and draws the SDF glyphs of `characters` ahead of the first text using them. */
  export function preloadFont(
    options: { font?: string; characters: string | string[]; sdfGlyphSize?: number },
    callback: () => void,
  ): void

  export function configureTextBuilder(config: {
    sdfGlyphSize?: number
    useWorker?: boolean
    unicodeFontsURL?: string
  }): void
}
