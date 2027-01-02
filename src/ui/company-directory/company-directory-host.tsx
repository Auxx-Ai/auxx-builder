/**
 * Opening the Company directory editor from anywhere, and the host the shell draws for it. The
 * editor (`company-directory-dialog.tsx`) is fetched when it first opens.
 */
import { useSyncExternalStore } from 'react'
import { usePlatformLibrary } from '../../platform/platform-context'
import { deferredComponent } from '../../shell/ui/deferred-component'
import { useOrganizationRoles } from '../cloud-document'
import { directoryEditRefusal } from './company-directory-draft'

const CompanyDirectoryDialog = deferredComponent(
  () => import('./company-directory-dialog').then((module) => module.CompanyDirectoryDialog),
  { onFailed: ({ onClose }) => onClose() },
)

type DirectoryRequest =
  | { open: false }
  | {
      open: true
      companyId: string | null
      orgId: string | null
      serial: number
    }

let request: DirectoryRequest = { open: false }
let serial = 0
const listeners = new Set<() => void>()
const setRequest = (next: DirectoryRequest) => {
  request = next
  for (const listener of [...listeners]) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const snapshot = () => request

/** Opens the Company directory editor, on company `companyId` when given (else the first). */
export function openCompanyDirectory(companyId?: string | null, orgId?: string | null): void {
  setRequest({
    open: true,
    companyId: companyId ?? null,
    orgId: orgId ?? null,
    serial: ++serial,
  })
}

/** Closes the Company directory editor (its draft dropped). */
export function closeCompanyDirectory(): void {
  if (request.open) setRequest({ open: false })
}

/**
 * The editor over the platform's library, while `openCompanyDirectory` asks for it. Drawn once
 * (the shell's frame); nothing outside a `PlatformProvider`.
 */
export function CompanyDirectoryDialogHost() {
  const library = usePlatformLibrary()
  const shown = useSyncExternalStore(subscribe, snapshot, snapshot)
  const refusal = directoryEditRefusal(useOrganizationRoles())
  if (!library || !shown.open) return null
  return (
    <CompanyDirectoryDialog
      key={shown.serial}
      library={library}
      companyId={shown.companyId}
      orgId={shown.orgId}
      readOnly={refusal}
      onClose={closeCompanyDirectory}
    />
  )
}
