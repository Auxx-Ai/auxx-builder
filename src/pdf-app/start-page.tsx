/** The start page (`/`): open or make a PDF, make a project, and what was opened last. */
import { useNavigate } from '@tanstack/react-router'
import { FilePlus2, FileText, FolderKanban, FolderOpen, FolderPlus } from 'lucide-react'
import { type ReactNode, useMemo, useRef, useState } from 'react'
import { usePlatform } from '../platform/platform-context'
import { handOffNewPdf, handOffToPdf } from '../shell/document-handoff'
import { recentSets } from '../shell/document-set-rule'
import { projectOverviewRouteOf, projectRouteOf } from '../shell/project-routes'
import { useFileDropTarget } from '../shell/ui/file-drop/targets'
import { Button } from '../ui/components/button'
import { Input } from '../ui/components/input'
import { toast } from '../ui/components/sonner'
import {
  DocumentDialog,
  DocumentDialogActions,
  DocumentDialogBody,
} from '../ui/document-dialog-parts'
import { NO_PDF_DOCUMENT } from '../ui/project-workspace'
import { useLibraryEntries } from '../shell/library-store'
import { useRecentDocuments } from '../ui/recent-documents'

const NEW_PDF_ROUTE = `/pdf/${NO_PDF_DOCUMENT}`
const RECENT_ROWS = 8

/** Projects opened last first, then the rest by name. */
export function orderedProjects<T extends { id: string; name: string }>(
  projects: readonly T[],
  recent: readonly string[],
): T[] {
  const place = (id: string) => {
    const at = recent.indexOf(id)
    return at < 0 ? recent.length : at
  }
  return [...projects].sort((a, b) => place(a.id) - place(b.id) || a.name.localeCompare(b.name))
}

function Row(props: { icon: ReactNode; name: string; detail?: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={props.onOpen}
      className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-accent [&_svg]:size-4 [&_svg]:shrink-0"
    >
      {props.icon}
      <span className="truncate">{props.name}</span>
      {props.detail && (
        <span className="ml-auto truncate pl-4 text-xs text-muted-foreground">{props.detail}</span>
      )}
    </button>
  )
}

function Rows({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h2 className="px-2 text-xs font-medium text-muted-foreground">{title}</h2>
      {children}
    </section>
  )
}

function NewProject({ onClose }: { onClose: () => void }) {
  const go = useNavigate()
  const { library } = usePlatform()
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const create = async () => {
    if (!name.trim()) return setError('Enter a name for the project.')
    setBusy(true)
    try {
      const project = await library.createProject(name.trim())
      onClose()
      void go({ href: projectOverviewRouteOf(project.documentId) })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      setBusy(false)
    }
  }
  return (
    <DocumentDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="New project"
      description="A project holds a building's drawings and boards"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void create()
        }}
      >
        <DocumentDialogBody>
          <Input
            autoFocus
            aria-label="Project name"
            placeholder="Project name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </DocumentDialogBody>
      </form>
      <DocumentDialogActions
        error={error}
        busy={busy}
        onCancel={onClose}
        submitLabel="Create project"
        onSubmit={() => void create()}
      />
    </DocumentDialog>
  )
}

export function StartPage() {
  const go = useNavigate()
  const { library, documentFiles } = usePlatform()
  const page = useRef<HTMLDivElement | null>(null)
  const [naming, setNaming] = useState(false)
  const { entries } = useLibraryEntries(library)
  const recent = useRecentDocuments(
    'pdf',
    null,
    (kind, id) => {
      if (kind === 'pdf') void go({ href: projectRouteOf(kind, id, null) })
    },
    undefined,
    RECENT_ROWS,
    false,
    true,
  )
  const projects = useMemo(
    () =>
      orderedProjects(
        entries.filter((entry) => entry.kind === 'project' && !entry.trashed && !entry.archived),
        recentSets(),
      ),
    [entries],
  )
  const open = (run: Promise<unknown> | undefined) =>
    void run?.catch((error: unknown) =>
      toast.error(error instanceof Error ? error.message : String(error)),
    )
  const openFiles = async (files: readonly File[]) => {
    if (await documentFiles?.openDropped(files)) return
    handOffToPdf(files.filter((file) => /\.pdf$/i.test(file.name)))
    void go({ href: NEW_PDF_ROUTE })
  }
  useFileDropTarget(page, {
    accepts: ['pdf', 'auxx'],
    label: 'Open',
    onDrop: (files) => open(openFiles(files)),
  })
  return (
    <div ref={page} className="home-host" data-start-page="">
      <div className="absolute inset-0 overflow-auto">
        <main className="mx-auto flex max-w-2xl flex-col gap-8 px-6 py-16">
          <h1 className="px-2 text-2xl font-semibold">Auxx PDF</h1>
          <div className="flex flex-wrap gap-2 px-2">
            <Button variant="outline" onClick={() => open(documentFiles?.openDialog())}>
              <FolderOpen /> Open file…
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                handOffNewPdf()
                void go({ href: NEW_PDF_ROUTE })
              }}
            >
              <FilePlus2 /> New PDF…
            </Button>
            <Button variant="outline" onClick={() => setNaming(true)}>
              <FolderPlus /> New project…
            </Button>
          </div>
          {recent.length > 0 && (
            <Rows title="Recent">
              {recent.map((document) => (
                <Row
                  key={document.key}
                  icon={<FileText />}
                  name={document.name}
                  detail={document.detail}
                  onOpen={document.open}
                />
              ))}
            </Rows>
          )}
          {projects.length > 0 && (
            <Rows title="Projects">
              {projects.map((project) => (
                <Row
                  key={project.id}
                  icon={<FolderKanban />}
                  name={project.name}
                  onOpen={() => void go({ href: projectOverviewRouteOf(project.id) })}
                />
              ))}
            </Rows>
          )}
        </main>
      </div>
      {naming && <NewProject onClose={() => setNaming(false)} />}
    </div>
  )
}
