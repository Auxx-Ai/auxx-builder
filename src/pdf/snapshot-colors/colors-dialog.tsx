/**
 * Colors…: Bluebeam's Change Colors on the selected snapshots. A Mode select and the mode's
 * controls (the threshold of Black & White, the color of Colorize, the rows of Modify Colors: a
 * source swatch, a target swatch with None and a tolerance), Make white transparent, and Reset (no
 * mode, white transparent). Every change is drawn on the page at once (`setSnapshotColorsPreview`);
 * OK writes the same colors on every selected snapshot in one undo step, Cancel leaves them as they
 * were.
 *
 * A source color can be picked from the page (the pipette; `PSA-4` item 6): the dialog closes while
 * the pipette runs, so the page can be clicked, and opens again when it ends, its colors kept.
 * Meanwhile the snapshots are drawn as cut (no mode, white kept), so the pipette samples the colors
 * a Modify row matches, not the previewed result.
 */
import { Plus, Trash2 } from 'lucide-react'
import { type Dispatch, type SetStateAction, useEffect, useState } from 'react'
import { Button } from '../../ui/components/button'
import { Dialog, DialogContent, DialogFooter } from '../../ui/components/dialog'
import { DialogNav } from '../../ui/components/dialog-nav'
import { IconButton } from '../../ui/components/icon-button'
import { Kbd } from '../../ui/components/kbd'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { galleryPicture } from '../../ui/gallery-pictures'
import {
  DEFAULT_BLACK_AND_WHITE_THRESHOLD,
  DEFAULT_COLORIZE_COLOR,
  normalizePictureColors,
  type PdfPictureColorMode,
  type PdfPictureColorRow,
  type PdfPictureColors,
} from '../color-processing/colors'
import {
  PdfCheckboxField,
  PdfColorField,
  PdfColorPopover,
  PdfPercentSliderField,
  PdfPipetteOriginContext,
  PdfSelectField,
} from '../inspector/fields'
import { usePdfPipette } from '../interaction/pipette'
import { SNAPSHOT_COLOR_MODE_OPTIONS } from './commands'
import { setSnapshotColorsPreview } from './preview'

/** The modes as gallery tiles, a landscape in each mode. */
const MODE_OPTIONS = SNAPSHOT_COLOR_MODE_OPTIONS.map((option) => ({
  ...option,
  picture: galleryPicture(`color-mode/${option.value}`),
}))

/** A new Modify Colors row: white to None, the documented way to drop a background. */
const NEW_ROW: PdfPictureColorRow = { from: '#ffffff', to: null, tolerance: 10 }

/** The colors the snapshots are drawn with while the pipette samples the page: as cut. */
const AS_CUT = Object.freeze({ mode: 'none', whiteTransparent: false }) as PdfPictureColors

export interface SnapshotColorsDialogProps {
  /** The snapshots edited (ids); null: closed. */
  markupIds: readonly string[] | null
  /** What the dialog opens with (`snapshotColorsOf`). */
  initial: PdfPictureColors
  /** The snapshots differ in their colors: OK gives them all the shown ones. */
  mixed?: boolean
  /** What Reset goes back to (`resetSnapshotColors`). */
  reset: () => PdfPictureColors
  /** Writes the colors on the snapshots; resolves with the refusal, or null once written. */
  onApply(colors: PdfPictureColors): string | null
  onCancel(): void
}

export function SnapshotColorsDialog(props: SnapshotColorsDialogProps) {
  const open = props.markupIds !== null
  // The pipette can only have been started from this dialog while it is open (it is modal).
  const picking = usePdfPipette().request !== null
  // The edited colors live here, not in the contents, so they outlive the pipette closing the
  // dialog; they start from `initial` each time the dialog opens.
  const [colors, setColors] = useState<PdfPictureColors>(() => structuredClone(props.initial))
  const [failure, setFailure] = useState<string | null>(null)
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setColors(structuredClone(props.initial))
      setFailure(null)
    }
  }
  // The page shows the dialog's colors while it is open (the live preview).
  useEffect(() => {
    if (!props.markupIds) return
    setSnapshotColorsPreview({
      ids: props.markupIds,
      colors: picking ? AS_CUT : normalizePictureColors(colors),
    })
  }, [colors, props.markupIds, picking])
  useEffect(() => (open ? () => setSnapshotColorsPreview(null) : undefined), [open])
  return (
    <Dialog open={open && !picking} onOpenChange={(next) => !next && props.onCancel()}>
      <DialogContent position="tc" innerClassName="p-0">
        <DialogNav
          title="Colors"
          description="Draw the snapshot in grayscale, black and white, one color or with colors swapped, and make its white transparent."
          crumbs={[{ label: 'Colors' }]}
        />
        {open && (
          // Color fields here offer the pipette; the dialog closes while it runs.
          <PdfPipetteOriginContext.Provider value="dialog">
            <SnapshotColorsContents
              {...props}
              colors={colors}
              setColors={setColors}
              failure={failure}
              setFailure={setFailure}
            />
          </PdfPipetteOriginContext.Provider>
        )}
      </DialogContent>
    </Dialog>
  )
}

