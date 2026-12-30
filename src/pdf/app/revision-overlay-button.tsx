/**
 * Rev ▾ of the scene toolbar: its own group before the Levels group, `[Snap] [100CD ▾] [Levels ▾]
 * [Overlay ▾]`, labelled with the revision shown by its issue. On a project's sheet with more than
 * one revision it opens the sheet's revisions newest first (the sheet history's rows,
 * `tabSheetHistory`), the current one marked, the one shown checked: an earlier one is Open
 * revision (the Versions view), the current one is Back. Overlaying a revision is the Overlay
 * menu's Revision ▸ (OV3). Off with its reason on a sheet with one revision or outside a project's
 * sheets. Its tooltip starts with what the latest issue changed on the sheet (the line the project
 * sheets bar showed until October 23). The model is `revisionPicker`; the Versions view shows the
 * same button in its footer. The list is a record picker with Check revision links… in its footer.
 * Right after it, the Changes toggle of the sheet's change clouds with their count
 * (`./changes-toggle-button.tsx`), absent on a sheet with none.
 */
import { ChevronDown, Link2 } from 'lucide-react'
import { memo, useMemo } from 'react'
import { IconButton } from '../../ui/components/icon-button'
import { RecordPicker, type RecordPickerGroup } from '../../ui/record-picker'
import type { RevisionPicker } from '../overlay/revision-overlay'
import type { ChangesToggle } from './changes-toggle'
import { ChangesToggleButton } from './changes-toggle-button'

export const RevisionOverlayButton = memo(function RevisionOverlayButton({
  model,
  changes = null,
  onCheckLinks,
}: {
  model: RevisionPicker
  /** The Changes toggle; absent or null: no regions on the sheet, no button. */
  changes?: ChangesToggle | null
  /** The list's footer, Check revision links… (RL1); absent: no footer. */
  onCheckLinks?: () => void
}) {
  const checked = model.rows.find((row) => row.checked)?.pageId ?? ''
  const groups = useMemo<RecordPickerGroup[]>(
    () => [
      {
        id: 'revisions',
        heading: 'Revisions',
        options: model.rows.map((row) => ({
          value: row.pageId,
          title: row.label,
          secondary: row.current ? 'Current' : undefined,
          itemProps: {
            'data-revision-pick': row.pageId,
            'data-revision-pick-current': row.current ? '' : undefined,
            'aria-checked': row.checked ? 'true' : 'false',
          },
        })),
      },
    ],
    [model.rows],
  )
  return (
    <div
      className="toolbar-group"
      role="group"
      aria-label="Revisions"
      data-toolbar-group="revision-overlay"
    >
      {/*
       * The tooltip belongs on the trigger itself, as the Levels and Overlay buttons: around the
       *           picker it is a React ancestor of the portalled list, so the search field's focus bubbles
       *           to it and opens it.
       */}
      <RecordPicker
        aria-label={model.label}
        groups={groups}
        value={checked}
        onValueChange={model.onChoose}
        searchPlaceholder="Search revisions…"
        searchLabel="Search revisions"
        side="top"
        contentClassName="min-w-80"
        leaveFocusOnChoose
        footer={
          onCheckLinks
            ? {
                label: 'Check revision links…',
                icon: <Link2 />,
                onSelect: () => onCheckLinks(),
              }
            : undefined
        }
        trigger={
          <IconButton
            variant={model.earlier ? 'secondary' : 'ghost'}
            size="xs"
            label={model.label}
            tooltip={model.tooltip}
            // The sheet's change line ("Rev 3 (Bulletin 3): 4 changes") above what a choice does or
            // why it cannot.
            tooltipContent={
              model.change ? (
                <span className="flex flex-col" data-revision-overlay-tooltip>
                  <span className="font-medium" data-sheet-change-text>
                    {model.change}
                  </span>
                  <span>{model.tooltip}</span>
                </span>
              ) : undefined
            }
            wrap={!!model.reason}
            disabled={!!model.reason}
            data-revision-overlay={model.reason ? 'off' : model.earlier ? 'earlier' : 'current'}
            data-sheet-change-line={model.change ?? undefined}
          >
            {model.label} <ChevronDown size={12} />
          </IconButton>
        }
      />
      {changes && <ChangesToggleButton model={changes} />}
    </div>
  )
})
