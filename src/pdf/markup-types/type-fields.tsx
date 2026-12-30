/**
 * A markup type's page in the PDF Types dialog (the dialog itself is
 * `src/pdf/types-dialog/types-dialog.tsx`): its name, subject and the style fields its kind takes;
 * a text box's or callout's whole font, as the Inspector's Text section; a stamp type's color mode
 * in words, edited in Colors…. Every field writes at once as one undoable edit of the type; every
 * markup that follows it, and does not set the value itself, changes with it. Also the search of
 * the dialog's Markups group (`markupTypeTree`) and a type's use label.
 */
import { Pencil } from 'lucide-react'
import { fontBoldUnavailableReason } from '../../geometry/font-family-options'
import { useState } from 'react'
import { FieldIconButton } from '../../ui/field-icon-button'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { typeDialogFieldPanel } from '../../ui/field-panel-presets'
import { FontFamilyField } from '../../ui/font-family-select'
import { MM_PER_POINT } from '../../units/paper'
import {
  editMarkupTypeMutation,
  type PdfMarkupTypePatch,
  renameMarkupTypeMutation,
} from '../commands/markup-types'
import { DEFAULT_PICTURE_COLORS, normalizePictureColors } from '../color-processing/colors'
import { SnapshotColorsDialog } from '../snapshot-colors/colors-dialog'
import { resetSnapshotColors } from '../snapshot-colors/commands'
import { snapshotColorsText } from '../snapshot-colors/snapshot-section'
import { stampTakesColors } from '../model/stamp'
import {
  LineEndPopover,
  PdfCheckboxField,
  PdfColorField,
  PdfFillPatternField,
  PdfLineStyleField,
  PdfNumberField,
  PdfSelectField,
  PdfTextField,
  PdfTextStyleField,
} from '../inspector/fields'
import { lineEndOptions } from '../inspector/line-end-samples'
import {
  FILLED_MARKUP_KINDS,
  FRAMED_TYPE_KINDS,
  LINE_PATTERN_MARKUP_KINDS,
  LINE_WIDTH_MARKUP_KINDS,
  lineWidthPt,
  MAX_FONT_SIZE_PT,
  opacityOfPercent,
  opacityPercent,
  paddingPt,
  type PdfFieldState,
  TEXT_MARKUP_VARIANT_LABELS,
} from '../inspector/markup-fields'
import { PdfPaperLengthField, PdfPointsField } from '../inspector/paper-length-field'
import { LABEL_LEADER_GALLERY_OPTIONS, picturedOptions } from '../inspector/pictured-options'
import type { PdfRunCommand } from '../inspector/run-command'
import { TEXT_ALIGN_OPTIONS, VERTICAL_ALIGN_GALLERY_OPTIONS } from '../inspector/text-section'
import { LINE_SPACING_LIMITS, MAX_TEXT_PADDING_PT } from '../inspector/text-format'
import { PdfTypeLabelField } from '../inspector/label-field'
import { NOTE_ICON_OPTIONS } from '../inspector/note-section'
import { noteIconDrawn, type PdfNoteIconValue } from '../model/note'
import { labelFontLook, labelFontStatesOf } from './label-font-fields'
import { swatchDescription, SwatchField } from '../takeoff/swatch-field'
import {
  markupTypeSwatchColors,
  markupTypeSwatchFills,
  markupTypeSwatchOf,
  markupTypeSwatchStyle,
  usedMarkupTypeColors,
} from '../takeoff/swatches'
import type { PdfDocument } from '../model/document'
import {
  PDF_TEXT_MARKUP_VARIANTS,
  type PdfEndSize,
  type PdfFillPattern,
  type PdfLineEnd,
  type PdfLineEndSizes,
  type PdfLineEnds,
  type PdfMarkupFont,
  type PdfTextMarkupVariant,
  type PdfTextVerticalAlign,
} from '../model/markup'
import { lineEndSizeMm } from '../markups/geometry/line-ends'
import { applyFillPatternPatch, fillPatternFieldState } from '../model/fill-pattern-edit'
import {
  markupTypeFieldApplies,
  markupTypesOfKind,
  markupTypeValue,
  PDF_TYPED_MARKUP_KINDS,
  type PdfMarkupType,
  TYPED_MARKUP_KIND_LABELS,
} from '../model/markup-type'

