/**
 * The intake toast of a split by discipline: "Vol 2 has 5 disciplines" with **Split…**, which asks
 * the PDF app for the review (`requestVolumeSplit`) and, when no PDF app listens (Project Home in
 * the design app or the Estimator), opens the volume in it inside its project, whose host then
 * takes the request.
 */
import { requestProjectOpen } from '../../shell/project-open-request'
import { requestVolumeSplit } from '../../shell/volume-split-request'
import { toast } from '../../ui/components/sonner'
import { type VolumeIntakeOffer, volumeIntakeText } from './intake'

/** Opens Split by discipline on the offered volume (the toast's Split…). */
function openOfferedVolumeSplit(offer: Pick<VolumeIntakeOffer, 'documentId' | 'projectId'>) {
  const taken = requestVolumeSplit({ documentId: offer.documentId, projectId: offer.projectId })
  if (!taken) requestProjectOpen({ kind: 'pdf', id: offer.documentId, setId: offer.projectId })
}

/** Shows the offer. */
export function showVolumeIntakeToast(offer: VolumeIntakeOffer): void {
  toast(volumeIntakeText(offer), {
    description: 'Split it into one PDF per discipline?',
    action: { label: 'Split…', onClick: () => openOfferedVolumeSplit(offer) },
  })
}
