import { appMeasureTypeMemory } from '../measure/dimension/measure-type-memory'
import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { ownerWindow } from '../../../app-windows/owner'
import type { HistoryMutation } from '../../../shell/history/document-history'
import type { PdfDisplayUnits } from '../../app/format'
import type { InspectItem } from '../../drawing-index/inspect-types'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkup } from '../../model/markup'
import { conditionKindOf } from '../../model/takeoff'
import {
  isQuickKind,
  type QuickConditionDraft,
  type QuickKind,
  quickConditionMutation,
} from '../../takeoff/quick-condition'
import {
  QuickConditionForm,
  type QuickConditionFormHandle,
} from '../../takeoff/quick-condition-form'
import type { ConditionDialogRequest } from '../../takeoff/condition-dialog'
import {
  type InspectTakeoffKind,
  inspectionCountTagsMutation,
  inspectionOtherTags,
  inspectionPlacementMutation,
  inspectionTakeoffReason,
} from './inspect-actions'
import {
  inspectConditionKind,
  inspectConditionMatch,
  inspectConditionSeed,
} from './inspect-condition'
import type { InspectCardProps } from './inspect-card'

export interface InspectTakeoffInput {
  document(): PdfDocument | null
  run(mutate: HistoryMutation<PdfDocument>): string | null
  units: PdfDisplayUnits
  author(): Promise<string>
  formatLength(mm: number): string
  openDialog(request: ConditionDialogRequest): void
  findSimilar(markups: readonly PdfMarkup[], near: { x: number; y: number } | null): void
  onError(message: string): void
  /** A condition was created on the card: its name. */
  onCreated(name: string): void
}

const inspectionNote = (item: InspectItem, draft: QuickConditionDraft) =>
  [
    `From inspection: ${item.label}.`,
    draft.newFolderName ? `Goes in a new family, ${draft.newFolderName}.` : '',
  ]
    .filter(Boolean)
    .join(' ')

const placeLabel = (kind: QuickKind) =>
  kind === 'measure-count' ? 'Create & count' : 'Create & take off'

/**
 * Takeoff on the Inspect card and the Condition picker's New entry: the writes behind the form, and
 * the offer that follows a count, the rest of the mark's tags or, for an outline with no mark, Find
 * similar. Inspect stays on, for the next item.
 */