/** A markup type's uses at the end of its row: "unused", "1 markup", "4 markups" (TD7). */
export const markupTypeUsesLabel = (count: number) =>
  count === 0 ? 'unused' : count === 1 ? '1 markup' : `${count} markups`

/**
 * The kinds the search shows, each with its types: a type whose name matches, or every type of a
 * kind whose own name matches. With a search, a kind with neither is not listed.
 */
export function markupTypeTree(document: PdfDocument, query: string) {
  const text = query.trim().toLowerCase()
  const matches = (name: string) => name.toLowerCase().includes(text)
  return PDF_TYPED_MARKUP_KINDS.flatMap((kind) => {
    const types = markupTypesOfKind(document.records, kind)
    const whole = matches(TYPED_MARKUP_KIND_LABELS[kind])
    const shown = whole ? types : types.filter((type) => matches(type.name))
    return !text || whole || shown.length ? [{ kind, types: shown }] : []
  })
}

const known = <V,>(value: V): PdfFieldState<V> => ({ value, mixed: false })

/** A text markup type's Variant choices. */
const VARIANT_OPTIONS = picturedOptions(
  PDF_TEXT_MARKUP_VARIANTS,
  TEXT_MARKUP_VARIANT_LABELS,
  'text-markup',
)

export interface PdfMarkupTypeFieldsProps {
  /** The open document: the swatches other types of the kind use are dimmed (TD19). */
  document?: PdfDocument
  /** One atomic command on the open document; answers its refusal or null. */
  onCommand: PdfRunCommand
  type: PdfMarkupType
}

