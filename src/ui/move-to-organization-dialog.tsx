/**
 * Move to organization for the document open in an app: File › Move to organization…, the app bar's
 * save status and the Location row of the document's settings all open this dialog. The person
 * picks one of their organizations where they can create documents, and whether the document moves
 * there (it becomes the organization's and syncs) or a copy is saved there (this one stays in this
 * browser). Without the cloud, signed out or with no such organization, nothing offers it
 * (`useCloudMoveTargets`).
 */
import { Building2, Copy, CloudUpload } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { CloudOrganizationListing, LocalDocumentRef } from '../platform/platform'
import { canWriteCloud } from './cloud-library'
import { useCloudDocuments } from './cloud-document'
import { Button } from './components/button'
import { DialogNav } from './components/dialog-nav'
import { RadioGroup, RadioGroupItemCard } from './components/radio-group'
import { Section } from './components/section'
import { toast } from './components/sonner'
import { TooltipProvider } from './components/tooltip'
import { DialogActions, DialogBody, EditorDialog } from './editor-dialog-frame'
import { useConfirm } from './hooks/use-confirm'
import { moveToOrganizationAsking } from './move-set-to-organization'
import { useOpenProjectMove } from './project-move-dialog'

const NONE: readonly CloudOrganizationListing[] = []
const noSubscription = () => () => {}

/**
 * The organizations where the open document `id` can go: the signed-in person's where they can
 * create documents, while `id` is a local document. Empty without the cloud, signed out, for a
 * cloud document and without `id`.
 */
export function useCloudMoveTargets(
  id: string | null | undefined,
  kind?: string,
): readonly CloudOrganizationListing[] {
  const host = useCloudDocuments()
  const targets = useCloudWriteTargets(kind)
  const subscribe = useCallback(
    (listener: () => void) => (host ? host.subscribe(listener) : noSubscription()),
    [host],
  )
  const local = useSyncExternalStore(subscribe, () => !!host && !!id && host.status(id) === null)
  return local ? targets : NONE
}

/**
 * The signed-in person's organizations where they can create documents (of `kind`, when given:
 * an Estimator's for a PDF, not a design, PA13) (Move to organization, the Location row of New
 * Design and New PDF). Empty without the cloud and signed out.
 */
export function useCloudWriteTargets(kind?: string): readonly CloudOrganizationListing[] {
  const host = useCloudDocuments()
  const organizations = useCloudOrganizations()
  return useMemo(
    () => organizations.filter((listing) => canWriteCloud(listing.organization.role, kind, host)),
    [organizations, kind, host],
  )
}

/** The signed-in person's organizations (every role); empty without the cloud and signed out. */
export function useCloudOrganizations(): readonly CloudOrganizationListing[] {
  const host = useCloudDocuments()
  const subscribe = useCallback(
    (listener: () => void) => (host ? host.subscribe(listener) : noSubscription()),
    [host],
  )
  // `organizations()` keeps its array until the listing changes, so it is a stable snapshot.
  return useSyncExternalStore(subscribe, () => host?.organizations() ?? NONE)
}

/** The icon of a document's Location row (`DocumentLocation.place`) for a cloud document. */
export function cloudDocumentPlace(
  organizations: readonly CloudOrganizationListing[],
  orgId: string,
): DocumentLocation['place'] {
  const listing = organizations.find((entry) => entry.organization.id === orgId)
  return listing?.organization.personal ? 'personal' : 'workspace'
}

