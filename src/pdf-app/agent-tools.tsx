/**
 * The tools AI apps on this computer get on every page (the local MCP server, `agent-endpoint.tsx`):
 * the library's PDFs, boards and projects, the app's actions, and reading any library PDF. The PDF
 * app adds its own while it is shown. The registry leaves out the tools for designs and estimates
 * (`edition-tools.ts`).
 */
import { useNavigate } from '@tanstack/react-router'
import { useEffect } from 'react'
import { registerAgentTools } from '../agent/core/registry'
import type { AgentDocumentsHost, AgentOpenableKind } from '../agent/tools/actions'
import { agentOpenTarget, agentPlacer } from '../app-windows/agent-placement'
import type { Platform } from '../platform/platform'
import { usePlatform } from '../platform/platform-context'
import { projectOverviewRouteOf, projectRouteOf } from '../shell/project-routes'
import {
  openProjectSheets,
  projectOfSheetsTab,
  projectSheetsDocumentId,
  projectSheetsRouteOf,
} from '../shell/project-sheets-route'

const OPENABLE = new Set<string>(['pdf', 'board', 'project'])

function documentsHost(
  platform: Platform,
  placer: ReturnType<typeof agentPlacer>,
  navigate: (href: string) => Promise<void>,
): AgentDocumentsHost {
  const { library, documentFiles } = platform
  const list = async () =>
    (await library.listLibrary())
      .filter((entry) => !entry.trashed && OPENABLE.has(entry.kind))
      .map((entry) => ({
        id: entry.id,
        kind: entry.kind as AgentOpenableKind,
        name: entry.name,
        modifiedAt: entry.modifiedAt,
        ...(entry.folderId ? { folderId: entry.folderId } : {}),
        ...(entry.archived ? { archived: true as const } : {}),
      }))
  return {
    list,
    ...(documentFiles && { importFile: (path: string) => documentFiles.importPath(path) }),
    async open(asked, options) {
      const tabProject = projectOfSheetsTab(asked)
      const id = tabProject ?? asked
      const entry = (await list()).find((candidate) => candidate.id === id)
      if (!entry)
        return `There is no document "${id}" in the library. List them with list_documents.`
      if (options?.beside) return 'Auxx PDF opens a PDF on its own. Open it without beside.'
      const sheets = !!options?.sheets || tabProject !== null
      if (sheets && entry.kind !== 'project')
        return `Only a project has a Sheets tab; "${entry.name}" is a ${entry.kind}. Open it without sheets.`
      const placed = await placer.place(
        sheets
          ? {
              kind: 'project',
              projectId: id,
              documentId: projectSheetsDocumentId(id),
              documentKind: 'pdf',
            }
          : agentOpenTarget(entry.kind, id),
      )
      if (placed === 'existing' || placed === 'elsewhere') return null
      if (sheets) {
        if (!openProjectSheets({ projectId: id })) await navigate(projectSheetsRouteOf(id))
      } else if (entry.kind === 'pdf' || entry.kind === 'board')
        await navigate(projectRouteOf(entry.kind, id, null))
      else await navigate(projectOverviewRouteOf(id))
      return null
    },
  }
}

export function AgentTools() {
  const go = useNavigate()
  const platform = usePlatform()
  useEffect(() => {
    if (!platform.capabilities.agentApi) return
    const { library, assets, projectSheets, files, documentFiles } = platform
    const placer = agentPlacer(platform.documentWindows)
    const documents = documentsHost(platform, placer, async (href) => void (await go({ href })))
    let current = true
    const stops: (() => void)[] = []
    void import('../agent/tools/actions').then((tools) => {
      if (!current) return
      stops.push(
        registerAgentTools(tools.APP_AGENT_TOOL_GROUP, tools.createAppAgentTools(documents)),
      )
    })
    void import('../pdf/agent/read-entry').then((entry) => {
      if (!current) return
      stops.push(
        entry.registerPdfReadTools({
          library,
          assets,
          projectSheets,
          files,
          ...(documentFiles && { documentFiles }),
        }),
      )
    })
    return () => {
      current = false
      for (const stop of stops) stop()
      placer.dispose()
    }
  }, [platform, go])
  return null
}
