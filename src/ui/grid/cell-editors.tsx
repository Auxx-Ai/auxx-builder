/**
 * The editors the grid opens on a cell, in its overlay layer: text and numbers, a formula, a
 * host's picker, and a plain list of choices.
 */
import { Command } from 'cmdk'
import { Popover } from 'radix-ui'
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { isHTMLElement } from '../../app-windows/dom-guards'
import { ownerWindow } from '../../app-windows/owner'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { useTouchPointer } from '../lib/pointer-kind'
import { cn } from '../lib/utils'
import { cellKeyboard, openingSelection, SUM_SIGNS, withSign } from './cell-keyboard'
import { formulaKeyDraft } from './formula-edit'
import { CellKeys } from './cell-keys'
import type {
  GridChoice,
  GridColumn,
  GridField,
  GridFormulaEditor,
  GridFormulaPointHandler,
  GridPicker,
} from './fields'
import type { MoveKey } from './range'
import type { EditingState } from './selection-store'

/** What an open editor asks of the grid. */
export interface CellEditorHost {
  onCommit(
    editing: EditingState,
    draft: string,
    move: { key: MoveKey; shift: boolean } | null,
  ): boolean
  onCancel(): void
  /** The text editor's draft became `=…`: the formula editor takes over; false where it cannot. */
  onFormula(editing: EditingState, draft: string): boolean
  /** CF16: the open formula editor's pointing handler (`GridFormulaEditorProps`). */
  registerPointing(handler: GridFormulaPointHandler): () => void
  /** ECS7: the strip under the open text editor (`DataGridProps.renderEditHint`). */
  editHint?: (editing: EditingState, draft: string, close: () => void) => ReactNode
  /** Quick math's result for the open editor's text, or null. */
  calcPreview(editing: EditingState, draft: string): string | null
}

/** The editor `editing` opens, on the active cell's rectangle. */
export function OpenCellEditor({
  editing,
  style,
  columns,
  column,
  ...props
}: CellEditorHost & {
  editing: EditingState
  style: CSSProperties
  columns: readonly GridColumn[]
  /** The active cell's column. */
  column: GridColumn | undefined
}) {
  const key = `${editing.rowId}:${editing.columnId}`
  const shared = { editing, style, onCommit: props.onCommit, onCancel: props.onCancel }
  const formula = formulaOf(columns, editing)
  if (formula)
    return (
      <FormulaEditor
        key={`${key}:formula`}
        {...shared}
        formula={formula}
        registerPointing={props.registerPointing}
      />
    )
  const picker = pickerOf(columns, editing)
  const choices = choicesOf(columns, editing.columnId)
  const stays = !!columns.find(({ id }) => id === editing.columnId)?.stayOnChoice
  if (picker)
    return (
      <PickerEditor key={key} {...shared} choices={choices ?? []} picker={picker} stays={stays} />
    )
  if (choices) return <ChoiceEditor key={key} {...shared} choices={choices} stays={stays} />
  return (
    <CellEditor
      key={key}
      {...shared}
      align={column?.field.align ?? 'start'}
      field={column?.field}
      onFormula={column?.field.formula ? props.onFormula : undefined}
      hint={props.editHint}
      calcPreview={props.calcPreview}
    />
  )
}

/**
 * The inline editor (auxxai's line-grid `cell-input.tsx`: a draft, parsed on commit, Escape
 * reverts). Enter and Tab commit and move (Shift reverses); typed into, arrows commit and move too.
 * Keys that belong to an input method's composition are left to it.
 */
