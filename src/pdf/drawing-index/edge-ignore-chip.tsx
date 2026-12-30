/**
 * The chip after Not an edge: what was ignored, Ignore similar on this page or in the Project (the
 * same shape, or a long line's width, color and dash), and Undo of the ignore (the project's
 * history). Shown over the canvas in the review and in Fill area alike.
 */
import { Undo2, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { isHTMLElement } from '../../app-windows/dom-guards'
import { Button } from '../../ui/components/button'
import { EDGE_CHIP_BOTTOM_PX, edgeChipBottom, floatingToolbarTop } from './edge-ignore-chip-place'
import { signatureLabel } from './region-edges'

/** The line just ignored, for the chip. */
export interface EdgeIgnoreChipState {
  documentId: string
  pageId: string
  /** What was ignored ("Symbol", "Line"). */
  label: string
  /** Its signature: Ignore similar matches it. */
  signature: string
  /** Ignore similar was chosen (on the page or in the Project): the buttons are done. */
  similar?: 'page' | 'set'
}

export function EdgeIgnoreChip(props: {
  chip: EdgeIgnoreChipState
  onSimilar(scope: 'page' | 'set'): void
  onUndo(): void
  onClose(): void
}) {
  const { chip } = props
  const element = useRef<HTMLDivElement>(null)
  const [bottom, setBottom] = useState(EDGE_CHIP_BOTTOM_PX)
  // Above the floating toolbar where it lies over the pane: its size follows the tile and its tools,
  // so it is read rather than assumed.
  useLayoutEffect(() => {
    const pane = element.current?.offsetParent
    if (!isHTMLElement(pane)) return
    const next = edgeChipBottom(pane.clientHeight, floatingToolbarTop(pane))
    setBottom((shown) => (shown === next ? shown : next))
  })
  return (
    <div
      ref={element}
      role="status"
      aria-label="Not an edge"
      data-pdf-edge-ignore-chip=""
      className="-translate-x-1/2 absolute left-1/2 z-[var(--z-control-status)] flex items-center gap-2 rounded-md border bg-background px-2 py-1 text-xs shadow-sm"
      style={{ bottom }}
    >
      <span>
        Not an edge: <span className="font-medium">{chip.label}</span>
        {chip.similar
          ? ` · similar ignored ${chip.similar === 'page' ? 'on this page' : 'in the Project'}`
          : ''}
      </span>
      {!chip.similar && (
        <>
          <Button
            size="sm"
            variant="ghost"
            title={signatureLabel(chip.signature)}
            onClick={() => props.onSimilar('page')}
          >
            Ignore similar on this page
          </Button>
          <Button
            size="sm"
            variant="ghost"
            title={signatureLabel(chip.signature)}
            onClick={() => props.onSimilar('set')}
          >
            in the Project
          </Button>
        </>
      )}
      <Button size="icon-sm" variant="ghost" aria-label="Undo" title="Undo" onClick={props.onUndo}>
        <Undo2 className="size-3.5" />
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={props.onClose}>
        <X className="size-3.5" />
      </Button>
    </div>
  )
}
