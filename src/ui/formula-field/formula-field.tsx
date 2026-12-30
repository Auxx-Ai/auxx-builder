/**
 * The shared formula field: one field for the Estimator, PDF and Builder formulas. The stored value
 * stays the engine's text; references show as badges in it, by kind, with unknown names marked; `[`
 * (outside quotes), Ctrl+Space or the Insert button open a picker of the host's names, grouped,
 * with the functions of the dialect last; after a comparison on a name with values
 * (`FormulaToken.values`, VF7) it lists those, and a click on a value written there opens them to
 * swap it; problems from `check` show 500 ms after typing stops, underlined where they are;
 * `preview` is the footer (`= 12.5 CY`); a "Uses" strip lists the badges the formula reads.
 *
 * Design-free: it imports `src/formula` and `src/ui` only (the Estimator's chunk may load it).
 * ProseMirror loads with `formula-editor.ts` at the first field shown (a dynamic import), so it
 * stays out of every chunk loaded before; `preloadFormulaEditor` starts the load early.
 *
 * Two ways to save, as `FormulaInput` and `PdfTextField`: `onChange` with every edit (a dialog's
 * draft), or `onCommit` on Enter or blur when the text changed (Escape restores), its refusal shown.
 */
import { AlertCircle, AlertTriangle, Braces, Check } from 'lucide-react'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { isElement } from '../../app-windows/dom-guards'
import {
  type FormulaFunctionDialect,
  type FormulaSyntax,
  isBareFormulaName,
} from '../../formula/formula'
import { IconButton } from '../components/icon-button'
import { SimpleTooltip } from '../components/tooltip'
import { cn } from '../lib/utils'
import { BadgePicker, useBadgePickerKeys } from './badge-picker'
import { FormulaBadge, formulaKindLabel } from './formula-badge'
import type { FormulaBadgeView, FormulaEditorHandle, FormulaPickerState } from './formula-editor'
import {
  bareNameIsReference,
  type FormulaFieldProblem,
  type FormulaReference,
  type FormulaSegment,
  type FormulaToken,
  type PickerItem,
  pickerGroups,
  pickerItems,
  referenceLabel,
  referenceRaw,
  referencesUsed,
  resolveReference,
  tableIndex,
  tokenIndex,
  tokenLabel,
  unquote,
  valueInsertText,
  valueLabel,
  valueLiteralAt,
  valuePickerGroups,
  valueTokenBefore,
} from './formula-field-model'
import { useEscapeFirst } from './use-escape-first'

export type {
  FormulaFieldProblem,
  FormulaToken,
  FormulaTokenKind,
  FormulaTokenValue,
} from './formula-field-model'

let loading: Promise<typeof import('./formula-editor')> | null = null

/** Starts loading the editor (ProseMirror) if it has not; resolves with its module. */
export function preloadFormulaEditor(): Promise<typeof import('./formula-editor')> {
  loading ??= import('./formula-editor').catch((error) => {
    loading = null
    throw error
  })
  return loading
}

/** What a host may do in the field from outside it (`FormulaFieldProps.apiRef`). */
export interface FormulaFieldApi {
  /**
   * Inserts a reference to `name` (bracketed) at the caret, or over the selection, as the picker
   * does (CF16: a press on another line's cell while a formula is open).
   */
  insertName(name: string): void
}

/** What a name no token is shows as (`FormulaFieldProps.describeUnknown`). */
export interface FormulaUnknownName {
  /** The badge's text in place of the name. */
  label: string
  /** Why it is unknown (the badge's tooltip). */
  reason: string
}

