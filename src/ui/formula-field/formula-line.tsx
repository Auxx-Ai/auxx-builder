/** A formula as a read line: its text with names as badges, in one truncated line or wrapped. */
import { useMemo } from 'react'
import { cn } from '../lib/utils'
import { FormulaBadge } from './formula-badge'
import type { FormulaFieldProps, FormulaUnknownName } from './formula-field'
import {
  bareNameIsReference,
  type FormulaToken,
  formulaSegments,
  referenceLabel,
  resolveReference,
  tableIndex,
  tokenIndex,
} from './formula-field-model'

export function FormulaLine({
  text,
  syntax,
  tokens,
  describeUnknown,
  wrap,
}: {
  text: string
  syntax?: FormulaFieldProps['syntax']
  tokens?: readonly FormulaToken[]
  /** A name no token is, as the host knows it (`FormulaFieldProps.describeUnknown`). */
  describeUnknown?: (name: string) => FormulaUnknownName | undefined
  /** Over as many lines as it takes, breaking as the open editor does. */
  wrap?: boolean
}) {
  const segments = useMemo(() => {
    const names = tokenIndex(tokens ?? [])
    const tables = tableIndex(tokens ?? [])
    return formulaSegments(text, syntax ?? {}, bareNameIsReference(tokens)).map((segment) =>
      segment.kind === 'text'
        ? segment
        : {
            ...segment,
            token: resolveReference(segment, names, tables),
            described: segment.ref === 'name' ? describeUnknown?.(segment.name) : undefined,
          },
    )
  }, [text, syntax, tokens, describeUnknown])
  return (
    <span
      className={cn(
        'min-w-0 flex-1 font-mono text-xs leading-5 text-muted-foreground',
        wrap ? 'whitespace-pre-wrap break-words' : 'truncate',
      )}
      data-formula-line=""
    >
      {segments.map((segment, at) =>
        segment.kind === 'text' ? (
          <span key={at}>{segment.text}</span>
        ) : (
          <FormulaBadge
            key={at}
            name={
              segment.token
                ? referenceLabel(segment, segment.token)
                : (segment.described?.label ?? segment.name)
            }
            kind={segment.token?.kind}
            {...(!segment.token && segment.described ? { unknown: segment.described.reason } : {})}
          />
        ),
      )}
    </span>
  )
}
