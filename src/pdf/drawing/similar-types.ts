export type DrawingPreset = 'dimensions' | 'grids' | 'tags-text' | 'hatch' | 'structure-only'
/** One matched group on a page; indices are into that page's LineworkPaths and LineworkTexts. */
export interface SimilarGroup {
  id: string
  /** As the user reads it: "64 dashed lines", "11 tags ST 1". */
  label: string
  kind:
    | 'dimension'
    | 'grid'
    | 'tag'
    | 'symbol'
    | 'text'
    | 'hatch'
    | 'line'
    | 'structure'
    | 'unknown'
  count: number
  paths: readonly number[]
  texts: readonly number[]
}