export interface FormulaFieldProps {
  /** The formula text (the stored value). */
  value: string
  /** The engine's dialect (estimator: `unitFormulaSyntax().syntax`). */
  syntax?: FormulaSyntax
  /** The names the host offers; without them every name shows as a badge, none unknown. */
  tokens?: readonly FormulaToken[]
  /** The functions the picker lists (`core` by default; false: none). */
  functions?: FormulaFunctionDialect | false
  /** Problems of the text (with offsets to underline), shown 500 ms after typing stops. */
  check?: (text: string) => readonly FormulaFieldProblem[] | null | undefined
  /** The footer under the field (`= 12.5 CY`), for the text now. */
  preview?: (text: string) => ReactNode
  /** Every edit (a draft the host keeps). */
  onChange?: (text: string) => void
  /** Enter or blur with a changed text; a string it returns (or resolves to) is the refusal. */
  onCommit?: (text: string) => unknown
  /**
   * `onCommit` on Enter and blur even when the text is `value` (a host that edits in place and
   * closes the field then, as `FormulaInput`).
   */
  commitUnchanged?: boolean
  /** Set while the editor is up: the host's way in (`FormulaFieldApi`); null when it is gone. */
  apiRef?: { current: FormulaFieldApi | null }
  /**
   * The badge of a name no token is, where the host knows what it was (a reference to a line the
   * estimate no longer has: `Deleted line · Quantity`, CF10). Still shown as unknown.
   */
  describeUnknown?: (name: string) => FormulaUnknownName | undefined
  /** Offers "Create" in the picker for a name nobody has; the field then inserts it. */
  onCreateName?: (name: string) => void
  placeholder?: string
  'aria-label': string
  disabled?: boolean
  /** The host's own verdict (shown as the field's error state). */
  invalid?: boolean
  /** The host's message for `invalid`, shown in the error badge's tooltip. */
  invalidReason?: string
  /** The host's warning: without an error, the badge shows it in amber. */
  warning?: string
  multiline?: boolean
  /**
   * Where `check`'s messages show: under the field (default), or only as underlines and the
   * error badge's tooltip.
   */
  problems?: 'below' | 'underline'
  /**
   * Escape ends the edit in this host: past an open picker, the text restored and this called, ahead
   * of a dialog or popover around the field. Absent: Escape only restores a changed text.
   */
  onEscape?: () => void
  /** The "Uses" strip (default on). */
  showUses?: boolean
  /** The Insert button (default on). */
  insertButton?: boolean
  autoFocus?: boolean
  className?: string
  /**
   * `row`: the look of a `FieldPanel` row's input: no fill, the row's font, the same height and
   * focus line, Insert only while focused. `box` (default): a boxed field in the app's code font,
   * for the Estimator's and the parameter dialogs' formulas.
   */
  look?: 'box' | 'row'
}

const unknownReason = (reference: Pick<FormulaReference, 'ref' | 'name'>) =>
  reference.ref === 'table'
    ? `No lookup table is named ${reference.name}.`
    : reference.ref === 'condition'
      ? `No condition is named ${reference.name}.`
      : reference.ref === 'category'
        ? `No category set is named ${reference.name}.`
        : `Nothing here is named ${reference.name}.`

const badgeTitle = (token: FormulaToken) =>
  [
    `${formulaKindLabel(token.kind)}${token.group ? ` · ${token.group}` : ''}`,
    token.unit && `Unit: ${token.unit}`,
    token.sample && `Value: ${token.sample}`,
    token.description,
  ]
    .filter(Boolean)
    .join('\n')

