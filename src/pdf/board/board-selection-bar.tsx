/**
 * The board's selection bar, drawn as the PDF app's and the builder's selection bars are
 * (`EditorActionStatus` with `ActionBarButton`s in the context row and the fields in the options
 * row, `src/pdf/selection-bar/selection-bar.tsx`): one bar for whatever is selected on the board.
 *
 * - Clips: Edit sketch (once `DB-9b` registers it), Show markups, Pin version, References (n) (the
 *   References panel, BA20), Arrange references, Align to edge (Outside, Inside), Rename, Lock, Open source,
 *   Update, Keep and Compare where a newer page version waits, Delete; one clip's Name inline.
 * - Connectors: their style, routing and label (`ConnectorFields`), Reset bends, Use board style,
 *   Set as board style, Delete.
 * - Markups: Edit text, Lock, Delete; their style is the Inspector's (`PdfMarkupInspector`).
 * - Perimeter strips: the band height, Delete.
 * - Mixed kinds: Lock where every item has one, Delete.
 *
 * The commands and their availability come from `resolveBoardSelectionBar` (`commands.bar.model`);
 * each runs through `commands.bar.run` as one undo step. Switches show Mixed over several items.
 */
import { ChevronDown } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { BoardDocument } from '../../board/document'
import { type BoardClip, boardItemLocked, type BoardStrip } from '../../board/model'
import { BOARD_STRIPS } from '../../board/strips'
import { ActionBarField } from '../../shell/ui/action-bar-field'
import { ActionBarButton, EditorActionStatus } from '../../shell/ui/editor-action-status'
import { actionIcon, type ColourIconId } from '../../ui/colour-icons/action-icon'
import { Button } from '../../ui/components/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { useCommittedText } from '../../ui/use-committed-text'
import {
  BOARD_BAR_KEYS,
  type BoardBarCommand,
  type BoardBarEntry,
  boardBarCommandLabel,
} from './board-bar-model'
import type { PdfDisplayUnits } from '../app/format'
import type { BoardStore } from './board-store'
import { formatBoardLength } from './board-units'
import { ConnectorFields } from './connector-bar'
import { editConnectors, setBoardConnectorStyle, setStripHeight } from './edits'
import type { BoardCommands } from './use-board-commands'

/** The colour icon id of each command, shared with the right-click menu. */
export const BOARD_BAR_ICONS: Readonly<Record<BoardBarCommand, ColourIconId>> = {
  'edit-sketch': 'edit-sketch',
  'show-markups': 'markups-pdf',
  pin: 'lock',
  references: 'references',
  arrange: 'layout-four',
  'align-edge': 'align',
  rename: 'edit-text',
  lock: 'lock',
  'open-source': 'doc-pdf',
  update: 'reload-links',
  keep: 'finish-group',
  compare: 'compare',
  'reset-bends': 'reset-hide-isolate',
  'use-board-style': 'match-type',
  'set-board-style': 'match-type',
  'edit-text': 'edit-text',
  delete: 'delete',
}

/** The pixel size the bar and the right-click menu draw a command's icon at (CI4). */
export const BOARD_BAR_ICON_SIZE = 16

/** Tooltips beyond the label. */
const TOOLTIPS: Partial<Record<BoardBarCommand, string>> = {
  'edit-sketch': 'Edit the clip’s outline, holes and masks in place on the board',
  'show-markups': 'Draw the source page’s markups on the clip',
  pin: 'Keep the clip on its page version (no Newer version badge)',
  references: 'Show the views the clip’s callouts name, and which are on the board',
  arrange: 'Place the clip’s references not placed around it',
  'open-source': 'Open the clip’s page at its region',
  update: 'Take the newer version of the page',
  keep: 'Keep this version; the badge goes until the next version',
  compare: 'Compare this version with the newer one',
  lock: 'Locked items are not moved, turned, zoomed, edited or deleted',
}

/** A switch's `aria-pressed`: Mixed over several items. */
const pressedOf = (entry: BoardBarEntry): boolean | 'mixed' | undefined =>
  entry.toggle === undefined
    ? undefined
    : entry.toggle === 'mixed'
      ? 'mixed'
      : entry.toggle === 'on'

export interface BoardSelectionBarProps {
  board: BoardDocument
  store: BoardStore
  commands: BoardCommands
  readOnly?: boolean
  /** The display units of lengths (the project's; mm by default). */
  units?: PdfDisplayUnits
}

