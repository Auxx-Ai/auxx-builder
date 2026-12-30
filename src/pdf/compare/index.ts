/**
 * Compare and Align pages: the alignment of a page pair, the diff of two rendered pages, the page
 * pairing of two documents and the regions as cloud markups. The job that renders and diffs off the
 * main thread is in `../jobs` (`comparePdfPages`, `comparePages`); the commands in
 * `../commands/compare.ts`.
 */
export {
  alignmentFor,
  composeSimilarity,
  DEFAULT_PAGE_ALIGNMENT,
  invertSimilarity,
  type PageAlignmentUse,
  similarityAffine,
} from './alignment'
export {
  COMPARE_SUBJECT,
  type CompareCloudInput,
  type CompareCloudStyle,
  compareCloudMarkups,
  defaultCompareCloudStyle,
} from './clouds'
export {
  type CompareAffine,
  type CompareBitmap,
  type CompareBoxMm,
  type CompareDiffOptions,
  type CompareRegion,
  compareDiffOptions,
  comparePxPerMm,
  diffBitmaps,
} from './diff'
export {
  type ComparePagePair,
  type ComparePagePairing,
  type ComparePageRef,
  pairComparePages,
} from './pairs'