export function FormulaField(props: FormulaFieldProps) {
  const {
    value,
    syntax: syntaxProp,
    tokens,
    functions = 'core',
    check,
    preview,
    placeholder,
    disabled,
    problems: problemsShown = 'below',
    showUses = true,
    insertButton = true,
    className,
    look = 'box',
  } = props
  const label = props['aria-label']
  // The syntax is read once by the editor; a host passing a new object each render is fine.
  const syntaxRef = useRef<FormulaSyntax>(syntaxProp ?? {})
  const syntax = syntaxRef.current
  const rootRef = useRef<HTMLDivElement>(null)
  const mountRef = useRef<HTMLDivElement>(null)
  const handleRef = useRef<FormulaEditorHandle | null>(null)
  const latest = useRef(props)
  latest.current = props
  const [ready, setReady] = useState(false)
  const [text, setText] = useState(value)
  const [badges, setBadges] = useState<readonly FormulaBadgeView[]>([])
  const [picker, setPicker] = useState<FormulaPickerState | null>(null)
  const [checked, setChecked] = useState<{
    text: string
    problems: readonly FormulaFieldProblem[]
  } | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const focused = useRef(false)
  const { onEscape } = props
  useEscapeFirst(
    rootRef,
    onEscape &&
      (() => {
        const handle = handleRef.current
        if (picker) {
          handle?.closePicker()
          return
        }
        handle?.setText(latest.current.value)
        setText(latest.current.value)
        setRefusal(null)
        onEscape()
      }),
  )

  const names = useMemo(() => tokenIndex(tokens ?? []), [tokens])
  const tables = useMemo(() => tableIndex(tokens ?? []), [tokens])
  const others = useMemo(
    () => ({
      condition: tableIndex(tokens ?? [], 'condition'),
      category: tableIndex(tokens ?? [], 'category'),
    }),
    [tokens],
  )
  // Hosts may build their tokens each render: the badges are redone only when the names change.
  // Worked out once per token list (an estimate's Lines group holds thousands).
  const tokenNames = useMemo(
    () =>
      tokens
        ?.map((token) =>
          [token.kind, token.name, token.label ?? '', ...(token.aliases ?? [])].join('\u0000'),
        )
        .join('\u0001'),
    [tokens],
  )
  const isReference = useMemo(() => bareNameIsReference(tokens), [tokenNames])
  const isReferenceRef = useRef(isReference)
  isReferenceRef.current = isReference
  // The value picker (VF7): only where some token has values; the editor asks through this ref.
  const resolve = useMemo(() => {
    if (!tokens?.some((token) => token.values?.length)) return null
    return (reference: Pick<FormulaReference, 'ref' | 'name'>) =>
      resolveReference(reference, names, tables, others)
  }, [tokens, names, tables, others])
  const resolveRef = useRef(resolve)
  resolveRef.current = resolve

  // --- Commit (the `onCommit` contract) ---
  const commit = useCallback(async () => {
    const handle = handleRef.current
    const { onCommit } = latest.current
    if (!handle || !onCommit) return
    const next = handle.text()
    if (next === latest.current.value && !latest.current.commitUnchanged) {
      setRefusal(null)
      return
    }
    const message = await onCommit(next)
    setRefusal(typeof message === 'string' && message ? message : null)
  }, [])

  // --- The editor, created once ---
  useLayoutEffect(() => {
    const mount = mountRef.current
    if (!mount) return
    let closed = false
    void preloadFormulaEditor().then((module) => {
      if (closed) return
      handleRef.current = module.createFormulaEditor({
        mount,
        text: latest.current.value,
        syntax,
        isReference: (name) => isReferenceRef.current(name),
        label: latest.current['aria-label'],
        placeholder: latest.current.placeholder,
        disabled: latest.current.disabled,
        multiline: latest.current.multiline,
        autoFocus: latest.current.autoFocus,
        onChange: (next) => {
          setText(next)
          setRefusal(null)
          latest.current.onChange?.(next)
        },
        onEnter: () => {
          void commit()
          return true
        },
        onEscape: () => {
          const handle = handleRef.current
          if (!latest.current.onCommit || !handle || handle.text() === latest.current.value)
            return false
          handle.setText(latest.current.value)
          setText(latest.current.value)
          setRefusal(null)
          return true
        },
        onFocus: () => {
          focused.current = true
        },
        onBlur: (event) => {
          focused.current = false
          const next = event.relatedTarget
          if (isElement(next) && next.closest('[data-formula-picker]')) return
          void commit()
        },
        onPicker: (state) => {
          setPicker(state)
          setActiveRef.current(0)
        },
        onPickerKey: (key) => pickerKeyRef.current(key),
        onBadges: setBadges,
        valueBefore: (before) => {
          const now = resolveRef.current
          return !!now && !!valueTokenBefore(before, syntax, now)
        },
        valueLiteralAt: (text, offset, inside) => {
          const now = resolveRef.current
          return now && valueLiteralAt(text, offset, syntax, now, { inside })
        },
      })
      const apiRef = latest.current.apiRef
      if (apiRef)
        apiRef.current = {
          insertName: (name) => {
            const handle = handleRef.current
            if (!handle) return
            handle.insert([
              {
                kind: 'ref',
                ref: 'name',
                name,
                bracketed: true,
                raw: referenceRaw('name', name, true),
              },
            ])
            handle.focus()
          },
        }
      setReady(true)
    })
    return () => {
      closed = true
      handleRef.current?.destroy()
      handleRef.current = null
      const apiRef = latest.current.apiRef
      if (apiRef) apiRef.current = null
    }
    // The editor lives as long as the field; its callbacks read `latest`.
  }, [])

  // The stored value changed outside (a host's reset, an undo): the editor follows.
  useEffect(() => {
    const handle = handleRef.current
    if (!handle || handle.text() === value) return
    if (focused.current && latest.current.onCommit) return
    handle.setText(value)
    setText(value)
  }, [value, ready])

  useEffect(() => {
    handleRef.current?.update({ disabled, label, placeholder })
  }, [disabled, label, placeholder, ready])

  useEffect(() => {
    handleRef.current?.refresh()
  }, [isReference, ready])

  // --- Problems, 500 ms after typing stops ---
  useEffect(() => {
    if (!check) return
    const timer = setTimeout(() => {
      const problems = check(text) ?? []
      setChecked({ text, problems })
      handleRef.current?.setProblems(text, problems)
    }, 500)
    return () => clearTimeout(timer)
  }, [text, check, ready])
  const shownProblems = checked && checked.text === text ? checked.problems : []
  const errorText = refusal ?? shownProblems.find((p) => p.level !== 'warning')?.message
  const invalid = !!props.invalid || !!refusal || shownProblems.some((p) => p.level !== 'warning')
  const unique = (list: readonly (string | undefined)[]) =>
    list.filter((entry, index) => entry && list.indexOf(entry) === index).join('\n')
  const warningText = unique([
    ...shownProblems.filter((p) => p.level === 'warning').map((p) => p.message),
    props.warning,
  ])
  // The badge on the field's top border: its errors, or else its warnings.
  const badge = invalid
    ? {
        level: 'error' as const,
        text:
          unique([errorText, props.invalid ? props.invalidReason : undefined]) ||
          'This formula has an error.',
      }
    : warningText
      ? { level: 'warning' as const, text: warningText }
      : null

  // --- The picker ---
  /** The token whose values it lists (after a comparison on it), or undefined: names. */
  const valueToken = useMemo(
    () =>
      picker && !picker.bracket && resolve
        ? valueTokenBefore(picker.before, syntax, resolve)
        : undefined,
    [picker, resolve, syntax],
  )
  const groups = useMemo(
    () =>
      !picker
        ? []
        : valueToken
          ? picker.swap
            ? valuePickerGroups(valueToken, '', unquote(picker.query))
            : valuePickerGroups(valueToken, picker.query)
          : pickerGroups(tokens ?? [], picker.query, {
              functions,
              canCreate: !!props.onCreateName,
            }),
    [picker, valueToken, tokens, functions, props.onCreateName],
  )
  const items = useMemo(() => pickerItems(groups), [groups])

  const choose = useCallback(
    (item: PickerItem) => {
      const handle = handleRef.current
      if (!handle) return
      const bracketed = (name: string) => !!picker?.bracket || !isBareFormulaName(name, syntax)
      const reference = (ref: FormulaReference['ref'], name: string): FormulaSegment => {
        const asBracketed = (ref === 'name' || ref === 'category') && bracketed(name)
        return {
          kind: 'ref',
          ref,
          name,
          bracketed: asBracketed,
          raw: referenceRaw(ref, name, asBracketed),
        }
      }
      if (item.kind === 'value')
        handle.insert([
          { kind: 'text', text: valueInsertText(item.item, picker?.before ?? '', !!picker?.swap) },
        ])
      else if (item.kind === 'function') handle.insert([{ kind: 'text', text: `${item.fn.name}(` }])
      else if (item.kind === 'create') {
        latest.current.onCreateName?.(item.name)
        handle.insert([reference('name', item.name)])
      } else if (item.token.kind === 'table') {
        // A table is its function's first argument: the call is written unless it is there already.
        const call = `${item.token.call ?? 'lookup'}(`
        const inCall = (picker?.before ?? '').trimEnd().toLowerCase().endsWith(call)
        handle.insert([
          ...(inCall ? [] : [{ kind: 'text' as const, text: call }]),
          reference('table', item.token.name),
          { kind: 'text', text: ', ' },
        ])
      } else if (item.token.kind === 'condition' || item.token.kind === 'category')
        handle.insert([reference(item.token.kind, item.token.name)])
      else handle.insert([reference('name', item.token.name)])
    },
    [picker, syntax],
  )

  const keys = useBadgePickerKeys(items.length, (index) => choose(items[index]))
  const pickerKeyRef = useRef(keys.onKey)
  // A value nobody has is typed as it is: Enter with no value left closes the list.
  pickerKeyRef.current =
    valueToken && !items.length
      ? (key) => {
          if (key !== 'enter') return keys.onKey(key)
          handleRef.current?.closePicker()
          return true
        }
      : keys.onKey
  const setActiveRef = useRef(keys.setActive)
  setActiveRef.current = keys.setActive
  // Opened on a value written: the row of that value is the active one.
  const checkedIndex = items.findIndex((item) => item.kind === 'value' && item.checked)
  useEffect(() => {
    if (picker?.swap && checkedIndex >= 0) keys.setActive(checkedIndex)
  }, [picker, checkedIndex, keys.setActive])

  // --- Uses ---
  const used = useMemo(() => referencesUsed(text, syntax), [text, syntax])
  /** A reference's badge; in the text (`inText`), its source text is the badge's own text. */
  const badgeOf = (reference: FormulaReference, inText?: { selected: boolean }) => {
    const token = tokens ? resolveReference(reference, names, tables, others) : undefined
    const described =
      tokens && !token && reference.ref === 'name'
        ? props.describeUnknown?.(reference.name)
        : undefined
    return (
      <FormulaBadge
        name={described?.label ?? referenceLabel(reference, token)}
        kind={token?.kind ?? (reference.ref === 'name' ? undefined : reference.ref)}
        unknown={tokens && !token ? (described?.reason ?? unknownReason(reference)) : undefined}
        title={token ? badgeTitle(token) : undefined}
        selected={inText?.selected}
        raw={inText ? reference.raw : undefined}
      />
    )
  }

  const footer = preview?.(text)
  return (
    <div
      ref={rootRef}
      className={cn('flex w-full min-w-0 flex-col gap-0.5', className)}
      data-formula-field=""
    >
      <div
        className={cn(
          'relative flex min-h-7 min-w-0 items-start gap-0.5 rounded-md border py-[3px] pr-0.5 focus-within:border-info',
          look === 'row'
            ? 'group/formula-row border-transparent bg-transparent pl-[7px] [&_.formula-editor]:font-sans [&_[data-placeholder]]:before:text-primary-400'
            : 'border-border bg-background pl-1.5',
          invalid && 'border-destructive focus-within:border-destructive',
          disabled && 'opacity-60',
        )}
        aria-invalid={invalid || undefined}
      >
        <div ref={mountRef} className="min-w-0 flex-1" />
        {!ready && (
          <div
            aria-hidden
            className={cn(
              'min-h-[1.25rem] min-w-0 flex-1 truncate text-xs leading-5 text-muted-foreground',
              look === 'row' ? 'font-sans' : 'font-mono',
            )}
          >
            {value || placeholder}
          </div>
        )}
        {insertButton && !disabled && (
          <IconButton
            type="button"
            size="icon-xs"
            variant="ghost"
            label="Insert a name or function"
            tooltip="Insert a name or function ([ or Ctrl+Space)"
            className={cn(
              'size-5 shrink-0',
              look === 'row' &&
                'opacity-0 group-focus-within/formula-row:opacity-100 focus-visible:opacity-100',
            )}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => handleRef.current?.openPicker()}
          >
            <Braces size={12} />
          </IconButton>
        )}
        {badge && (
          // On the top border, clear of the Insert button: a problem shows without moving a line.
          <SimpleTooltip content={badge.text}>
            <span
              role="img"
              aria-label={badge.text}
              className={cn(
                'absolute top-0 right-[30px] flex -translate-y-1/2 rounded-full bg-background',
                badge.level === 'error' ? 'text-destructive' : 'text-amber-600',
              )}
              data-testid={badge.level === 'error' ? 'formula-error' : 'formula-warning'}
            >
              {badge.level === 'error' ? (
                <AlertCircle size={14} aria-hidden />
              ) : (
                <AlertTriangle size={14} aria-hidden />
              )}
            </span>
          </SimpleTooltip>
        )}
      </div>
      <BadgePicker
        open={!!picker}
        rect={picker?.rect ?? null}
        groups={groups.map((group) => ({
          heading: group.heading,
          rows: group.items.map((item) => ({ value: item.value, content: pickerRow(item) })),
        }))}
        activeIndex={keys.activeIndex}
        onActiveChange={keys.setActive}
        onChoose={(index) => choose(items[index])}
        onClose={() => handleRef.current?.closePicker()}
        label={valueToken ? `${label}: values` : `${label}: names and functions`}
        empty={
          valueToken
            ? picker?.query.trim()
              ? `No value matches “${picker.query.trim()}”`
              : 'No values'
            : picker?.query
              ? `Nothing matches “${picker.query}”`
              : 'Nothing to insert'
        }
        mountRef={mountRef}
      />
      {problemsShown === 'below' && errorText && (
        <p className="m-0 text-[11px] leading-4 text-destructive" data-testid="formula-problem">
          {errorText}
        </p>
      )}
      {problemsShown === 'underline' && refusal && (
        <p className="m-0 text-[11px] leading-4 text-destructive" data-testid="formula-problem">
          {refusal}
        </p>
      )}
      {footer !== undefined && footer !== null && footer !== false && (
        <div className="text-xs" data-testid="formula-preview">
          {footer}
        </div>
      )}
      {showUses && used.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 text-[11px]" data-testid="formula-uses">
          <span className="text-muted-foreground">Uses</span>
          {used.map((reference) => (
            <span key={`${reference.ref}:${reference.name.toLowerCase()}`}>
              {badgeOf(reference)}
            </span>
          ))}
        </div>
      )}
      {badges.map((badge) =>
        createPortal(badgeOf(badge, { selected: badge.selected }), badge.dom, badge.id),
      )}
    </div>
  )
}

function pickerRow(item: PickerItem): ReactNode {
  if (item.kind === 'function')
    return (
      <div className="flex min-w-0 flex-col" title={`Example: ${item.fn.example}`}>
        <span className="font-mono text-xs">{item.fn.signature}</span>
        <span className="text-[11px] text-muted-foreground">{item.fn.description}</span>
      </div>
    )
  if (item.kind === 'value')
    return (
      <>
        <Check size={12} aria-hidden className={cn('shrink-0', !item.checked && 'invisible')} />
        <span className="min-w-0 truncate">{valueLabel(item.item)}</span>
        <span className="flex-1" />
        {item.item.count !== undefined && (
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
            {item.item.count}
          </span>
        )}
      </>
    )
  if (item.kind === 'create')
    return (
      <span className="min-w-0 truncate">
        Create <span className="font-medium">{item.name}</span>
      </span>
    )
  const { token } = item
  return (
    <>
      <FormulaBadge name={tokenLabel(token)} kind={token.kind} />
      <span className="flex-1" />
      {(token.sample || token.unit) && (
        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
          {[token.sample, token.unit].filter(Boolean).join(' ')}
        </span>
      )}
    </>
  )
}