function CellEditor(props: {
  editing: EditingState
  style: CSSProperties
  align: 'start' | 'end'
  field: GridField | undefined
  onCommit: CellEditorHost['onCommit']
  onCancel(): void
  /** The field has a formula editor (`GridField.formula`): a draft of `=…` hands over to it. */
  onFormula?: CellEditorHost['onFormula']
  hint?: CellEditorHost['editHint']
  calcPreview?: CellEditorHost['calcPreview']
}) {
  const { editing, onCommit, onCancel } = props
  const touch = useTouchPointer()
  const [draft, setDraft] = useState(editing.initial)
  const [invalid, setInvalid] = useState(false)
  const [keyboard] = useState(() => cellKeyboard(props.field, editing.initial))
  const done = useRef(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const opened = useRef({ touch, typed: editing.typed })
  useLayoutEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.focus({ preventScroll: true })
    input.setSelectionRange(...openingSelection(input.value.length, opened.current))
  }, [])
  // `done` is set before committing: the commit moves the focus back to the grid, and the blur
  // that causes must not commit a second time (a second new line on the placeholder).
  const commit = (move: { key: MoveKey; shift: boolean } | null) => {
    if (done.current) return true
    done.current = true
    if (onCommit(editing, draft, move)) return true
    done.current = false
    setInvalid(true)
    return false
  }
  // ECS7: a button in the hint writes itself, so the editor closes without writing the draft.
  const close = () => {
    done.current = true
    onCancel()
  }
  const change = (next: string) => {
    // `done` first: the hand-over unmounts this input, and its blur must not commit.
    if (props.onFormula && next.startsWith('=')) {
      done.current = true
      if (props.onFormula(editing, next)) return
      done.current = false
    }
    setDraft(next)
    setInvalid(false)
  }
  const type = (sign: string) => {
    const input = inputRef.current
    if (!input) return
    const start = input.selectionStart ?? draft.length
    const next = withSign(draft, [start, input.selectionEnd ?? start], sign, !!props.field?.calc)
    change(next.draft)
    ownerWindow(input).requestAnimationFrame(() => input.setSelectionRange(next.at, next.at))
  }
  const hint = props.hint?.(editing, draft, close)
  const result = props.calcPreview?.(editing, draft) ?? null
  const { top, left, height, width } = props.style
  return (
    <>
      <input
        ref={inputRef}
        data-grid-editor=""
        inputMode={keyboard.inputMode}
        enterKeyHint="done"
        aria-label="Cell value"
        aria-invalid={invalid || undefined}
        value={draft}
        onChange={(e) => change(e.target.value)}
        onBlur={() => {
          // Leaving with a value that does not parse reverts the cell.
          if (!commit(null)) {
            done.current = true
            onCancel()
          }
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'Escape') {
            e.preventDefault()
            done.current = true
            onCancel()
          } else if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault()
            commit({ key: e.key, shift: e.shiftKey })
          } else if (
            editing.typed &&
            (e.key === 'ArrowUp' ||
              e.key === 'ArrowDown' ||
              e.key === 'ArrowLeft' ||
              e.key === 'ArrowRight')
          ) {
            e.preventDefault()
            commit({ key: e.key, shift: false })
          }
        }}
        className={cn(
          'absolute z-30 border-2 border-primary bg-background px-2 text-sm tabular-nums outline-none',
          // Safari zooms the page into smaller text.
          'pointer-coarse:text-base',
          props.align === 'end' && 'text-right',
          invalid && 'bg-destructive/10 ring-1 ring-destructive/60',
        )}
        style={props.style}
      />
      {touch && (
        <CellKeys
          editor={inputRef}
          signs={keyboard.signs}
          onSign={type}
          onFormula={
            props.onFormula &&
            (() => change(formulaKeyDraft(draft, editing.typed ? null : editing.initial)))
          }
          onCancel={close}
          onNext={() => commit({ key: 'Enter', shift: false })}
          onDone={() => commit(null)}
        />
      )}
      {result !== null && (
        // Quick math: the result the commit writes, over the editor's top edge at its end.
        <div
          aria-live="polite"
          data-grid-calc-preview=""
          className="pointer-events-none absolute z-30 rounded-sm bg-primary px-1.5 text-xs leading-5 text-primary-foreground tabular-nums shadow-sm"
          style={{
            top: (typeof top === 'number' ? top : 0) - 20,
            left: (typeof left === 'number' ? left : 0) + (typeof width === 'number' ? width : 0),
            transform: 'translateX(-100%)',
          }}
        >
          {result}
        </div>
      )}
      {hint ? (
        <div
          data-grid-edit-hint=""
          // A press in the strip keeps the focus in the editor, so it does not commit on blur.
          onPointerDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          className="absolute z-30 max-w-[480px]"
          style={{
            top:
              (typeof top === 'number' ? top : 0) + (typeof height === 'number' ? height : 0) + 2,
            left,
          }}
        >
          {hint}
        </div>
      ) : null}
    </>
  )
}

/** The list a choice column's editor offers, or undefined for other columns. */
function choicesOf(
  columns: readonly GridColumn[],
  columnId: string,
): readonly GridChoice[] | undefined {
  const field = columns.find((column) => column.id === columnId)?.field
  return field?.type === 'choice' ? (field.choices ?? []) : undefined
}

/** The formula editor `editing` opens (`GridField.formula`), when it is a formula's. */
function formulaOf(
  columns: readonly GridColumn[],
  editing: EditingState,
): GridFormulaEditor | undefined {
  if (!editing.formula) return undefined
  return columns.find((column) => column.id === editing.columnId)?.field.formula
}

