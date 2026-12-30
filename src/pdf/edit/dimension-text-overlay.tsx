/**
 * The label (T) button: with one labelled markup selected (dimensions, takeoff kinds, zones, the
 * plain kinds of LB8; its place from `label-button.ts`), a `ViewportActionButton` with a text icon
 * sits beside its label, as the builder's pencil and lock buttons sit beside a selected item. It
 * opens the action bar's Label popover (LB29): the Label (its text with references, LB14), a live
 * preview and the label's look. While a label without the value was written at another value (DE12,
 * LB4), a warning button sits beside it and the popover says so, with Keep text and Add value.
 *
 * The popover's content is `PdfLabelPopoverBody` (`label-popover.tsx`, LB16): the Label field,
 * the stale band, the look's toolbar, the rotation wheel, Value only and Reset to type. Closing it commits the draft (one undo step);
 * Escape drops it.
 *
 * ⇧ L asks for the popover through `requestDimensionText`: once the new dimension is the selection,
 * the popover opens with the Label focused and its text selected.
 *
 * The Fields button (mockup `takeoff-fields.html`) sits right beside the T button on takeoff
 * objects (`takesFieldsButton`) and opens the Fields card (`fields-card.tsx`): the Inspector's
 * Fields rows, for the object, or for the picked items of a count or edges of an object while
 * drilled in (`selectedCountPoints`, `selectedEdges`). Its rows are read only while it is open.
 * Both popovers hang from the button's page point while open.
 *
 * Mounted over the page view's canvas by `PdfPane`, positioned from the scene a
 * `PdfFormSceneBridge` hands it (stack, live camera and size), with the selection's picked items
 * and edges and Edit fields… (stream H's Fields dialog).
 */
import { AlertTriangle, SlidersHorizontal, Type } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { isHTMLElement } from '../../app-windows/dom-guards'
import type { Point2 } from '../../geometry/vec2'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { useStableProps } from '../../ui/lib/stable-props'
import { ViewportActionButton } from '../../ui/viewport-action-button'
import type { PdfFormSceneStore } from '../forms/form-layer'
import { keepForPicker, PDF_LABEL_POPOVER_CLASS } from '../inspector/label-row'
import { fieldRowsForSelection } from '../inspector/field-rows'
import type { PdfRunCommand } from '../inspector/run-command'
import { dimensionStaleMessage } from '../measure/dimension-text'
import { pageGridsVersion } from '../measure/page-grids'
import { isMeasurementMarkup, measureValue } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import type { PdfEdgeRef } from '../model/edge-tags'
import type { PdfMarkup } from '../model/markup'
import type { MeasurementDrawOptions } from '../markups/render/measurements'
import { PDF_FIELDS_CARD_CLASS, PdfFieldsCard } from './fields-card'
import { labelButtonPlace, takesFieldsButton } from './label-button'
import { cssPxPerMm, pageToStack } from '../view/page-layout'
import { labelPickerOpen, PdfLabelPopoverBody } from './label-popover'

// ── The request of ⇧ L (DE13) ───────────────────────────────────────────────────────────────

/** A request to open a dimension's text popover once it is selected. */
export interface PdfDimensionTextRequest {
  markupId: string
  /** Opens with the Label focused and its text selected, to type over it (DE13). */
  replace: boolean
}

let pending: PdfDimensionTextRequest | null = null
const listeners = new Set<() => void>()

