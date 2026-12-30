/**
 * Detect's shared layer: start at `detect-host.ts`.
 */
export * from './detect-beam'
export * from './detect-host'
export * from './detect-hosts'
export * from './detect-preview'
export {
  detectClickPointer,
  detectSessionPointer,
  reduceWithDetect,
} from './detect-reduce'
export { detectStepBack, detectLoopPreview, walkedLoop, withLoopPreview } from './detect-take'
