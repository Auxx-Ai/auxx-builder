/**
 * Settings › Takeoff guides: a workspace's guides, one row each (discipline, name, version, last
 * edited) with a **Default for new projects** switch (at most one per discipline: setting it clears
 * the others of that discipline, `setDefaultGuide`), and New guide… (an Auxx starter or empty, the
 * Estimator's `NewGuideDialog`), Duplicate, Rename, Delete (to Trash) and Edit (the guide editor on
 * `/guide/$id`, `openGuideEditor`).
 *
 * Two places draw it: Account settings › the workspace (`orgId` its organization, `role` the
 * person's role there) and Settings › This device for the guides on this device that belong to no
 * workspace (`orgId` null). A workspace's guides are read from their working copies in this
 * browser's library; the page downloads the ones it has none of yet (`CloudDocuments.open`). Only
 * admins and owners change a workspace's guides (TG2, `guideEditRefusal`): the others see the list
 * read only with the reason.
 */
import { BookMarked, Copy, PencilLine, Plus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  copyName,
  createGuideDocument,
  duplicateGuideDocument,
  type GuideDocument,
  guideDisciplineLabel,
  guideEditRefusal,
  setDefaultGuide,
  sortedGuides,
} from '../../guides'
import { PDF_ONLY } from '../../config/app-edition'
import { usePlatform } from '../../platform/platform-context'
import { openGuideEditor } from '../../shell/guide-open'
import { useCloudDocuments } from '../cloud-document'
import { Button } from '../components/button'
import { EmptySection, Section, SECTION_FLAT } from '../components/section'
import { toast } from '../components/sonner'
import { Switch } from '../components/switch'
import { TreeRow } from '../components/tree-row'
import { TreeRowList } from '../components/tree-row-list'
import { PageNote } from '../project-settings-page'
import { formatDate } from '../project-home/parts'
import { RenameActions, RenameField } from '../rename-input'
import { RowMenu, RowMenuDelete, RowMenuItem, RowMenuRename, RowMenuSeparator } from '../row-menu'
import { NewGuideDialog, type NewGuideRequest } from './new-guide-dialog'

/** A guide of the page: its library entry and its document. */
export interface GuideSettingsRow {
  libraryId: string
  revisionId: string
  guide: GuideDocument
  /** Its cloud document, for a workspace's guide. */
  cloud?: { orgId: string; documentId: string }
}

