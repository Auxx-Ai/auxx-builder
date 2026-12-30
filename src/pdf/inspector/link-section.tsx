/**
 * The Inspector's Link section (PDF-5 plan; P5-d): for one selected link, where it goes and its
 * hotspot's shape, with **Edit link** opening the link dialog (the app's). Several links show their
 * count; Edit link takes one.
 *
 * Its **Appearance** group edits every selected link at once: Appearance (Hidden, Outline,
 * Underline, Highlight), the shared Line row for Outline and Underline, Fill for Highlight, each
 * with its own opacity in its color's popover (a Hidden link has neither), and Hover. Switching to
 * a look the link has no line or fill for gives it the policy's (`setLinksAppearanceMutation`).
 */
import { Button } from '../../ui/components/button'
import { galleryPicture } from '../../ui/gallery-pictures'
import { InspectorSection } from '../../ui/inspector-section'
import {
  LINK_APPEARANCE_LABELS,
  LINK_HOVER_LABELS,
  setLinksAppearanceMutation,
  setLinksHoverMutation,
} from '../commands/link-look'
import { type PdfMarkupPatch, updateMarkupsMutation } from '../commands/markups'
import { describeLinkAction } from '../links/targets'
import type { PdfDocument } from '../model/document'
import { PDF_LINK_APPEARANCES, PDF_LINK_HOVERS } from '../model/link'
import type { PdfMarkup } from '../model/markup'
import {
  PdfColorField,
  type PdfFieldOption,
  PdfLineStyleField,
  PdfOutputRow,
  PdfSelectField,
} from './fields'
import { linkLookFieldStates, type PdfLinkLookFieldStates } from './link-fields'
import {
  fillOpacityPatch,
  lineOpacityPatch,
  lineWidthPatch,
  lineWidthPt,
  opacityPercent,
  type PdfFieldState,
} from './markup-fields'
import type { PdfRunCommand } from './run-command'

const SHAPE_LABELS = { rectangle: 'Rectangle', ellipse: 'Ellipse', polygon: 'Polygon' } as const

/** Options with their gallery tile pictures, `prefix/<value>`. */
const options = <V extends string>(
  values: readonly V[],
  labels: Readonly<Record<V, string>>,
  picturePrefix: string,
): PdfFieldOption<V>[] =>
  values.map((value) => ({
    value,
    label: labels[value],
    picture: galleryPicture(`${picturePrefix}/${value}`),
  }))

const APPEARANCE_OPTIONS = options(PDF_LINK_APPEARANCES, LINK_APPEARANCE_LABELS, 'link-appearance')
const HOVER_OPTIONS = options(PDF_LINK_HOVERS, LINK_HOVER_LABELS, 'link-hover')

const mapped = <V, W>(state: PdfFieldState<V>, map: (value: V) => W): PdfFieldState<W> =>
  state.mixed || state.value === undefined
    ? { value: undefined, mixed: state.mixed }
    : { value: map(state.value), mixed: false }

export function PdfLinkSection({
  document,
  links,
  readOnly,
  run,
  onEditLink,
}: {
  document: PdfDocument
  /** The selected links (markups of kind `link`). */
  links: readonly PdfMarkup[]
  readOnly: boolean
  /** Writes the Appearance group's edits; absent: the group is not shown. */
  run?: PdfRunCommand
  /** Opens the link dialog for a link; absent: no Edit link. */
  onEditLink?: (markupId: string) => void
}) {
  const single = links.length === 1 && links[0].kind === 'link' ? links[0] : null
  const look = linkLookFieldStates(links)
  return (
    <InspectorSection
      title="Link"
      actions={
        single && onEditLink ? (
          <Button
            variant="ghost"
            size="xs"
            data-testid="pdf-edit-link"
            disabled={readOnly}
            onClick={() => onEditLink(single.id)}
          >
            Edit link
          </Button>
        ) : undefined
      }
    >
      {single ? (
        <>
          <PdfOutputRow
            label="Action"
            value={describeLinkAction(document, single.geometry.action)}
            description="What a click on the link opens. ⌘/Ctrl-click selects it instead."
          />
          <PdfOutputRow label="Shape" value={SHAPE_LABELS[single.geometry.shape]} />
        </>
      ) : (
        <PdfOutputRow label="Links" value={`${links.length} selected`} />
      )}
      {look && run && (
        <PdfLinkAppearanceFields look={look} readOnly={readOnly || look.anyLocked} run={run} />
      )}
    </InspectorSection>
  )
}

/** The Appearance group (LK11) over the selected links. */
function PdfLinkAppearanceFields({
  look,
  readOnly,
  run,
}: {
  look: PdfLinkLookFieldStates
  readOnly: boolean
  run: PdfRunCommand
}) {
  const write = (patch: PdfMarkupPatch) => run(updateMarkupsMutation(look.ids, patch))
  const opacity = mapped(look.opacity, opacityPercent)
  const fillOpacity = mapped(look.fillOpacity, opacityPercent)
  return (
    <>
      <PdfSelectField
        label="Appearance"
        description="How the link shows on the page: nothing, its outline, a line under it, or a filled highlight."
        state={look.appearance}
        options={APPEARANCE_OPTIONS}
        gallery={{ columns: 2 }}
        disabled={readOnly}
        onCommit={(appearance) => run(setLinksAppearanceMutation(look.ids, appearance))}
      />
      {look.lined && (
        <PdfLineStyleField
          disabled={readOnly}
          widthPt={mapped(look.lineWidthMm, lineWidthPt)}
          pattern={look.linePattern}
          color={look.strokeColor}
          colorLabel={look.filled ? 'Line color' : 'Color'}
          allowNone
          opacity={{
            percent: opacity.value,
            mixed: opacity.mixed,
            onCommit: (percent) => write(lineOpacityPatch(percent)),
            onCommitWithColor: (strokeColor, percent) =>
              write({ style: { strokeColor, ...lineOpacityPatch(percent).style } }),
          }}
          onCommitWidth={(pt) => write(lineWidthPatch(pt))}
          onCommitPattern={(linePattern) => write({ style: { linePattern } })}
          onCommitColor={(strokeColor) => write({ style: { strokeColor } })}
        />
      )}
      {look.filled && (
        <PdfColorField
          label="Fill color"
          state={look.fillColor}
          allowNone
          disabled={readOnly}
          opacity={{
            percent: fillOpacity.value,
            mixed: fillOpacity.mixed,
            onCommit: (percent) => write(fillOpacityPatch(percent)),
            onCommitWithColor: (fillColor, percent) =>
              write({ style: { fillColor, ...fillOpacityPatch(percent).style } }),
          }}
          onCommit={(fillColor) => write({ style: { fillColor } })}
        />
      )}
      <PdfSelectField
        label="Hover"
        description="How the link shows under the pointer."
        state={look.hover}
        options={HOVER_OPTIONS}
        gallery={{ columns: 3 }}
        disabled={readOnly}
        onCommit={(hover) => run(setLinksHoverMutation(look.ids, hover))}
      />
    </>
  )
}
