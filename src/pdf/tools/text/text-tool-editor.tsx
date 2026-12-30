/**
 * The inline text editor of the text tools (PDF-2 brief, P2-i): the shared `TextEditorFrame`,
 * placed on the page in the page view's canvas. Mount it in `PdfPageView`'s `overlays.textEditor`
 * slot while a text tool's state asks for an editor (`pdfTextToolEditRequest`), keyed by the
 * request's `key`; send its changes and its commit to the tool as `typed` events
 * (`pdfTextEditInput`).
 *
 * A text box's or callout's text is typed in place at the markup's size in the rich text field
 * (`RichTextField`), starting from its saved content; a note's plain text in a popover beside its
 * icon (`PlainTextField`, notes stay plain). Escape cancels (the tool's `escape`), ⌘/Ctrl Enter or
 * a click outside commits.
 */
import type { CSSProperties } from 'react'
import { RichTextField } from '../../../ui/rich-text-field'
import type { PdfRichText } from '../../model/markup'
import type { Point2 } from '../../../geometry/vec2'
import type { SketchPlane } from '../../../editor/sketch/plane-types'
import type { TypedInput } from '../../../shell/tools/hosted-tool-traits'
import {
  PlainTextField,
  type TextEditorFieldProps,
  TextEditorFrame,
} from '../../../scene/text-editor-frame'
import { plainText } from '../../../model/rich-text'
import { MM_PER_POINT } from '../../../units/paper'
import { markupDisplayColor, markupTextColorOn } from '../../appearance/markup-contrast'
import { usePageAppearance } from '../../appearance/page-appearance-context'
import { usePdfPageScene } from '../../interaction/page-scene-context'
import { pageToStackAffine } from '../../markups/render/page-transform'
import { applyAffine } from '../../../geometry/affine2'
import { CONTENT_FIELD, type PdfTextEditRequest, TEXT_FIELD } from './shared'

/** The page view's scene plane: stack mm on X and Y, the camera looking down −Z. */
const STACK_PLANE: SketchPlane = {
  kind: 'plan',
  toWorld: (p, lift = 0) => [p.x, p.y, lift],
  fromWorld: (w) => ({ x: w[0], y: w[1] }),
  normal: [0, 0, 1],
  origin: [0, 0, 0],
  axisX: [1, 0, 0],
  axisY: [0, 1, 0],
}

/** The `typed` input the tool reads for the editor's text (`commit` when it closes with it). */
export const pdfTextTypedInput = (text: string, commit: boolean): TypedInput => ({
  field: TEXT_FIELD,
  value: text,
  ...(commit ? { commit: true } : {}),
})

/** What the editor hands back: a note's plain text or a box's rich text. */
export type PdfTextEditValue = string | PdfRichText

/** The `typed` input of an editor value (rich text travels as JSON). */
export const pdfTextEditInput = (value: PdfTextEditValue, commit: boolean): TypedInput =>
  typeof value === 'string'
    ? pdfTextTypedInput(value, commit)
    : { field: CONTENT_FIELD, value: JSON.stringify(value), ...(commit ? { commit: true } : {}) }

const POPOVER_STYLE: CSSProperties = {
  background: 'var(--popover, #fff)',
  color: 'var(--popover-foreground, #000)',
  boxShadow: '0 2px 8px rgb(0 0 0 / 0.2)',
  borderRadius: 4,
  padding: 6,
  boxSizing: 'content-box',
}

/** The plain field in a popover (the note's editor). */
function popoverField(props: TextEditorFieldProps<string>) {
  return (
    <PlainTextField
      {...props}
      style={{ ...props.style, ...POPOVER_STYLE, color: POPOVER_STYLE.color, outline: 'none' }}
    />
  )
}

/**
 * The field's style held to `maxHeightMm` of the page (a note's popup), scrolling past it: the
 * field's font px per `fontMm` give its px per page mm. Absent: as it is.
 */
function scrollingStyle(
  style: CSSProperties,
  maxHeightMm: number | undefined,
  fontMm: number,
): CSSProperties {
  if (maxHeightMm === undefined || typeof style.fontSize !== 'number' || !(fontMm > 0)) return style
  return { ...style, maxHeight: (maxHeightMm * style.fontSize) / fontMm, overflowY: 'auto' }
}

export interface PdfTextToolEditorProps {
  request: PdfTextEditRequest
  onChange(value: PdfTextEditValue): void
  onCommit(value: PdfTextEditValue): void
  onCancel(): void
}

export function PdfTextToolEditor(props: PdfTextToolEditorProps) {
  const { stack } = usePdfPageScene()
  const { request } = props
  // Over a Dim or Dark page the field shows what the page will show; what it saves stays as saved.
  const appearance = usePageAppearance(request.pageId)
  const surface = request.surface ?? null
  const slot = stack.byId.get(request.pageId)
  if (!slot) return null
  const toStack = pageToStackAffine(slot)
  const at = applyAffine(toStack, request.at)
  const turn = (request.rotationDeg * Math.PI) / 180
  const ahead: Point2 = { x: request.at.x + Math.cos(turn), y: request.at.y + Math.sin(turn) }
  const aheadStack = applyAffine(toStack, ahead)
  const draft = {
    at,
    rotationRad: Math.atan2(aheadStack.y - at.y, aheadStack.x - at.x),
    widthMm: request.widthMm,
    align: request.align,
    anchor: 'top' as const,
  }
  const style = {
    heightMm: request.sizePt * MM_PER_POINT,
    weight: request.bold ? ('bold' as const) : ('regular' as const),
    italic: request.italic,
    color: markupTextColorOn(request.color, surface, appearance),
  }
  const rich = request.rich
  if (rich)
    return (
      <TextEditorFrame<PdfRichText>
        draft={draft}
        initialText={rich.content}
        preview={plainText}
        style={style}
        plane={STACK_PLANE}
        scale={1}
        mode="print"
        label={request.label}
        field={(field) => (
          <RichTextField
            value={field.value}
            autoFocus={field.autoFocus}
            {...(request.selectAll ? { selectAll: true } : {})}
            label={field.label}
            style={scrollingStyle(field.style, request.maxHeightMm, style.heightMm)}
            defaults={rich.font}
            {...(appearance === 'original'
              ? {}
              : {
                  display: {
                    color: (saved: string) => markupTextColorOn(saved, surface, appearance),
                    highlight: (saved: string) => markupDisplayColor(saved, appearance, 'surface'),
                  },
                })}
            onChange={field.onChange}
            onCommit={field.onCommit}
            onCancel={field.onCancel}
          />
        )}
        onChange={props.onChange}
        onCommit={props.onCommit}
        onCancel={props.onCancel}
      />
    )
  return (
    <TextEditorFrame<string>
      draft={draft}
      initialText={request.text}
      preview={(text) => text}
      style={style}
      plane={STACK_PLANE}
      scale={1}
      mode="print"
      label={request.label}
      {...(request.variant === 'note' ? { field: popoverField } : {})}
      onChange={props.onChange}
      onCommit={props.onCommit}
      onCancel={props.onCancel}
    />
  )
}
