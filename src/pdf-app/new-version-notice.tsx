/** A small card, bottom right, when a newer Auxx PDF can be downloaded. It never installs one. */
import { DownloadIcon, XIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { APP_NAME } from '../config/app-edition'
import { usePlatform } from '../platform/platform-context'
import { Button } from '../ui/components/button'
import { IconButton } from '../ui/components/icon-button'

export function NewVersionNotice() {
  const { newVersion } = usePlatform()
  const [version, setVersion] = useState<string | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(null)
  useEffect(() => {
    if (!newVersion) return
    void newVersion.found().then((found) => setVersion((told) => told ?? found))
    return newVersion.subscribe(setVersion)
  }, [newVersion])
  if (!newVersion || !version || version === dismissed) return null
  return (
    <div
      role="status"
      data-testid="new-version-notice"
      className="fade-in-0 slide-in-from-bottom-2 fixed right-3 bottom-3 z-50 flex max-w-[360px] animate-in items-start gap-2 rounded-xl border bg-popover p-3 text-popover-foreground text-sm shadow-md"
    >
      <DownloadIcon className="mt-0.5 size-4 shrink-0 text-primary-600" aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <span>
          {APP_NAME} {version} is available.
        </span>
        <Button size="sm" onClick={() => void newVersion.openDownload()}>
          Open download page
        </Button>
      </div>
      <IconButton label="Later" onClick={() => setDismissed(version)}>
        <XIcon />
      </IconButton>
    </div>
  )
}
