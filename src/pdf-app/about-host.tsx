/** Help › About Auxx PDF: the shared dialog, loaded when it is first asked for. */
import { lazy, Suspense, useEffect, useState } from 'react'
import { onAboutRequest } from '../shell/about'

const AboutDialog = lazy(() =>
  import('../ui/about-dialog').then((module) => ({ default: module.AboutDialog })),
)

export function AboutHost() {
  const [open, setOpen] = useState(false)
  useEffect(() => onAboutRequest(() => setOpen(true)), [])
  if (!open) return null
  return (
    <Suspense fallback={null}>
      <AboutDialog open onOpenChange={setOpen} />
    </Suspense>
  )
}
