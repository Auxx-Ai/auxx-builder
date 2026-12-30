/**
 * The `pdf.detect-rooms` job: the rooms of a page's plan views (`detectRooms`,
 * `../drawing/detect-rooms.ts`) off the main thread, on the same runner as Fill area's
 * `pdf.face-map` (`./face-map.ts`). The page goes with each request (a pass runs once per page, so
 * nothing is kept): its text runs and linework with the views, scales and gridlines the drawing
 * index read, as the face map reads them (`faceMapRegionPage`), and each view's title. A view's
 * kind and plan type come from the drawing index when given, else from its title (`viewKindOf`,
 * `planTypeOf`).
 *
 * This module has no worker URL, so the worker (`./detect-rooms.worker.ts`) bundles it without
 * itself; the registration and `runDetectRooms` are in `./detect-rooms-client.ts`.
 */
import type { JobHandler } from '../../jobs'
import { planTypeOf, type ViewKind, viewKindOf } from '../drawing-index/passes'
import {
  type DetectedRooms,
  type DetectRoomsOptions,
  type DetectRoomsView,
  detectRooms,
  prepareRoomPlan,
} from '../drawing/detect-rooms'
import { type RoomOutputs, roomOutputs } from '../drawing/room-outputs'
import { type FaceMapPageData, faceMapRegionPage } from './face-map'

/** One view of the page as the pass reads it: its box (as the face map's), title and kind. */
export interface DetectRoomsPageView {
  boxMm: FaceMapPageData['views'][number]['boxMm']
  title?: string | null
  /** The drawing index's kind and plan type; absent: read from the title. */
  kind?: string | null
  planType?: string | null
  /** The sheet taken as one view (its title is the sheet's): the pass finds the plan's extent. */
  wholeSheet?: boolean
}

export interface DetectRoomsJobInput {
  /** The page's id, the start of every room's id. */
  pageId: string
  page: Omit<FaceMapPageData, 'views'> & {
    views: readonly DetectRoomsPageView[]
    /** The drawing index's tables on the page (the `tables` pass): no rooms in them. */
    tables?: readonly FaceMapPageData['views'][number]['boxMm'][]
  }
  options?: Partial<DetectRoomsOptions>
  /** Only these views (indices into the page's views; −1 the page); absent: every view. */
  viewIndices?: number[]
  /**
   * `RM-5`'s outputs (walls, doors, footprint: `roomOutputs`) of the views read for rooms, from the
   * same page read (the review strip, and `RM-6`'s `detect_rooms`); `footprint: false` leaves the
   * footprint out. Absent: rooms only.
   */
  outputs?: { footprint?: boolean }
}

/** The rooms (and the outputs when asked), or why the page cannot be read (no linework, or too dense). */
export type DetectRoomsJobOutput =
  | { rooms: DetectedRooms; outputs?: RoomOutputs }
  | { unreadable: string }

declare module '../../jobs/types' {
  interface JobKinds {
    'pdf.detect-rooms': { input: DetectRoomsJobInput; output: DetectRoomsJobOutput }
  }
}

export const DETECT_ROOMS_JOB = 'pdf.detect-rooms' as const

/** A view's title and kind (from the title when the drawing index gave none). */
export function detectRoomsViewOf(view: DetectRoomsPageView): DetectRoomsView {
  const title = view.title ?? null
  const kind = view.kind ?? viewKindOf(title)
  return {
    title,
    kind,
    planType: view.planType ?? planTypeOf(title, kind as ViewKind),
    ...(view.wholeSheet ? { wholeSheet: true } : {}),
  }
}

/** The handler the worker serves, and the main thread runs where no worker does. */
export const detectRoomsJob: JobHandler<'pdf.detect-rooms'> = (input) => {
  const read = faceMapRegionPage(input.page)
  if (!read) return { unreadable: 'This page has no linework to find rooms in, or too much.' }
  // One prepared plan per view (face map at the request's gap and neck settings, the plan's
  // extent, the tables and other asides): the rooms and the footprint both read it.
  const plan = prepareRoomPlan({
    pageId: input.pageId,
    read,
    views: input.page.views.map(detectRoomsViewOf),
    ...(input.page.tables?.length ? { tables: input.page.tables } : {}),
    ...(input.options ? { options: input.options } : {}),
    ...(input.viewIndices ? { viewIndices: input.viewIndices } : {}),
  })
  const rooms = detectRooms({ pageId: input.pageId, read, plan })
  if (!input.outputs) return { rooms }
  const viewIndices = rooms.views.filter((view) => !view.skipped).map((view) => view.viewIndex)
  return {
    rooms,
    outputs: roomOutputs(read, {
      pageId: input.pageId,
      ...(input.outputs.footprint === false ? { footprint: false } : {}),
      viewIndices,
      plan,
    }),
  }
}