export function MoveToOrganizationDialog({
  open,
  onOpenChange,
  document,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The open document; null: nothing to move. */
  document: (LocalDocumentRef & { name: string }) | null
}) {
  // A project goes through the Move project dialog (references, storage, progress).
  const openProjectMove = useOpenProjectMove()
  const project = open && document?.kind === 'project' && openProjectMove ? document.id : null
  useEffect(() => {
    if (!project || !openProjectMove) return
    onOpenChange(false)
    openProjectMove({ projectId: project })
  }, [project, openProjectMove, onOpenChange])
  return (
    <TooltipProvider>
      <EditorDialog open={open && !!document && !project} onOpenChange={onOpenChange} size="md">
        <DialogNav
          title="Move to workspace"
          description="Keep this document in a workspace: it is saved to the cloud and the workspace's members can open it."
          crumbs={[{ label: 'Move to workspace' }]}
        />
        {open && document && <MoveForm document={document} onDone={() => onOpenChange(false)} />}
      </EditorDialog>
    </TooltipProvider>
  )
}

function MoveForm({
  document,
  onDone,
}: {
  document: LocalDocumentRef & { name: string }
  onDone: () => void
}) {
  const host = useCloudDocuments()
  const targets = useCloudMoveTargets(document.id, document.kind)
  const [confirm, ConfirmDialog] = useConfirm()
  const [orgId, setOrgId] = useState(() => targets[0]?.organization.id ?? '')
  const [mode, setMode] = useState<'move' | 'copy'>('move')
  const [running, setRunning] = useState(false)
  const target = targets.find((listing) => listing.organization.id === orgId)?.organization
  const submit = async () => {
    if (!host || !target) return
    setRunning(true)
    const ref: LocalDocumentRef = { id: document.id, kind: document.kind }
    try {
      if (mode === 'move') {
        if (!(await moveToOrganizationAsking(host, ref, target.id, confirm, target.name))) return
        toast.success(`“${document.name}” was moved to ${target.name}.`)
      } else {
        await host.saveCopyToOrganization(ref, target.id)
        toast.success(`A copy of “${document.name}” was saved to ${target.name}.`)
      }
      onDone()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setRunning(false)
    }
  }
  return (
    <>
      {ConfirmDialog()}
      <DialogBody>
        {targets.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Sign in, and be a member of a workspace, to keep documents in the cloud.
          </p>
        ) : (
          <>
            <Section title="Workspace">
              <RadioGroup
                aria-label="Workspace"
                value={orgId}
                onValueChange={setOrgId}
                disabled={running}
              >
                {targets.map(({ organization }) => (
                  <RadioGroupItemCard
                    key={organization.id}
                    id={`move-org-${organization.id}`}
                    value={organization.id}
                    label={organization.name}
                    icon={<Building2 />}
                  />
                ))}
              </RadioGroup>
            </Section>
            <Section title="How">
              <RadioGroup
                aria-label="How"
                value={mode}
                onValueChange={(value) => setMode(value as 'move' | 'copy')}
                disabled={running}
              >
                <RadioGroupItemCard
                  id="move-org-move"
                  value="move"
                  label="Move"
                  description="The document becomes the workspace's and is saved to the cloud as you work."
                  icon={<CloudUpload />}
                />
                <RadioGroupItemCard
                  id="move-org-copy"
                  value="copy"
                  label="Save a copy"
                  description="A copy goes to the workspace; this document stays in this browser."
                  icon={<Copy />}
                />
              </RadioGroup>
            </Section>
          </>
        )}
      </DialogBody>
      <DialogActions>
        <Button variant="ghost" className="sm:ml-auto" disabled={running} onClick={onDone}>
          Cancel
        </Button>
        <Button disabled={!target || running} loading={running} onClick={() => void submit()}>
          {mode === 'move' ? 'Move' : 'Save copy'}
        </Button>
      </DialogActions>
    </>
  )
}

/** Where the open document lives, for the Location row of its settings. */
export interface DocumentLocation {
  /** "This browser", "Smith Garages", … */
  text: string
  /** The icon before it, as the project's location chip: this device, Personal or a workspace. */
  place?: 'device' | 'personal' | 'workspace'
  /** Opens Move to organization; absent: nowhere to move it (a cloud document, no organization). */
  onMove?: () => void
  /** A cloud document's Move to another workspace… (`DocumentWorkspaceMoveDialog`); absent: none. */
  onMoveToAnotherWorkspace?: () => void
}
