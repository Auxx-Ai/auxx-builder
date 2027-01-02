import { useEffect } from 'react'
import { deferredComponent } from '../../shell/ui/deferred-component'
import {
  closeProjectGuide,
  registerProjectGuideHost,
  useProjectGuideRequest,
} from './use-project-guides'

/** The view and its entry editor, fetched when a guide first opens. */
const ProjectGuideDialog = deferredComponent(
  () => import('./project-guide-dialog').then((module) => module.ProjectGuideDialog),
  { onFailed: ({ onClose }) => onClose() },
)

/** The view while `openProjectGuide` asks for it; drawn once (the shell's frame). */
export function ProjectGuideDialogHost() {
  const request = useProjectGuideRequest()
  useEffect(() => registerProjectGuideHost(), [])
  if (!request.open) return null
  return (
    <ProjectGuideDialog
      key={request.serial}
      projectId={request.projectId}
      guideId={request.guideId}
      entryId={request.entryId}
      onClose={closeProjectGuide}
    />
  )
}
