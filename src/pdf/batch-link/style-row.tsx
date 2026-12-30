/**
 * Batch Link's Style of new links row and Restyle updated links switch: the links a run makes take
 * this style, which starts from the link style remembered in this browser; updated links keep
 * theirs unless the switch is on.
 */
import { ColorPopover } from '../../ui/color-popover/color-popover'
import { Switch } from '../../ui/components/switch'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import {
  LINK_APPEARANCE_LABELS,
  LINK_HOVER_LABELS,
  linkAppearanceLined,
  withLinkAppearance,
} from '../commands/link-look'
import {
  PDF_LINK_APPEARANCES,
  PDF_LINK_HOVERS,
  type PdfLinkAppearance,
  type PdfLinkHover,
  type PdfLinkStyle,
} from '../model/link'

export function BatchLinkStyleRow({
  look,
  onLook,
  restyle,
  onRestyle,
}: {
  look: PdfLinkStyle
  onLook: (look: PdfLinkStyle) => void
  restyle: boolean
  onRestyle: (on: boolean) => void
}) {
  const lined = linkAppearanceLined(look.appearance)
  const filled = look.appearance === 'highlight'
  const color = lined ? look.style.strokeColor : filled ? look.style.fillColor : null
  return (
    <FieldPanel orientation="horizontal" defaultLabelWidth={150} className="min-w-0">
      <FieldPanelRow title="Style of new links">
        <div className="flex items-center gap-2" data-testid="pdf-batch-link-style">
          <FieldInputAdapter
            kind="select"
            aria-label="Appearance of new links"
            value={look.appearance}
            onValueChange={(value) => onLook(withLinkAppearance(look, value as PdfLinkAppearance))}
          >
            {PDF_LINK_APPEARANCES.map((appearance) => (
              <option key={appearance} value={appearance}>
                {LINK_APPEARANCE_LABELS[appearance]}
              </option>
            ))}
          </FieldInputAdapter>
          {(lined || filled) && (
            <ColorPopover
              label={lined ? 'Line color of new links' : 'Fill of new links'}
              value={color ?? null}
              triggerTitle
              triggerClassName="size-5 shrink-0 rounded-sm border p-0"
              opacity={{
                percent: Math.round((lined ? look.style.opacity : look.style.fillOpacity) * 100),
                mixed: false,
                min: 1,
                onCommit: (percent) => {
                  const opacity = percent / 100
                  onLook({
                    ...look,
                    style: {
                      ...look.style,
                      ...(lined ? { opacity } : { fillOpacity: opacity }),
                    },
                  })
                  return null
                },
                onCommitWithColor: (picked, percent) => {
                  const opacity = percent / 100
                  onLook({
                    ...look,
                    style: {
                      ...look.style,
                      ...(lined
                        ? { strokeColor: picked, opacity }
                        : { fillColor: picked, fillOpacity: opacity }),
                    },
                  })
                  return null
                },
              }}
              onPick={(picked) =>
                picked &&
                onLook({
                  ...look,
                  style: lined
                    ? { ...look.style, strokeColor: picked }
                    : { ...look.style, fillColor: picked },
                })
              }
            >
              <span
                className="block size-full rounded-sm"
                style={{ background: color ?? 'transparent' }}
              />
            </ColorPopover>
          )}
          <FieldInputAdapter
            kind="select"
            aria-label="Hover of new links"
            value={look.hover}
            onValueChange={(value) => onLook({ ...look, hover: value as PdfLinkHover })}
          >
            {PDF_LINK_HOVERS.map((hover) => (
              <option key={hover} value={hover}>
                {`Hover: ${LINK_HOVER_LABELS[hover]}`}
              </option>
            ))}
          </FieldInputAdapter>
        </div>
      </FieldPanelRow>
      <FieldPanelRow
        title="Restyle updated links"
        description="Off: links a run updates keep their style."
      >
        <div className="flex h-7 items-center px-2">
          <Switch
            aria-label="Restyle updated links"
            data-testid="pdf-batch-link-restyle"
            checked={restyle}
            onCheckedChange={onRestyle}
          />
        </div>
      </FieldPanelRow>
    </FieldPanel>
  )
}
