/**
 * The PDF's small collections from an agent (decision 1: one tool per collection with an `action`):
 * markup layers (`manage_layers`), markup statuses (`manage_statuses`) and markup comments
 * (`manage_comments`), each call one undo step through `layers.ts`, `statuses.ts` and
 * `comments.ts`.
 */
import { z } from 'zod'
import { AGENT_LIMITS } from '../../config/agent-policy'
import {
  addCommentMutation,
  deleteCommentMutation,
  editCommentMutation,
} from '../commands/comments'
import {
  addLayerMutation,
  deleteLayersMutation,
  renameLayerMutation,
  setLayersVisibleMutation,
} from '../commands/layers'
import {
  addStatusMutation,
  deleteStatusesMutation,
  renameStatusMutation,
} from '../commands/statuses'
import type { PdfDocument } from '../model/document'
import { definePdfEditTool, type PdfEditTool } from './define'
import { missingMarkup } from './format-tools'
import { actionFieldRefusal } from './kind-fields'

const idList = z.array(z.string()).min(1).max(AGENT_LIMITS.maxRecordsPerEdit)

const layersOf = (document: PdfDocument) =>
  document.layers.map(({ id, name, visible }) => ({ id, name, visible }))
const statusesOf = (document: PdfDocument) =>
  document.markupStatuses.map(({ id, name }) => ({ id, name }))

const needs = (action: string, fields: string) => `The action "${action}" needs ${fields}.`

/** The fields each action takes (C8: another one given is refused, `actionFieldRefusal`). */
const LAYER_ACTION_FIELDS = {
  create: ['name'],
  rename: ['layerId', 'name'],
  show: ['ids'],
  hide: ['ids'],
  delete: ['ids'],
}
const STATUS_ACTION_FIELDS = { create: ['name'], rename: ['statusId', 'name'], delete: ['ids'] }
const COMMENT_ACTION_FIELDS = { add: ['text'], edit: ['commentId', 'text'], delete: ['commentId'] }

// ── manage_layers ──────────────────────────────────────────────────────────────────────────────

const manageLayers = definePdfEditTool({
  name: 'manage_layers',
  title: 'Manage markup layers',
  description:
    'Markup layers: action create { name } (a visible layer, returns its id), rename { layerId, name }, show or hide { ids } (hidden layers’ markups are not drawn; saved and undoable), delete { ids } (their markups move to the default layer, which cannot be deleted). Names are unique regardless of case. Returns the layers.',
  aliases: { layerIds: 'ids' },
  input: z.strictObject({
    action: z.enum(['create', 'rename', 'show', 'hide', 'delete']),
    name: z.string().max(200).optional(),
    layerId: z.string().optional(),
    ids: idList.optional().describe('The layers to show, hide or delete.'),
  }),
  plan(_host, input) {
    const misfit = actionFieldRefusal(input, LAYER_ACTION_FIELDS)
    if (misfit) return misfit
    let created: string | null = null
    const result = (after: PdfDocument) => ({
      ...(created ? { id: created } : {}),
      layers: layersOf(after),
    })
    switch (input.action) {
      case 'create':
        if (input.name === undefined) return needs('create', 'a name')
        return {
          label: 'Add markup layer',
          mutate: addLayerMutation(input.name, { onAdded: (id) => (created = id) }),
          result,
        }
      case 'rename':
        if (!input.layerId || input.name === undefined) return needs('rename', 'layerId and name')
        return {
          label: 'Rename markup layer',
          mutate: renameLayerMutation(input.layerId, input.name),
          result,
        }
      case 'show':
      case 'hide':
        if (!input.ids) return needs(input.action, 'ids')
        return {
          label: input.action === 'show' ? 'Show markup layers' : 'Hide markup layers',
          mutate: setLayersVisibleMutation(input.ids, input.action === 'show'),
          result,
        }
      case 'delete':
        if (!input.ids) return needs('delete', 'ids')
        return {
          label: 'Delete markup layers',
          mutate: deleteLayersMutation(input.ids),
          result,
        }
    }
  },
})