export function BoardSelectionBar(props: BoardSelectionBarProps) {
  const { board, store, commands } = props
  const model = commands.bar.model
  if (!model) return null
  const count = model.items.length
  const button = (entry: BoardBarEntry) => {
    const label = boardBarCommandLabel(entry, count, commands.references.count)
    const pressed = pressedOf(entry)
    const shared = {
      label,
      tooltip: TOOLTIPS[entry.id] ? `${label}: ${TOOLTIPS[entry.id]}` : undefined,
      icon: actionIcon(BOARD_BAR_ICONS[entry.id], BOARD_BAR_ICON_SIZE),
      iconOnly: entry.id !== 'delete' && entry.id !== 'update' && entry.id !== 'keep',
      disabled: !!entry.disabledReason,
      disabledReason: entry.disabledReason ?? undefined,
      barKey: BOARD_BAR_KEYS[entry.id],
      'data-board-bar-command': entry.id,
      ...(pressed !== undefined ? { pressed: pressed === true, 'aria-pressed': pressed } : {}),
    }
    if (entry.id === 'align-edge')
      return (
        <DropdownMenu key={entry.id}>
          <DropdownMenuTrigger asChild disabled={!!entry.disabledReason}>
            <ActionBarButton {...shared} aria-haspopup="menu" data-board-align-edge="" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>Turn parallel to the edge and lay beside it</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => commands.layout.alignToEdge('outside')}>
              Outside the plan
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => commands.layout.alignToEdge('inside')}>
              Inside the plan
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )
    const run = () => commands.bar.run(entry.id)
    if (entry.id === 'references')
      return (
        <ActionBarButton
          key={entry.id}
          {...shared}
          iconOnly={false}
          aria-pressed={commands.references.open}
          data-board-references-button=""
          onClick={run}
        />
      )
    return (
      <ActionBarButton
        key={entry.id}
        {...shared}
        {...(entry.id === 'pin' ? { 'data-board-pin': '' } : {})}
        {...(entry.id === 'arrange' ? { 'data-board-arrange': '' } : {})}
        onClick={run}
      />
    )
  }
  const clips = model.items.filter((item): item is BoardClip => item.kind === 'clip')
  const singleClip = model.kind === 'clip' && clips.length === 1 ? clips[0] : null
  const connectors = commands.selected.connectors
  const strips = model.items.filter((item): item is BoardStrip => item.kind === 'strip')
  const options = singleClip ? (
    <ClipNameField
      clip={singleClip}
      focusRequest={commands.bar.renameRequest}
      disabled={props.readOnly || boardItemLocked(singleClip)}
      onRename={(name) => commands.items.rename(singleClip.id, name)}
    />
  ) : model.kind === 'connector' ? (
    <ConnectorFields
      connectors={connectors}
      boardStyle={board.settings.connectorStyle}
      readOnly={props.readOnly}
      onEdit={(patch, label) =>
        store.run(
          editConnectors(
            connectors.map((item) => item.id),
            patch,
          ),
          label,
        )
      }
      onBoardStyle={(style, label) => store.run(setBoardConnectorStyle(style), label)}
    />
  ) : model.kind === 'strip' ? (
    <StripHeightField strips={strips} store={store} units={props.units ?? 'mm'} />
  ) : undefined
  return (
    <EditorActionStatus
      aria-label={model.label}
      className="board-selection-bar"
      rootProps={{ style: { top: 0 }, 'data-board-selection-bar': model.kind ?? 'mixed' } as never}
      title={model.title}
      commands={<>{model.commands.map(button)}</>}
      options={options}
    />
  )
}

/** One clip's name, edited in place (DB20's Rename): blank goes back to the view's title. */
function ClipNameField({
  clip,
  focusRequest,
  disabled,
  onRename,
}: {
  clip: BoardClip
  /** Changes when Rename asks for the field (the bar's button, the menu). */
  focusRequest: number
  disabled?: boolean
  onRename(name: string): void
}) {
  const input = useRef<HTMLInputElement | null>(null)
  const seen = useRef(focusRequest)
  useEffect(() => {
    if (seen.current === focusRequest) return
    seen.current = focusRequest
    // After the menu that asked has closed and given the focus back.
    const timer = window.setTimeout(() => {
      input.current?.focus()
      input.current?.select()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [focusRequest])
  const text = useCommittedText({
    value: clip.name ?? '',
    apply: (value) => {
      onRename(value)
      return null
    },
    enter: { preventDefault: true, commit: false, blur: true },
    escape: { preventDefault: true, stopPropagation: true },
    ignoreComposing: true,
  })
  return (
    <ActionBarField label="Name" width="select">
      <input
        ref={input}
        aria-label="Clip name"
        className="builder-field-input"
        placeholder={clip.source.viewRef?.title || 'Page'}
        spellCheck={false}
        disabled={disabled}
        data-board-clip-name=""
        {...text.inputProps}
      />
    </ActionBarField>
  )
}

/** The band height of the selected perimeter strips (DB16). */
function StripHeightField({
  strips,
  store,
  units,
}: {
  strips: readonly BoardStrip[]
  store: BoardStore
  units: PdfDisplayUnits
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="xs" data-board-strip-height="">
          Band {strips.length === 1 ? formatBoardLength(strips[0].heightMm, units) : ''}
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>Band height on the board</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={strips.length === 1 ? String(strips[0].heightMm) : ''}
          onValueChange={(value) =>
            store.run((draft, base) => {
              for (const strip of strips) setStripHeight(strip.id, Number(value))(draft, base)
            }, 'Band height')
          }
        >
          {BOARD_STRIPS.heightsMm.map((height) => (
            <DropdownMenuRadioItem key={height} value={String(height)}>
              {formatBoardLength(height, units)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