/**
 * The editor of a formula cell (`GridField.formula`): the host's, drawn at the cell and widened
 * past a narrow one (`minWidth`), with the commit, Tab and Escape of the text editor and the
 * pointing hook (CF16). The commit's text goes through `onCommit` as a draft of `=…`, which
 * `editCommit` writes as a `GridFormulaValue`.
 */
function FormulaEditor(props: {
  editing: EditingState
  style: CSSProperties
  formula: GridFormulaEditor
  onCommit: CellEditorHost['onCommit']
  onCancel(): void
  registerPointing: CellEditorHost['registerPointing']
}) {
  const { editing, formula, onCommit, onCancel, registerPointing } = props
  const done = useRef(false)
  // `done` as in the text editor: a commit moves the focus to the grid, and the editor's blur that
  // causes must not commit again.
  const commit = (text: string, move: { key: MoveKey; shift: boolean } | null) => {
    if (done.current) return true
    done.current = true
    // The grid reads the draft as a formula whether or not the host kept its `=`.
    const draft = text.startsWith('=') ? text : `=${text}`
    if (onCommit(editing, draft, move)) return true
    done.current = false
    return false
  }
  const cancel = () => {
    if (done.current) return
    done.current = true
    onCancel()
  }
  const stop = (e: { stopPropagation(): void }) => e.stopPropagation()
  const touch = useTouchPointer()
  const root = useRef<HTMLDivElement | null>(null)
  const { top, left, height, width } = props.style
  const cellWidth = typeof width === 'number' ? width : 0
  return (
    <div
      ref={root}
      data-grid-editor=""
      data-grid-formula-editor=""
      className="absolute z-30"
      style={{ top, left, minHeight: height, width: Math.max(cellWidth, formula.minWidth ?? 320) }}
      onPointerDown={stop}
      onDoubleClick={stop}
      onContextMenu={stop}
      onKeyDown={stop}
    >
      {formula.render({
        rowId: editing.rowId,
        columnId: editing.columnId,
        initial: editing.initial,
        typed: editing.typed,
        onCommit: (text, options) =>
          commit(text, options?.move === false ? null : { key: 'Enter', shift: false }),
        onTab: (text, shift) => commit(text, { key: 'Tab', shift }),
        onCancel: cancel,
        registerPointing,
      })}
      {touch && (
        <CellKeys
          editor={root}
          signs={SUM_SIGNS}
          onSign={(sign) => root.current?.ownerDocument.execCommand('insertText', false, sign)}
          onCancel={cancel}
          // Leaving the editor commits it in place, or keeps it open with its error shown.
          onDone={() => {
            const focused = root.current?.ownerDocument.activeElement
            if (isHTMLElement(focused)) focused.blur()
          }}
        />
      )}
    </div>
  )
}

/** The picker `editing` opens: a choice cell's, or a text cell's unless it was opened by typing. */
function pickerOf(columns: readonly GridColumn[], editing: EditingState): GridPicker | undefined {
  const field = columns.find((column) => column.id === editing.columnId)?.field
  return field?.type === 'choice' || !editing.typed ? field?.picker : undefined
}

/**
 * The editor of a choice cell with a picker (`GridField.picker`): the host's list on a popover at
 * the cell, opened with what was typed. A pick commits the choice's value (labels may
 * repeat) and moves down (`stays`: keeps the cell); Tab takes the highlighted one and moves across;
 * Escape or a click away leaves the cell.
 */