// ── manage_statuses ────────────────────────────────────────────────────────────────────────────

const manageStatuses = definePdfEditTool({
  name: 'manage_statuses',
  title: 'Manage markup statuses',
  description:
    'Markup statuses: action create { name } (returns its id), rename { statusId, name }, delete { ids } (Bluebeam’s five default statuses and statuses in use cannot be deleted). Names are unique regardless of case. Set a markup’s status with set_markup_properties. Returns the statuses.',
  aliases: { statusIds: 'ids' },
  input: z.strictObject({
    action: z.enum(['create', 'rename', 'delete']),
    name: z.string().max(200).optional(),
    statusId: z.string().optional(),
    ids: idList.optional().describe('The statuses to delete.'),
  }),
  plan(_host, input) {
    const misfit = actionFieldRefusal(input, STATUS_ACTION_FIELDS)
    if (misfit) return misfit
    let created: string | null = null
    const result = (after: PdfDocument) => ({
      ...(created ? { id: created } : {}),
      statuses: statusesOf(after),
    })
    switch (input.action) {
      case 'create':
        if (input.name === undefined) return needs('create', 'a name')
        return {
          label: 'Add markup status',
          mutate: addStatusMutation(input.name, { onAdded: (id) => (created = id) }),
          result,
        }
      case 'rename':
        if (!input.statusId || input.name === undefined) return needs('rename', 'statusId and name')
        return {
          label: 'Rename markup status',
          mutate: renameStatusMutation(input.statusId, input.name),
          result,
        }
      case 'delete':
        if (!input.ids) return needs('delete', 'ids')
        return {
          label: 'Delete markup statuses',
          mutate: deleteStatusesMutation(input.ids),
          result,
        }
    }
  },
})

// ── manage_comments ────────────────────────────────────────────────────────────────────────────

const commentsOf = (document: PdfDocument, markupId: string) =>
  (document.records.markups.find((markup) => markup.id === markupId)?.comments ?? []).map(
    ({ id, author, text, createdAt }) => ({ id, author, text, createdAt }),
  )

const manageComments = definePdfEditTool({
  name: 'manage_comments',
  title: 'Manage markup comments',
  description:
    'Review comments (replies) on a markup: action add { markupId, text } (written by the PDF author; returns its id), edit { markupId, commentId, text }, delete { markupId, commentId }. Only the author’s own comments can be edited or deleted; locked markups refuse. Returns the markup’s comments.',
  input: z.strictObject({
    action: z.enum(['add', 'edit', 'delete']),
    markupId: z.string(),
    commentId: z.string().optional(),
    text: z.string().max(10_000).optional(),
  }),
  plan(host, input) {
    const misfit = actionFieldRefusal(input, COMMENT_ACTION_FIELDS)
    if (misfit) return misfit
    const missing = missingMarkup(host.document(), [input.markupId])
    if (missing) return missing
    const author = host.author()
    let created: string | null = null
    const result = (after: PdfDocument) => ({
      ...(created ? { id: created } : {}),
      comments: commentsOf(after, input.markupId),
    })
    switch (input.action) {
      case 'add':
        if (input.text === undefined) return needs('add', 'text')
        return {
          label: 'Add comment',
          mutate: addCommentMutation(input.markupId, author, input.text, {
            onAdded: (id) => (created = id),
          }),
          result,
        }
      case 'edit':
        if (!input.commentId || input.text === undefined) return needs('edit', 'commentId and text')
        return {
          label: 'Edit comment',
          mutate: editCommentMutation(input.markupId, input.commentId, input.text, { author }),
          result,
        }
      case 'delete':
        if (!input.commentId) return needs('delete', 'commentId')
        return {
          label: 'Delete comment',
          mutate: deleteCommentMutation(input.markupId, input.commentId, { author }),
          result,
        }
    }
  },
})

/** AG2-P2 collection tools, batchable. */
export const PDF_COLLECTION_TOOLS: readonly PdfEditTool[] = [
  manageLayers,
  manageStatuses,
  manageComments,
] as unknown as PdfEditTool[]
