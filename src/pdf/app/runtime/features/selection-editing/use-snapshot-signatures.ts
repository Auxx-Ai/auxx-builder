/**
 * Snapshot, page labels and signatures' React side: the Snapshot and label region tools, made once
 * (`[]`, as before), call the feature's stable commands.
 */
import { useMemo } from 'react'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import { pdfLabelRegionTool } from '../../../../labels'
import { PDF_SNAPSHOT_TOOL, withSnapshotRequests } from '../../../../tools/snapshot'
import type { PdfAppRuntime } from '../../core'
import { type SnapshotSignaturesDeps, snapshotSignaturesFeature } from './snapshot-signatures'

export type SnapshotSignaturesInput = SnapshotSignaturesDeps

export function useSnapshotSignatures(runtime: PdfAppRuntime, input: SnapshotSignaturesInput) {
  const api = useRuntimeFeature(runtime, snapshotSignaturesFeature, input)
  const snapshotTool = useMemo(
    () => withSnapshotRequests(PDF_SNAPSHOT_TOOL, (region) => void api.copySnapshot(region)),
    [],
  )
  const labelRegionTool = useMemo(
    () => pdfLabelRegionTool((region) => api.openPageLabels(region)),
    [],
  )
  return {
    copySnapshot: api.copySnapshot,
    snapshotTool,
    openPageLabels: api.openPageLabels,
    labelRegionTool,
    startSignatureRun: api.startSignatureRun,
    armSignature: api.armSignature,
    answerSignatureRequest: api.answerSignatureRequest,
    startSignature: api.startSignature,
  }
}
