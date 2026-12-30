/**
 * The mismatch prompts' hook, called where the root's two `useState`s and their effects stood
 * (after `toolHostSend`): the answers pending until the document holds their new condition, sent to
 * the run once it does. The effects keep the root's dependency arrays.
 */
import { useEffect, useState } from 'react'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import type { PdfDocument } from '../../../../model/document'
import type { PdfRunCommand } from '../../../../inspector/run-command'
import type { PdfToolEvent } from '../../../../tools/common'
import type { PdfAppRuntime } from '../../core'
import {
  countChoiceEvent,
  linearTypeEvent,
  mismatchPromptsFeature,
  type PendingCountChoice,
} from './mismatch-prompts'

export function useMismatchPrompts(
  runtime: PdfAppRuntime,
  {
    runCommand,
    activeDocument,
    toolHostSend,
  }: {
    runCommand: PdfRunCommand
    activeDocument: PdfDocument | null | undefined
    /** `toolHost.send` (the root's `toolHostSend`). */
    toolHostSend: (event: PdfToolEvent) => void
  },
) {
  const [pendingCountChoice, setPendingCountChoice] = useState<PendingCountChoice | null>(null)
  const [pendingLinearType, setPendingLinearType] = useState<string | null>(null)
  useRuntimeFeature(runtime, mismatchPromptsFeature, {
    runCommand,
    send: toolHostSend,
    setPendingCountChoice,
    setPendingLinearType,
  })
  useEffect(() => {
    if (!pendingLinearType) return
    const types = activeDocument?.records.measurementTypes ?? []
    if (!types.some((type) => type.id === pendingLinearType)) return
    setPendingLinearType(null)
    toolHostSend(linearTypeEvent(pendingLinearType))
  }, [pendingLinearType, activeDocument, toolHostSend])
  useEffect(() => {
    if (!pendingCountChoice) return
    const types = activeDocument?.records.measurementTypes ?? []
    if (!types.some((type) => type.id === pendingCountChoice.typeId)) return
    setPendingCountChoice(null)
    toolHostSend(countChoiceEvent(pendingCountChoice.seq, pendingCountChoice.typeId))
  }, [pendingCountChoice, activeDocument, toolHostSend])
}