export function useInspectTakeoff(input: InspectTakeoffInput) {
  const latest = useRef(input)
  latest.current = input
  const [next, setNext] = useState<{
    itemId: string
    text: string
    label?: string
    run?(): void
  } | null>(null)
  const attempt = async (write: (author: string) => string | null) => {
    try {
      return write(await latest.current.author())
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }
  const offerNext = (item: InspectItem, kind: QuickKind, typeId: string) => {
    const { document, run, author, findSimilar } = latest.current
    const current = document()
    setNext(null)
    if (!current || kind !== 'measure-count') return
    const { tags, elsewhere } = inspectionOtherTags(current, item, typeId)
    const others = elsewhere ? ` ${elsewhere} more in other PDFs are not counted.` : ''
    const mark = item.takeoffMark?.mark
    if (tags.length)
      setNext({
        itemId: item.id,
        text: `${tags.length} more ${mark} tag${tags.length === 1 ? '' : 's'}.${others}`,
        label: 'Count all',
        run: () => {
          setNext(null)
          void author().then((name) => {
            const refusal = run(inspectionCountTagsMutation(item, tags, typeId, name))
            if (refusal) latest.current.onError(refusal)
          })
        },
      })
    else if (others) setNext({ itemId: item.id, text: others.trim() })
    else if (!mark) {
      const made = current.records.markups
        .filter((markup) => 'typeId' in markup && markup.typeId === typeId)
        .at(-1)
      if (made)
        setNext({
          itemId: item.id,
          text: 'Count the same shape elsewhere?',
          label: 'Find similar',
          run: () => {
            setNext(null)
            findSimilar([made], null)
          },
        })
    }
  }
  /** A condition made here is the one its tool opens on (`measure-type-memory.ts`). */
  const remember = (kind: QuickKind, typeId: string) => {
    const current = latest.current.document()
    if (current && typeId) appMeasureTypeMemory.write(current.documentId, kind, typeId)
  }
  const place = (item: InspectItem, kind: QuickKind, typeId: string) =>
    attempt((author) => {
      const { document, run, units } = latest.current
      const current = document()
      if (!current) return 'Open a PDF first.'
      const refusal = run(
        inspectionPlacementMutation(
          current,
          item,
          kind as InspectTakeoffKind,
          typeId,
          author,
          units,
        ),
      )
      if (!refusal) offerNext(item, kind, typeId)
      return refusal
    })
  const placeReason = (item: InspectItem, kind: QuickKind) =>
    kind === 'measure-perimeter' ? null : inspectionTakeoffReason(item, kind)
  const create = (item: InspectItem, draft: QuickConditionDraft, placing: boolean) =>
    attempt((author) => {
      const { document, run, units } = latest.current
      const current = document()
      if (!current) return 'Open a PDF first.'
      let typeId = ''
      const refusal = run(
        quickConditionMutation(draft, {
          onAdded: (id) => (typeId = id),
          ...(placing
            ? {
                place: (id: string) =>
                  inspectionPlacementMutation(
                    current,
                    item,
                    draft.kind as InspectTakeoffKind,
                    id,
                    author,
                    units,
                  ),
              }
            : {}),
        }),
      )
      if (refusal) return refusal
      remember(draft.kind, typeId)
      latest.current.onCreated(draft.name)
      if (placing) offerNext(item, draft.kind, typeId)
      return null
    })
  const dialogRequest = (
    draft: QuickConditionDraft,
    note: string | undefined,
    onCreated: (typeId: string) => void,
  ): ConditionDialogRequest => ({
    mode: 'new',
    folderId: draft.folderId,
    kind: conditionKindOf(draft.kind),
    seed: {
      name: draft.name,
      values: draft.values,
      swatch: draft.swatch,
      ...(draft.newFolderName ? { newFolderName: draft.newFolderName } : {}),
      ...(note ? { note } : {}),
      onCreated,
    },
  })
  const form = (
    item: InspectItem,
    close: () => void,
    handle: RefObject<QuickConditionFormHandle | null>,
  ): ReactNode => {
    const { document, units, formatLength, openDialog } = latest.current
    const current = document()
    if (!current) return null
    return (
      <QuickConditionForm
        seed={inspectConditionSeed(current, item, units)}
        document={current}
        unit={units === 'mm' ? 'mm' : null}
        formatLength={formatLength}
        placeLabel={placeLabel}
        placeReason={(kind) => placeReason(item, kind)}
        handle={handle}
        onSubmit={async (draft, placing) => {
          const refusal = await create(item, draft, placing)
          if (!refusal) close()
          return refusal
        }}
        onMore={(draft) => {
          close()
          openDialog(
            dialogRequest(draft, inspectionNote(item, draft), (typeId) => {
              if (placeReason(item, draft.kind)) return
              void place(item, draft.kind, typeId).then((refusal) => {
                if (refusal) latest.current.onError(refusal)
              })
            }),
          )
        }}
        onCancel={close}
      />
    )
  }
  const existing = (item: InspectItem) => {
    const { document, units } = latest.current
    const current = document()
    const kind = inspectConditionKind(item)
    if (!current || placeReason(item, kind)) return null
    const { same } = inspectConditionMatch(current, item, units)
    return same
      ? { name: same.name, label: kind === 'measure-count' ? 'Count here' : 'Take off here' }
      : null
  }
  /** The card's `takeoff`, for the items of `result`. */
  const cardProps = (
    result: InspectCardProps['result'],
  ): NonNullable<InspectCardProps['takeoff']> => {
    const shown = next && result.items.some((item) => item.id === next.itemId) ? next : null
    return { existing, form, ...(shown ? { next: shown } : {}) }
  }
  /** Count here: one object on the condition already there. */
  const countHere = async (item: InspectItem) => {
    const { document, units, onError } = latest.current
    const current = document()
    const same = current && inspectConditionMatch(current, item, units).same
    if (!same) return
    const refusal = await place(item, inspectConditionKind(item), same.id)
    if (refusal) onError(refusal)
    return !refusal
  }
  /** The picker's form for the running tool's `kind`; null when that kind has none. */
  const pickerForm = (kind: string | null | undefined) => {
    if (!kind || !isQuickKind(kind)) return null
    return (done: (typeId: string | null) => void): ReactNode => {
      // The tool reads the condition from the document of the next render, drawn in the form's
      // window. The form may be gone by then (More options), so its last place is kept.
      let place: HTMLElement | null = null
      const keepPlace = (element: HTMLElement | null) => {
        if (element) place = element
      }
      const pick = (typeId: string) => ownerWindow(place).requestAnimationFrame(() => done(typeId))
      const { document, units, formatLength, run, openDialog } = latest.current
      const current = document()
      if (!current) return null
      return (
        <>
          <span ref={keepPlace} hidden />
          <QuickConditionForm
            seed={{ kind, kinds: [kind], names: {}, sizes: {}, folderId: null }}
            document={current}
            unit={units === 'mm' ? 'mm' : null}
            formatLength={formatLength}
            onSubmit={(draft) => {
              let typeId = ''
              const refusal = run(quickConditionMutation(draft, { onAdded: (id) => (typeId = id) }))
              if (!refusal) {
                remember(draft.kind, typeId)
                pick(typeId)
              }
              return refusal
            }}
            onMore={(draft) => {
              done(null)
              openDialog(dialogRequest(draft, undefined, pick))
            }}
            onCancel={() => done(null)}
          />
        </>
      )
    }
  }
  return { cardProps, countHere, pickerForm }
}