/** Whether this target has takeoff guides (with the PDF app; not the Shopify embed). */
export const useTakeoffGuidesAvailable = (): boolean => usePlatform().capabilities.pdfApp

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * The guides of workspace `orgId` (null: this device's, linked to no organization) in this
 * browser's library, read again on every library or cloud change; null until read.
 */
export function useWorkspaceGuides(orgId: string | null): GuideSettingsRow[] | null {
  const { library } = usePlatform()
  const cloud = useCloudDocuments()
  const [rows, setRows] = useState<GuideSettingsRow[] | null>(null)
  const [generation, setGeneration] = useState(0)
  useEffect(() => {
    const changed = () => setGeneration((n) => n + 1)
    const stops = [library.subscribe(changed), library.subscribeOwnWrites(changed)]
    if (cloud) stops.push(cloud.subscribe(changed))
    return () => {
      for (const stop of stops) stop()
    }
  }, [library, cloud])
  // A workspace's guides with no working copy here yet are downloaded once each.
  const asked = useRef(new Set<string>())
  useEffect(() => {
    if (!cloud || orgId === null) return
    const listing = cloud.organizations().find((each) => each.organization.id === orgId)
    for (const document of listing?.documents ?? []) {
      if (document.kind !== 'guide' || document.trashedAt !== null) continue
      if (cloud.localId(document.id) || asked.current.has(document.id)) continue
      asked.current.add(document.id)
      void cloud.open(orgId, document.id).catch(() => {})
    }
  }, [cloud, orgId, generation])
  useEffect(() => {
    let current = true
    void (async () => {
      const entries = (await library.listLibrary()).filter(
        (entry) =>
          entry.kind === 'guide' && !entry.trashed && (entry.cloud?.orgId ?? null) === orgId,
      )
      const read: GuideSettingsRow[] = []
      for (const entry of entries)
        try {
          const guide = await library.readGuide(entry.id)
          read.push({
            libraryId: entry.id,
            revisionId: guide.revisionId,
            guide,
            ...(entry.cloud && {
              cloud: { orgId: entry.cloud.orgId, documentId: entry.cloud.documentId },
            }),
          })
        } catch {
          /* unreadable: left out */
        }
      if (current) setRows(sortedGuides(read))
    })().catch(() => current && setRows([]))
    return () => {
      current = false
    }
  }, [library, orgId, generation])
  return rows
}

export function TakeoffGuidesPage({
  orgId,
  role,
  onClose,
}: {
  /** The workspace's organization; null: the guides on this device. */
  orgId: string | null
  /** The person's role in that organization (null on this device). */
  role: string | null
  /** Closes the settings dialog (Edit opens the guide editor behind it). */
  onClose(): void
}) {
  const { library } = usePlatform()
  const cloud = useCloudDocuments()
  const rows = useWorkspaceGuides(orgId)
  const refusal = orgId === null ? null : guideEditRefusal(role)
  const [creating, setCreating] = useState(false)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const run = useCallback(async (key: string, action: () => Promise<unknown>) => {
    setBusy(key)
    try {
      await action()
      return null
    } catch (error) {
      toast.error(message(error))
      return message(error)
    } finally {
      setBusy(null)
    }
  }, [])

  /** Saves a new guide here, then moves it to the workspace (its cloud document). */
  const saveNew = useCallback(
    async (guide: GuideDocument) => {
      await library.saveGuide(guide, null)
      if (orgId !== null && cloud)
        await cloud.moveToOrganization({ id: guide.documentId, kind: 'guide' }, orgId)
    },
    [library, cloud, orgId],
  )

  const create = async (request: NewGuideRequest): Promise<string | null> => {
    if (refusal) return refusal
    try {
      await saveNew(
        createGuideDocument({
          name: request.name,
          discipline: request.discipline,
          ...(request.starter && {
            starter: { id: request.starter.id, version: request.starter.version },
          }),
        }),
      )
      return null
    } catch (error) {
      return message(error)
    }
  }

  const names = useMemo(() => (rows ?? []).map((row) => row.guide.name), [rows])
  const duplicate = (row: GuideSettingsRow) =>
    run(row.libraryId, () =>
      saveNew(duplicateGuideDocument(row.guide, copyName(row.guide.name, names))),
    )
  const rename = (row: GuideSettingsRow, name: string) =>
    run(row.libraryId, async () => {
      await library.renameDocument(row.libraryId, name.trim(), row.revisionId)
      setRenaming(null)
    })
  // To Trash as other documents: a workspace's in the cloud (`followTrash` moves its copy).
  const trash = (row: GuideSettingsRow) =>
    run(row.libraryId, async () => {
      if (row.cloud && cloud) await cloud.trash(row.cloud.orgId, row.cloud.documentId)
      else await library.trash(row.libraryId, row.revisionId)
      toast.success(`${row.guide.name} moved to Trash.`)
    })
  // PG8: the guides of the discipline that change, saved together.
  const setDefault = (row: GuideSettingsRow, on: boolean) =>
    run(`default:${row.libraryId}`, async () => {
      const all = rows ?? []
      for (const changed of setDefaultGuide(
        all.map((each) => each.guide),
        row.guide,
        on,
      )) {
        const at = all.find((each) => each.guide.documentId === changed.documentId)
        if (at) await library.saveGuide(changed, at.revisionId)
      }
    })
  const edit = (row: GuideSettingsRow) => {
    if (openGuideEditor(row.libraryId)) onClose()
  }

  return (
    <div className="flex flex-col gap-3" data-testid="takeoff-guides-settings">
      <PageNote>
        {orgId === null
          ? 'The takeoff guides on this device. '
          : 'The workspace’s takeoff guides, read by AI agents during takeoff. '}
        A new project starts with the default guide of each discipline; a project can add or replace
        guides on its overview.
      </PageNote>
      <Section
        title="Takeoff guides"
        secondary={rows?.length ? String(rows.length) : undefined}
        collapsible={false}
        plainTitle
        className={SECTION_FLAT}
        actions={
          <Button
            size="xs"
            variant="outline"
            disabled={!!refusal}
            title={refusal ?? undefined}
            data-testid="takeoff-guides-new"
            onClick={() => setCreating(true)}
          >
            <Plus /> New guide…
          </Button>
        }
      >
        {refusal && (
          <p
            className="m-0 mb-2 text-xs text-muted-foreground"
            data-testid="takeoff-guides-refusal"
          >
            {refusal} You can read the guides and open them in the guide editor.
          </p>
        )}
        {rows === null ? (
          <EmptySection orientation="horizontal" loading title="Reading guides…" />
        ) : rows.length === 0 ? (
          <EmptySection
            orientation="horizontal"
            title="No takeoff guides yet."
            description={refusal ? undefined : 'Start one from an Auxx starter with New guide….'}
          />
        ) : (
          <div role="list" aria-label="Takeoff guides">
            <TreeRowList
              items={rows}
              getKey={(row) => row.libraryId}
              renderRow={(row) => {
                const name = row.guide.name
                const editingName = renaming?.id === row.libraryId ? renaming : null
                const edited = formatDate(row.guide.modifiedAt)
                return (
                  <div role="listitem" data-guide-row={row.libraryId}>
                    <TreeRow
                      compact
                      icon={<BookMarked />}
                      title={
                        editingName ? undefined : (
                          <span className="flex min-w-0 items-baseline gap-1.5">
                            <span className="shrink-0 text-muted-foreground">
                              {guideDisciplineLabel(row.guide.discipline)}
                            </span>
                            <span className="truncate">{name}</span>
                          </span>
                        )
                      }
                      titleContent={
                        editingName ? (
                          <RenameField
                            label={`Name of ${name}`}
                            value={editingName.name}
                            onChange={(next) => setRenaming({ id: row.libraryId, name: next })}
                            onAccept={() => void rename(row, editingName.name)}
                            onCancel={() => setRenaming(null)}
                          />
                        ) : undefined
                      }
                      secondary={`v${row.guide.version}${edited ? ` · ${edited}` : ''}`}
                      ariaLabel={name}
                      onDoubleClick={() => edit(row)}
                      actions={
                        editingName ? (
                          <RenameActions
                            value={editingName.name}
                            {...(busy === row.libraryId && { busy: `Renaming ${name}` })}
                            onAccept={() => void rename(row, editingName.name)}
                            onCancel={() => setRenaming(null)}
                          />
                        ) : undefined
                      }
                      endActions={
                        <span className="flex items-center gap-1.5">
                          <span className="text-xs text-muted-foreground">Default</span>
                          <Switch
                            aria-label={`Default ${guideDisciplineLabel(row.guide.discipline)} guide for new projects: ${name}`}
                            checked={!!row.guide.default}
                            disabled={!!refusal || busy === `default:${row.libraryId}`}
                            title={refusal ?? 'Default for new projects'}
                            data-testid="takeoff-guide-default"
                            onCheckedChange={(on) => void setDefault(row, on)}
                          />
                          <RowMenu label={`Guide actions ${name}`}>
                            {/* The guide editor is a route of the full app. */}
                            {!PDF_ONLY && (
                              <RowMenuItem onSelect={() => edit(row)}>
                                <PencilLine /> Edit
                              </RowMenuItem>
                            )}
                            <RowMenuItem
                              disabled={!!refusal}
                              title={refusal ?? undefined}
                              onSelect={() => void duplicate(row)}
                            >
                              <Copy /> Duplicate
                            </RowMenuItem>
                            <RowMenuRename
                              {...(refusal && { disabledReason: refusal })}
                              onSelect={() => setRenaming({ id: row.libraryId, name })}
                            />
                            <RowMenuSeparator />
                            <RowMenuDelete
                              label="Delete"
                              refusal={() => refusal}
                              onSelect={() => void trash(row)}
                            />
                          </RowMenu>
                        </span>
                      }
                    />
                  </div>
                )
              }}
            />
          </div>
        )}
      </Section>
      <NewGuideDialog open={creating} onOpenChange={setCreating} onCreate={create} />
    </div>
  )
}