/** Asks the overlay to open the text popover of `markupId` (⇧ L after placement, DE13). */
export function requestDimensionText(request: PdfDimensionTextRequest | null): void {
  pending = request
  for (const listener of [...listeners]) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const pendingRequest = () => pending

// ── The overlay ─────────────────────────────────────────────────────────────────────────────

export interface PdfDimensionTextOverlayProps {
  /** The one selected labelled markup (unlocked, on a shown layer; `takesLabelButton`). */
  markup: PdfMarkup
  document: PdfDocument
  /** The page view's scene (`PdfFormSceneBridge`). */
  scene: PdfFormSceneStore
  /** How the pane draws measurements (the label's box, as the value editor's double-click). */
  drawOptions: MeasurementDrawOptions
  run: PdfRunCommand
  /** The count's picked items (drilled in): the Fields card edits them. */
  selectedCountPoints?: readonly number[]
  /** The object's picked edges (drilled in): the Fields card edits them. */
  selectedEdges?: readonly PdfEdgeRef[]
  /** The Fields card's Edit fields…: the Fields dialog on a field, or the list (null). */
  onEditFields?: (fieldId: string | null) => void
}

export function PdfDimensionTextOverlay({
  markup,
  document,
  scene: sceneStore,
  drawOptions,
  run,
  selectedCountPoints,
  selectedEdges,
  onEditFields,
}: PdfDimensionTextOverlayProps) {
  const scene = useSyncExternalStore(sceneStore.subscribe, sceneStore.get, sceneStore.get)
  const request = useSyncExternalStore(subscribe, pendingRequest, pendingRequest)
  const [open, setOpen] = useState(false)
  const [replaceFirst, setReplaceFirst] = useState(false)
  // The Fields card (F19), beside the Label popover; one of the two is open at a time.
  const [fieldsOpen, setFieldsOpen] = useState(false)
  // What closing commits: the drafts not yet committed, in one step (none after Escape).
  const flush = useRef<(() => void) | null>(null)
  // While the popover is open the button holds its page point: an edit moves the label, and the
  // popover hangs from the button (the camera still moves both).
  const anchor = useRef<Point2 | null>(null)
  // ⇧ L: the request for this dimension opens the popover with its text selected (DE13).
  useEffect(() => {
    if (request?.markupId !== markup.id) return
    requestDimensionText(null)
    setReplaceFirst(request.replace)
    setOpen(true)
  }, [request, markup.id])
  // The card's rows, made again only for a new document or selection (`PdfMarkupFieldsSection`).
  const picks = useStableProps({ points: selectedCountPoints, edges: selectedEdges })
  const cardRows = useMemo(
    () =>
      fieldsOpen
        ? fieldRowsForSelection(document, [markup], picks.points ?? null, picks.edges ?? null)
        : null,
    [fieldsOpen, document, markup, picks.points, picks.edges, pageGridsVersion()],
  )
  // The button's page point and the stale mark, made again only for a new document, markup or
  // look (and page grids, which round a dimension's value): camera frames reuse them.
  const { place, stale, fields } = useMemo(
    () => ({
      place: labelButtonPlace(document, markup, drawOptions),
      stale: isMeasurementMarkup(markup)
        ? (measureValue(document, markup).dimensionText?.stale ?? null)
        : null,
      fields: takesFieldsButton(markup),
    }),
    [document, markup, drawOptions, pageGridsVersion()],
  )
  const slot = scene?.stack.byId.get(markup.pageId)
  if (!scene || !slot) return null
  if (!open && !fieldsOpen) anchor.current = null
  else anchor.current ??= place
  const at = anchor.current ?? place
  if (!at) return null
  const s = pageToStack(slot, at)
  const scale = cssPxPerMm(scene.camera.zoom)
  const x = (s.x - scene.camera.pan.x) * scale + scene.size.width / 2
  const y = scene.size.height / 2 - (s.y - scene.camera.pan.y) * scale
  if (x < 0 || y < 0 || x > scene.size.width || y > scene.size.height) return null
  const close = (discard: boolean) => {
    if (!discard) flush.current?.()
    flush.current = null
    setOpen(false)
    setReplaceFirst(false)
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) return close(false)
        setFieldsOpen(false)
        setOpen(true)
      }}
    >
      <div
        data-dimension-text-overlay={markup.id}
        style={{
          position: 'absolute',
          left: x,
          top: y,
          transform: 'translate(0, -50%)',
          display: 'flex',
          gap: 4,
          pointerEvents: 'none',
          zIndex: 5,
        }}
      >
        <PopoverTrigger asChild>
          <ViewportActionButton label="Dimension text" data-dimension-text-button="">
            <Type size={11} aria-hidden="true" />
          </ViewportActionButton>
        </PopoverTrigger>
        {/* The Fields button stands right beside T (F19). */}
        {fields && (
          <Popover
            open={fieldsOpen}
            onOpenChange={(next) => {
              if (next && open) close(false)
              setFieldsOpen(next)
            }}
          >
            <PopoverTrigger asChild>
              <ViewportActionButton
                label="Fields"
                aria-pressed={fieldsOpen}
                data-fields-card-button=""
              >
                <SlidersHorizontal size={11} aria-hidden="true" />
              </ViewportActionButton>
            </PopoverTrigger>
            {fieldsOpen && (
              <PopoverContent
                align="start"
                className={PDF_FIELDS_CARD_CLASS}
                data-pdf-fields-card-popover=""
                // The popover, never the header's Close, whose tooltip would show on the focus.
                onOpenAutoFocus={(event) => {
                  event.preventDefault()
                  if (isHTMLElement(event.currentTarget)) event.currentTarget.focus()
                }}
                // A row's picker is its own popover: picking from it stays in the card.
                onInteractOutside={keepForPicker}
              >
                <PdfFieldsCard
                  key={markup.id}
                  document={document}
                  rows={cardRows}
                  run={run}
                  {...(onEditFields
                    ? {
                        onEditFields: (fieldId: string | null) => {
                          setFieldsOpen(false)
                          onEditFields(fieldId)
                        },
                      }
                    : {})}
                  onClose={() => setFieldsOpen(false)}
                />
              </PopoverContent>
            )}
          </Popover>
        )}
        {stale && (
          <ViewportActionButton
            label={dimensionStaleMessage(stale)}
            variant="warning"
            data-dimension-text-stale-badge=""
            onClick={() => {
              setFieldsOpen(false)
              setOpen(true)
            }}
          >
            <AlertTriangle size={11} aria-hidden="true" />
          </ViewportActionButton>
        )}
      </div>
      {open && (
        <PopoverContent
          align="start"
          className={PDF_LABEL_POPOVER_CLASS}
          // The field to type in takes the focus itself (`autoFocus`).
          onOpenAutoFocus={(event) => event.preventDefault()}
          // The text's value picker is its own popover: picking from it stays in the editor.
          onInteractOutside={keepForPicker}
          onEscapeKeyDown={(event) => {
            event.preventDefault()
            // Escape in the field's open picker closes the picker only.
            if (!labelPickerOpen(event)) close(true)
          }}
        >
          <PdfLabelPopoverBody
            key={markup.id}
            document={document}
            markup={markup}
            selectAll={replaceFirst}
            run={run}
            flush={flush}
            onClose={close}
          />
        </PopoverContent>
      )}
    </Popover>
  )
}