/** The fields of markup type `type`, each written at once as one undoable edit. */
export function PdfMarkupTypeFields({ document, onCommand, type }: PdfMarkupTypeFieldsProps) {
  const [error, setError] = useState<string | null>(null)
  // Colors… opened on the type: the followers' color mode.
  const [colorsOpen, setColorsOpen] = useState(false)
  const kind = type.kind
  const report = (refusal: string | null) => {
    setError(refusal)
    return refusal
  }
  const write = (patch: PdfMarkupTypePatch) =>
    report(onCommand(editMarkupTypeMutation(type.id, patch)))
  const value = <V,>(field: Parameters<typeof markupTypeValue>[2]) =>
    markupTypeValue(type, kind, field) as V
  const stroke = value<string | null>('strokeColor')
  // A stamp Type's Line and Fill frame the snapshots that follow it.
  const framed = FRAMED_TYPE_KINDS.has(kind)
  const fill = FILLED_MARKUP_KINDS.has(kind) || framed
  const ends = markupTypeFieldApplies(kind, 'lineEnds') ? value<PdfLineEnds>('lineEnds') : null
  // Each end's size (ES10): null is Auto, which removes the stored size.
  const sizes = markupTypeFieldApplies(kind, 'endSizesMm')
    ? value<PdfLineEndSizes>('endSizesMm')
    : null
  const writeSizes = (next: PdfLineEndSizes) =>
    next[0] === null && next[1] === null
      ? write({ clear: ['endSizesMm'] })
      : write({ kindStyle: { endSizesMm: next } })
  const autoEndSizeMm = markupTypeFieldApplies(kind, 'lineWidthMm')
    ? lineEndSizeMm(value<number>('lineWidthMm'))
    : lineEndSizeMm(0)
  const font = markupTypeFieldApplies(kind, 'font') ? value<PdfMarkupFont>('font') : null
  const writeFont = (patch: Partial<PdfMarkupFont>) =>
    write({ style: { font: { ...font!, ...patch } } })
  const swatchColors = markupTypeSwatchColors(type)
  // A stamp type without a color mode gives its snapshots the default.
  const pictureColors = normalizePictureColors(type.pictureColors ?? DEFAULT_PICTURE_COLORS)
  const colorsText = snapshotColorsText(pictureColors)
  // Colors… previews on the snapshots that follow the type's color mode.
  const colorFollowers =
    kind === 'stamp' && document
      ? document.records.markups
          .filter(
            (markup) =>
              markup.markupTypeId === type.id &&
              markup.kind === 'stamp' &&
              stampTakesColors(markup.geometry.source) &&
              !markup.ownStyle?.includes('pictureColors'),
          )
          .map((markup) => markup.id)
      : []
  // The kinds that fill a closed outline take a pattern; null: the field does not apply.
  const pattern = markupTypeFieldApplies(kind, 'fillPattern')
    ? (value<PdfFillPattern | undefined>('fillPattern') ?? undefined)
    : null
  return (
    <>
      <FieldPanel {...typeDialogFieldPanel}>
        <PdfTextField
          label="Name"
          state={known(type.name)}
          onCommit={(name) => report(onCommand(renameMarkupTypeMutation(type.id, name)))}
        />
        <PdfTextField
          label="Subject"
          description="Bluebeam's subject of its markups; empty: the type's name."
          state={known(type.subject ?? '')}
          onCommit={(subject) => write({ subject: subject.trim() ? subject : null })}
        />
        <SwatchField
          current={{
            ...swatchColors,
            fillOpacity: value<number>('fillOpacity'),
            ...(pattern ? { pattern } : {}),
          }}
          selected={markupTypeSwatchOf(type)}
          used={
            document ? usedMarkupTypeColors(document.records, kind, type.id) : new Set<string>()
          }
          filled={fill}
          description={swatchDescription(markupTypeSwatchFills(type), swatchColors.text !== null)}
          onPick={(swatch) => void write({ style: markupTypeSwatchStyle(type, swatch) })}
        />
        <PdfLineStyleField
          labelled
          widthPt={
            LINE_WIDTH_MARKUP_KINDS.has(kind) || framed
              ? known(lineWidthPt(value<number>('lineWidthMm')))
              : null
          }
          pattern={
            LINE_PATTERN_MARKUP_KINDS.has(kind) || framed ? known(value('linePattern')) : null
          }
          color={known(stroke)}
          colorLabel={fill ? 'Line color' : 'Color'}
          allowNone={fill}
          opacity={{
            percent: opacityPercent(value<number>('opacity')),
            mixed: false,
            onCommit: (percent) => write({ style: { opacity: opacityOfPercent(percent) } }),
            onCommitWithColor: (strokeColor, percent) =>
              write({ style: { strokeColor, opacity: opacityOfPercent(percent) } }),
          }}
          onCommitWidth={(pt) => write({ style: { lineWidthMm: pt * MM_PER_POINT } })}
          onCommitPattern={(linePattern) => write({ style: { linePattern } })}
          onCommitColor={(strokeColor) => write({ style: { strokeColor } })}
        />
        {fill && (
          <PdfColorField
            label="Fill color"
            {...(framed
              ? {
                  description:
                    'Line and Fill frame the snapshots of this type. Other stamps take no fill; a custom stamp draws the line as a border when its width is above 0.',
                }
              : {})}
            state={known(value<string | null>('fillColor'))}
            allowNone
            opacity={{
              percent: opacityPercent(value<number>('fillOpacity')),
              mixed: false,
              onCommit: (percent) => write({ style: { fillOpacity: opacityOfPercent(percent) } }),
              onCommitWithColor: (fillColor, percent) =>
                write({ style: { fillColor, fillOpacity: opacityOfPercent(percent) } }),
            }}
            onCommit={(fillColor) => write({ style: { fillColor } })}
          />
        )}
        {pattern !== null && (
          <PdfFillPatternField
            state={fillPatternFieldState([pattern ?? undefined])!}
            opacity={{
              percent: opacityPercent(value<number>('fillOpacity')),
              mixed: false,
              onCommit: (percent) => write({ style: { fillOpacity: opacityOfPercent(percent) } }),
            }}
            onCommit={(patch) => {
              // A type without a pattern has none (schema 45): removing it clears the field.
              const next = applyFillPatternPatch(pattern ?? undefined, patch)
              return next
                ? write({ style: { fillPattern: next } })
                : write({ clear: ['fillPattern'] })
            }}
          />
        )}
        {markupTypeFieldApplies(kind, 'variant') && (
          <PdfSelectField
            label="Variant"
            description="Highlight, underline or strikeout: the followers change with it."
            state={known(value<PdfTextMarkupVariant>('variant'))}
            options={VARIANT_OPTIONS}
            gallery={{ columns: 3 }}
            onCommit={(variant) => write({ kindStyle: { variant } })}
          />
        )}
        {ends && (
          <LineEndPopover
            label="Start"
            shape={known(ends[0])}
            size={known(sizes?.[0] ?? null)}
            autoSizeMm={autoEndSizeMm}
            options={lineEndOptions('start')}
            onCommitShape={(start: PdfLineEnd) =>
              write({ kindStyle: { lineEnds: [start, ends[1]] } })
            }
            onCommitSize={(start) => writeSizes([start, sizes?.[1] ?? null])}
          />
        )}
        {ends && (
          <LineEndPopover
            label="End"
            shape={known(ends[1])}
            size={known(sizes?.[1] ?? null)}
            autoSizeMm={autoEndSizeMm}
            options={lineEndOptions('end')}
            onCommitShape={(end: PdfLineEnd) => write({ kindStyle: { lineEnds: [ends[0], end] } })}
            onCommitSize={(end) => writeSizes([sizes?.[0] ?? null, end])}
          />
        )}
        {markupTypeFieldApplies(kind, 'cloudy') && (
          <PdfCheckboxField
            label="Cloudy"
            description="Draw the outline as a cloud."
            state={known(value<boolean>('cloudy'))}
            onCommit={(cloudy) => write({ kindStyle: { cloudy } })}
          />
        )}
        {markupTypeFieldApplies(kind, 'arcLengthMm') && (
          <PdfPaperLengthField
            label="Arc size"
            description="The chord of one scallop of the cloud, on the page."
            state={known(value<number>('arcLengthMm'))}
            // A rectangle or ellipse type's arcs apply only when it is cloudy (as the Inspector).
            disabled={markupTypeFieldApplies(kind, 'cloudy') && !value<boolean>('cloudy')}
            min={0.5}
            onCommit={(arcLengthMm) => write({ kindStyle: { arcLengthMm } })}
          />
        )}
        {markupTypeFieldApplies(kind, 'leaderEnd') && (
          <LineEndPopover
            label="Leader end"
            shape={known(value<PdfLineEnd>('leaderEnd'))}
            size={known(value<PdfEndSize>('leaderEndSizeMm'))}
            autoSizeMm={autoEndSizeMm}
            options={lineEndOptions('end')}
            onCommitShape={(leaderEnd: PdfLineEnd) => write({ kindStyle: { leaderEnd } })}
            onCommitSize={(leaderEndSizeMm) =>
              leaderEndSizeMm === null
                ? write({ clear: ['leaderEndSizeMm'] })
                : write({ kindStyle: { leaderEndSizeMm } })
            }
          />
        )}
        {font && (
          <PdfTextStyleField
            labelled
            sizePt={known(font.sizePt)}
            bold={known(font.bold)}
            boldUnavailableReason={fontBoldUnavailableReason(font.family)}
            italic={known(font.italic)}
            underline={known(font.underline)}
            strike={known(font.strike)}
            color={known(font.color)}
            maxSizePt={MAX_FONT_SIZE_PT}
            onCommitSize={(sizePt) => writeFont({ sizePt })}
            onCommitBold={(bold) => writeFont({ bold })}
            onCommitItalic={(italic) => writeFont({ italic })}
            onCommitUnderline={(underline) => writeFont({ underline })}
            onCommitStrike={(strike) => writeFont({ strike })}
            onCommitColor={(color) => writeFont({ color })}
          />
        )}
        {font && (
          <FontFamilyField
            label="Font"
            state={known(font.family)}
            onCommit={(family) => writeFont({ family })}
          />
        )}
        {font && (
          <PdfSelectField
            label="Alignment"
            state={known(font.align)}
            options={TEXT_ALIGN_OPTIONS}
            gallery={{ columns: 2 }}
            onCommit={(align) => writeFont({ align })}
          />
        )}
        {font && (
          <PdfNumberField
            label="Line spacing"
            description="A multiple of the font's line height."
            state={known(font.lineSpacing)}
            unit="×"
            min={LINE_SPACING_LIMITS.min}
            max={LINE_SPACING_LIMITS.max}
            step={LINE_SPACING_LIMITS.step}
            onCommit={(lineSpacing) => writeFont({ lineSpacing })}
          />
        )}
        {markupTypeFieldApplies(kind, 'verticalAlign') && (
          <PdfSelectField
            label="Vertical alignment"
            description="Where the text sits in a box taller than it."
            state={known(value<PdfTextVerticalAlign>('verticalAlign'))}
            options={VERTICAL_ALIGN_GALLERY_OPTIONS}
            gallery={{ columns: 3 }}
            onCommit={(verticalAlign) => write({ kindStyle: { verticalAlign } })}
          />
        )}
        {markupTypeFieldApplies(kind, 'paddingMm') && (
          <PdfPointsField
            label="Padding"
            description="Space between the box's edge and its text."
            state={known(paddingPt(value<number>('paddingMm')))}
            min={0}
            max={MAX_TEXT_PADDING_PT}
            onCommit={(pt) => write({ kindStyle: { paddingMm: Math.max(0, pt) * MM_PER_POINT } })}
          />
        )}
        {markupTypeFieldApplies(kind, 'noteIcon') && (
          <PdfSelectField
            label="Icon"
            state={known(noteIconDrawn(value<PdfNoteIconValue>('noteIcon')))}
            options={NOTE_ICON_OPTIONS}
            onCommit={(noteIcon) => write({ style: { noteIcon } })}
          />
        )}
        {markupTypeFieldApplies(kind, 'popupColor') && (
          <PdfColorField
            label="Popup color"
            state={known(value<string>('popupColor'))}
            onCommit={(popupColor) => (popupColor ? write({ style: { popupColor } }) : null)}
          />
        )}
        {/*
         * A stamp Type's color mode, kept on the snapshots that follow it: in words, edited in
         *             Colors…, as the Inspector's Snapshot section.
         */}
        {kind === 'stamp' && (
          <FieldPanelRow
            title="Snapshot colors"
            description="How the snapshots of this type draw their colors; Colors… on a snapshot makes its own."
            trailing={[
              <FieldIconButton
                key="colors"
                label="Edit snapshot colors"
                data-type-snapshot-colors
                onClick={() => setColorsOpen(true)}
              >
                <Pencil />
              </FieldIconButton>,
            ]}
          >
            <FieldInputAdapter
              kind="text"
              aria-label="Snapshot colors"
              className="min-w-0"
              readOnly
              value={colorsText}
              title={colorsText}
            />
          </FieldPanelRow>
        )}
        {markupTypeFieldApplies(kind, 'labelText') && document && (
          <PdfTypeLabelField
            document={document}
            kind={kind}
            follower={document.records.markups.find((markup) => markup.markupTypeId === type.id)}
            value={type.labelText ?? ''}
            own={false}
            // The followers' label font in the row's editor.
            {...(markupTypeFieldApplies(kind, 'labelFont')
              ? { look: labelFontLook(labelFontStatesOf(type.labelFont)) }
              : {})}
            onCommit={(labelText) => write({ labelText: labelText || null })}
            onCommitLook={(labelFont) => write({ labelFont })}
          />
        )}
        {/* When the followers' moved labels draw a leader. */}
        {markupTypeFieldApplies(kind, 'labelText') && (
          <PdfSelectField
            label="Leader"
            description="When a moved label draws a line back to its markup."
            state={known(type.labelLeader ?? 'away')}
            gallery={{ columns: 2 }}
            options={LABEL_LEADER_GALLERY_OPTIONS}
            onCommit={(labelLeader) => write({ labelLeader })}
          />
        )}
      </FieldPanel>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {kind === 'stamp' && (
        <SnapshotColorsDialog
          markupIds={colorsOpen ? colorFollowers : null}
          initial={pictureColors}
          reset={resetSnapshotColors}
          onApply={(colors) => {
            const refusal = write({ pictureColors: colors })
            if (!refusal) setColorsOpen(false)
            return refusal
          }}
          onCancel={() => setColorsOpen(false)}
        />
      )}
    </>
  )
}