function SnapshotColorsContents(
  props: SnapshotColorsDialogProps & {
    colors: PdfPictureColors
    setColors: Dispatch<SetStateAction<PdfPictureColors>>
    failure: string | null
    setFailure: (failure: string | null) => void
  },
) {
  const { colors, setColors, failure, setFailure } = props
  const change = (next: Partial<PdfPictureColors>) => {
    setColors((current) => ({ ...current, ...next }))
    return null
  }
  const setMode = (mode: PdfPictureColorMode) =>
    change({
      mode,
      ...(mode === 'black-and-white' && colors.threshold === undefined
        ? { threshold: DEFAULT_BLACK_AND_WHITE_THRESHOLD }
        : {}),
      ...(mode === 'colorize' && !colors.color ? { color: DEFAULT_COLORIZE_COLOR } : {}),
      ...(mode === 'modify' && !colors.rows?.length ? { rows: [{ ...NEW_ROW }] } : {}),
    })
  const rows = colors.rows ?? []
  const setRow = (index: number, row: Partial<PdfPictureColorRow>) =>
    change({ rows: rows.map((each, at) => (at === index ? { ...each, ...row } : each)) })
  const apply = () => {
    const message = props.onApply(normalizePictureColors(colors))
    setFailure(message)
  }
  return (
    <>
      <div className="px-5 py-3">
        <FieldPanel orientation="horizontal" defaultLabelWidth={140}>
          <PdfSelectField
            label="Mode"
            description="How the snapshot's colors are drawn."
            state={{ value: colors.mode, mixed: false }}
            options={MODE_OPTIONS}
            gallery={{ columns: 3 }}
            onCommit={setMode}
          />
          {colors.mode === 'black-and-white' && (
            <PdfPercentSliderField
              label="Threshold"
              description="A color at least this light becomes white, a darker one black."
              state={{
                value: Math.round((colors.threshold ?? DEFAULT_BLACK_AND_WHITE_THRESHOLD) * 100),
                mixed: false,
              }}
              onCommit={(percent) => change({ threshold: percent / 100 })}
            />
          )}
          {colors.mode === 'colorize' && (
            <PdfColorField
              label="Color"
              description="Black becomes this color, white stays white."
              state={{ value: colors.color ?? DEFAULT_COLORIZE_COLOR, mixed: false }}
              onCommit={(color) => (color ? change({ color }) : 'Pick a color.')}
            />
          )}
          {colors.mode === 'modify' && (
            <FieldPanelRow
              title="Colors"
              description="Each source color, within its tolerance (0 to 255 per channel), becomes its target; None leaves it out. The first matching row applies."
            >
              <div className="flex w-full flex-col gap-1 px-1" role="list" aria-label="Color rows">
                {rows.map((row, index) => (
                  <div
                    key={index}
                    role="listitem"
                    className="flex items-center gap-1"
                    data-color-row={index}
                  >
                    <PdfColorPopover
                      label={`Source color ${index + 1}`}
                      state={{ value: row.from, mixed: false }}
                      triggerClassName="size-6 p-0"
                      onCommit={(from) => (from ? setRow(index, { from }) : 'Pick a color.')}
                      onError={setFailure}
                    >
                      {(value) => <Swatch color={value ?? null} />}
                    </PdfColorPopover>
                    <span aria-hidden="true" className="text-muted-foreground text-xs">
                      →
                    </span>
                    <PdfColorPopover
                      label={`Target color ${index + 1}`}
                      state={{ value: row.to, mixed: false }}
                      allowNone
                      triggerClassName="size-6 p-0"
                      onCommit={(to) => setRow(index, { to })}
                      onError={setFailure}
                    >
                      {(value) => <Swatch color={value ?? null} />}
                    </PdfColorPopover>
                    <div className="w-20">
                      <FieldInputAdapter
                        kind="number"
                        aria-label={`Tolerance ${index + 1}`}
                        value={row.tolerance}
                        min={0}
                        max={255}
                        integer
                        onValueChange={(tolerance) => {
                          if (tolerance !== undefined) setRow(index, { tolerance })
                        }}
                      />
                    </div>
                    <IconButton
                      size="icon-xs"
                      variant="ghost"
                      label="Remove row"
                      onClick={() => change({ rows: rows.filter((_, at) => at !== index) })}
                    >
                      <Trash2 />
                    </IconButton>
                  </div>
                ))}
                <Button
                  variant="ghost"
                  size="sm"
                  className="self-start"
                  onClick={() => change({ rows: [...rows, { ...NEW_ROW }] })}
                >
                  <Plus /> Add row
                </Button>
              </div>
            </FieldPanelRow>
          )}
          <PdfCheckboxField
            label="Make white transparent"
            description="White behind the drawing becomes transparent; small white shapes on a vector page (wipeouts, masks) stay."
            state={{ value: colors.whiteTransparent, mixed: false }}
            onCommit={(whiteTransparent) => change({ whiteTransparent })}
          />
        </FieldPanel>
        {props.mixed && (
          <p className="mt-2 text-muted-foreground text-xs">
            The selected snapshots differ; OK gives them all these colors.
          </p>
        )}
      </div>
      <DialogFooter className="shrink-0 border-t px-4 py-1 sm:flex-col sm:items-stretch">
        {failure && (
          <p role="alert" className="error">
            {failure}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="mr-auto"
            onClick={() => setColors(props.reset())}
          >
            Reset
          </Button>
          <Button variant="ghost" size="sm" aria-label="Cancel" onClick={props.onCancel}>
            Cancel <Kbd shortcut="esc" variant="ghost" size="sm" />
          </Button>
          <Button data-dialog-submit variant="outline" size="sm" aria-label="OK" onClick={apply}>
            OK
          </Button>
        </div>
      </DialogFooter>
    </>
  )
}

/** A color's swatch; None crossed out. */
function Swatch({ color }: { color: string | null }) {
  return (
    <span
      aria-hidden="true"
      className="relative size-4 shrink-0 overflow-hidden rounded-full border border-primary-300"
      style={{ background: color ?? 'transparent' }}
    >
      {color === null && (
        <span className="absolute top-1/2 left-[-2px] h-px w-[calc(100%+4px)] -rotate-45 bg-destructive" />
      )}
    </span>
  )
}
