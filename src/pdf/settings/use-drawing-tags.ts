/** The aspect list store (`./drawing-tags.ts`) in a component, apart from it so the store loads without React. */
import { useSyncExternalStore } from 'react'
import type { AspectDef } from '../drawing-index/aspects'
import { type DrawingTagsStore, drawingTagsStore } from './drawing-tags'

/** The user's aspect list in a component. */
export function useDrawingTags(store: DrawingTagsStore = drawingTagsStore()): readonly AspectDef[] {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}