function PickerEditor(props: {
  editing: EditingState
  style: CSSProperties
  choices: readonly GridChoice[]
  picker: GridPicker
  stays: boolean
  onCommit: CellEditorHost['onCommit']
  onCancel(): void
}) {
  const { editing, choices, picker, stays, onCommit, onCancel } = props
  const current = editing.typed
    ? null
    : (choices.find((choice) => choice.label === editing.initial)?.value ??
      (choices.some((choice) => choice.value === editing.initial) ? editing.initial : null))
  const done = useRef(false)
  const commit = (value: string, move: { key: MoveKey; shift: boolean } | null) => {
    if (done.current) return
    done.current = true
    if (!onCommit(editing, value, move)) done.current = false
  }
  const cancel = () => {
    if (done.current) return
    done.current = true
    onCancel()
  }
  const stop = (e: { stopPropagation(): void }) => e.stopPropagation()
  const tile = useTileWindow()
  return (
    <Popover.Root open onOpenChange={(open) => !open && cancel()}>
      <Popover.Anchor asChild>
        <div
          aria-hidden
          data-grid-choice-anchor=""
          className="pointer-events-none absolute z-30 border-2 border-primary"
          style={props.style}
        />
      </Popover.Anchor>
      <Popover.Portal container={tile.document.body}>
        <Popover.Content
          align="start"
          sideOffset={2}
          data-grid-editor=""
          className={`pointer-events-auto z-50 flex ${picker.wide ? 'w-[440px]' : 'w-96'} max-w-[90vw] flex-col overflow-hidden rounded-2xl border border-foreground/15 bg-popover text-popover-foreground shadow-sm shadow-black/10 outline-hidden dark:shadow-black/50`}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onPointerDown={stop}
          onDoubleClick={stop}
          onContextMenu={stop}
        >
          {picker.render({
            rowId: editing.rowId,
            value: current,
            initialQuery: editing.typed ? editing.initial : '',
            onPick: (value) => commit(value, stays ? null : { key: 'Enter', shift: false }),
            onTab: (value, shift) => commit(value, { key: 'Tab', shift }),
            onCancel: cancel,
          })}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

/**
 * The editor of a choice cell: a `Command` list on a popover at the cell, filtered by what is
 * typed (typing into the cell opens it with the text). Enter or a click takes the highlighted
 * choice and moves down (`stays`: keeps the cell); Tab takes it and moves across; Escape or a click
 * away leaves the cell.
 */
function ChoiceEditor(props: {
  editing: EditingState
  style: CSSProperties
  choices: readonly GridChoice[]
  stays: boolean
  onCommit: CellEditorHost['onCommit']
  onCancel(): void
}) {
  const { editing, choices, stays, onCommit, onCancel } = props
  const [query, setQuery] = useState(editing.typed ? editing.initial : '')
  const current = choices.find((choice) => choice.label === editing.initial)
  const [active, setActive] = useState(current?.label ?? choices[0]?.label ?? '')
  const done = useRef(false)
  const commit = (label: string, move: { key: MoveKey; shift: boolean } | null) => {
    if (done.current) return
    done.current = true
    if (!onCommit(editing, label, move)) done.current = false
  }
  const cancel = () => {
    if (done.current) return
    done.current = true
    onCancel()
  }
  const stop = (e: { stopPropagation(): void }) => e.stopPropagation()
  // The list opens in the grid's window (a popped-out tile's, tile windows brief).
  const tile = useTileWindow()
  return (
    <Popover.Root open onOpenChange={(open) => !open && cancel()}>
      <Popover.Anchor asChild>
        <div
          aria-hidden
          data-grid-choice-anchor=""
          className="pointer-events-none absolute z-30 border-2 border-primary"
          style={props.style}
        />
      </Popover.Anchor>
      <Popover.Portal container={tile.document.body}>
        <Popover.Content
          align="start"
          sideOffset={2}
          data-grid-editor=""
          className="pointer-events-auto z-50 flex min-w-48 flex-col rounded-2xl border border-foreground/15 bg-popover p-1 text-popover-foreground shadow-sm shadow-black/10 outline-hidden dark:shadow-black/50"
          onCloseAutoFocus={(e) => e.preventDefault()}
          onPointerDown={stop}
          onDoubleClick={stop}
          onContextMenu={stop}
        >
          <Command
            value={active}
            onValueChange={setActive}
            className="flex flex-col"
            onKeyDown={(e) => {
              if (e.key === 'Tab') {
                e.preventDefault()
                commit(active, { key: 'Tab', shift: e.shiftKey })
              }
            }}
          >
            <Command.Input
              autoFocus
              aria-label="Cell value"
              placeholder="Choose…"
              value={query}
              onValueChange={setQuery}
              className="h-8 w-full border-b border-border/50 bg-transparent px-2 text-sm outline-hidden placeholder:text-muted-foreground"
            />
            <Command.List label="Choices" className="max-h-[300px] overflow-y-auto py-1">
              <Command.Empty className="px-3 py-2 text-sm text-muted-foreground">
                No choice matches.
              </Command.Empty>
              {choices.map((choice) => (
                <Command.Item
                  key={choice.value}
                  value={choice.label}
                  data-grid-choice={choice.value}
                  onSelect={() =>
                    commit(choice.label, stays ? null : { key: 'Enter', shift: false })
                  }
                  className="relative flex min-h-7 cursor-default select-none items-center rounded-full px-2 py-1 text-sm outline-hidden data-[selected=true]:bg-accent/50 data-[selected=true]:text-accent-foreground data-[selected=true]:ring-1 data-[selected=true]:ring-border-illustration dark:data-[selected=true]:bg-[#404754]/50"
                >
                  {choice.label}
                </Command.Item>
              ))}
            </Command.List>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
