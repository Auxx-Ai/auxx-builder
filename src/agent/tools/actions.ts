/**
 * Menu-level control (A3 layer 3 and A8): `list_actions` and `run_action` over the open app's
 * agent-safe actions (`src/agent/core/actions.ts`), `list_documents`/`open_document` over the
 * library list (navigation only: nothing is created, written, trashed or deleted), on desktop
 * `import_document`, which copies a file the user confirms into the library, `import_design` (MF4),
 * an `.auxx` design from its bytes anywhere or its path on desktop, `create_document` and
 * `list_design_templates`.
 *
 * These tools work in both apps, so they are not in the design group: the routed app registers
 * them as their own group (`APP_AGENT_TOOL_GROUP`, `useAppAgentTools` in `src/app/app-routes.tsx`)
 * with the library and navigation it lends (`AgentDocumentsHost`). This file imports only
 * `src/agent/core` and zod, so the PDF route loads no design code through it.
 */
import { z } from 'zod'
import { APP_NAME, fullAppText, PDF_ONLY } from '../../config/app-edition'
import { agentActionSource } from '../core/actions'
import { agentOk, agentRefusal, defineAgentTool } from '../core/define'
import { type AgentNeed, withAgentNeeds } from '../core/needs'
import type { AgentHostBase, AgentResult, AnyAgentTool } from '../core/types'
import {
  decodeImportData,
  IMPORT_DESIGN_MAX_DATA_CHARS,
  IMPORT_DESIGN_MAX_DATA_MB,
  IMPORT_DESIGN_PATH_NEEDS_DESKTOP,
  IMPORT_DESIGN_TOOL,
  importDesignSourceRefusal,
} from '../core/import-design'
import { MOVE_PROJECT_TOOL } from './project-location-tools'

/** The registry group of the tools for the whole program. */
export const APP_AGENT_TOOL_GROUP = 'app'

/** The kinds of library document an agent can open (`board`: a detail board). */
export const AGENT_OPENABLE_KINDS = ['design', 'pdf', 'project', 'board'] as const
export type AgentOpenableKind = (typeof AGENT_OPENABLE_KINDS)[number]
// Typed as every kind, so the tools read one input type in both apps.
const LISTED_KINDS = PDF_ONLY
  ? (['pdf', 'project', 'board'] as unknown as typeof AGENT_OPENABLE_KINDS)
  : AGENT_OPENABLE_KINDS

/** One library document as `list_documents` returns it. */
export interface AgentDocumentInfo {
  id: string
  kind: AgentOpenableKind
  name: string
  /** ISO 8601, or null when the document saves none (designs). */
  modifiedAt: string | null
  folderId?: string
  /** An archived set: listed only with `includeArchived`. */
  archived?: true
}

/** What the routed app lends the document tools: its library list and its navigation. */
export interface AgentDocumentsHost {
  /** The documents outside Trash an agent can open, in library order. */
  list(): Promise<AgentDocumentInfo[]>
  /**
   * Opens document `id` as the user would from the library; a refusal, or null when it opened.
   * With `beside` (IL-8 step 3), a PDF is shown in a tile beside the open design instead, at
   * `page` when given, and the design stays on screen. With `sheets`, a project opens its Sheets
   * tab in the PDF app (its PDF tools then work on the project's sheets) instead of its overview.
   */
  open(
    id: string,
    options?: { beside?: boolean; page?: string | number; sheets?: boolean },
  ): Promise<string | null>
  /**
   * Copies the `.pdf` or `.auxx` file at `path` into the library after the user confirms it by name
   * (improvement plan IM-7); throws the refusal. Absent off desktop.
   */
  importFile?(path: string): Promise<{
    id: string
    kind: string
    fileName: string
    reused: boolean
  }>
  /**
   * `import_design`: the `.auxx` design file `bytes` imported into the library unopened, as File ›
   * Import design reads it (`src/app/agent-import-design.ts`), named `name` when given; throws the
   * import's refusal, nothing stored. Absent where designs cannot be imported.
   */
  importDesignBytes?(bytes: Uint8Array, name?: string): Promise<AgentImportedDesign>
  /** The same for the `.auxx` file at `path`, read on desktop only (asked per file). Absent elsewhere. */
  importDesignPath?(path: string, name?: string): Promise<AgentImportedDesign>
  /**
   * Makes a new design, saves it in the library (on desktop also its `.auxx` in the new-document
   * folder) and opens it (improvement plan IL-57): from a shape layout as the New design form does
   * with its starting values, else from a design template; throws the refusal (an unknown template
   * among them). Absent where designs cannot be made.
   */
  createDesign?(input: AgentNewDesignInput): Promise<{
    id: string
    name: string
    /** The design template it was made from; absent for a shape layout. */
    template?: { id: string; name: string }
  }>
  /** `list_design_templates` (DTM9, DTM20): the design templates the user can pick. Absent: none here. */
  listTemplates?(): Promise<AgentTemplateInfo[]>
}

/** What `create_document` asks the host to make (DTM20). */
export interface AgentNewDesignInput {
  name?: string
  /** A shape layout (`AGENT_DESIGN_TEMPLATES`), a design template's id or exact name; absent: the default template. */
  template?: string
}

/** One design template as `list_design_templates` returns it (DTM20). */
export interface AgentTemplateInfo {
  id: string
  name: string
  /** Built in, in the library on this device, or an organization's (its id in `organizationId`). */
  place: 'builtin' | 'device' | 'organization'
  organizationId?: string
  /** Absent when not known without reading the template. */
  units?: 'imperial' | 'feet' | 'metric' | 'meters'
  description?: string
  /** The one `create_document` uses when no template is named. */
  isDefault: boolean
}

/** A design `import_design` imported. */
export interface AgentImportedDesign {
  id: string
  name: string
  /** Files the design names that the backup lacked or that could not be stored. */
  missingFiles?: number
}

/** The New design form's layouts an agent can start from: "custom" is Empty design (no walls). */
export const AGENT_DESIGN_TEMPLATES = ['custom', 'rectangle', 'l-shape'] as const
export type AgentDesignTemplate = (typeof AGENT_DESIGN_TEMPLATES)[number]

/** Whether `value` is one of the shape layouts rather than a design template's id or name. */
export const isAgentDesignTemplate = (value: string): value is AgentDesignTemplate =>
  (AGENT_DESIGN_TEMPLATES as readonly string[]).includes(value)

/** `create_document` naming a template that is not there (DTM20). */
export const unknownTemplateText = (name: string): string =>
  `There is no design template "${name}". List them with list_design_templates and name one by its id or exact name.`

/** `import_document` where files cannot be read (the browser, a cloud connection). */
export const IMPORT_DOCUMENT_DESKTOP_ONLY = `import_document works in the ${APP_NAME} desktop app only. Ask the user to add the file to the library.`

/** An input kept for the full app, as Auxx PDF alone describes it. */
const NOT_IN_THIS_APP = 'Not used by this app.'

/** A POSIX (`/Users/…`) or Windows (`C:\\…`, `\\\\server\\…`) absolute path. */
const isAbsolutePath = (path: string): boolean =>
  path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')

const noActions = (host: AgentHostBase) =>
  agentRefusal(`The ${host.kind} app lends no actions to agents yet.`)

/** `list_actions`. */
export const LIST_ACTIONS_TOOL = defineAgentTool({
  name: 'list_actions',
  title: 'List actions',
  description:
    "Lists the menu actions an agent may run in the open document's app with run_action: id, label, menu, whether it is disabled now (with the reason) and a toggle's checked state. Only immediate actions with no pointer step or dialog are offered (selection, temporary hide/isolate, camera and view switching, panels, schedule CSV download). Availability follows the current selection and view, so list again after changing them.",
  documentKind: 'any',
  effect: 'read',
  input: z.strictObject({}),
  run(host: AgentHostBase) {
    const source = agentActionSource(host.kind)
    if (!source) return noActions(host)
    return agentOk({ kind: host.kind, actions: source.list() })
  },
})

/** `run_action`. */
export const RUN_ACTION_TOOL = defineAgentTool({
  name: 'run_action',
  title: 'Run action',
  description:
    'Runs one action listed by list_actions, by id, as its menu item would (for example ' +
    fullAppText('"all" selects everything in the open view of a design, ') +
    '"select-all" every markup of a PDF page). Refused when the id is not listed or the action is disabled now (the reason says why). Read the result with get_context or the read tools.',
  documentKind: 'any',
  effect: 'edit',
  input: z.strictObject({ id: z.string().min(1).describe('An action id from list_actions.') }),
  run(host: AgentHostBase, { id }) {
    const source = agentActionSource(host.kind)
    if (!source) return noActions(host)
    const refusal = source.run(id)
    return refusal ? agentRefusal(refusal) : agentOk({ ran: id })
  },
})

/** The tools for the whole program over `documents`. */
export function createAppAgentTools(documents: AgentDocumentsHost): AnyAgentTool[] {
  const listDocuments = defineAgentTool({
    name: 'list_documents',
    title: 'List documents',
    description:
      'Lists the ' +
      fullAppText('designs, ') +
      'PDFs, projects and detail boards in the library (Trash left out): id, kind, name, last change and folder id; the board tools (list_boards, get_board) read boards. Archived projects (old projects the user put away) are left out unless includeArchived is true; they are listed with archived: true. Open one with open_document. Works with no document open.',
    documentKind: 'any',
    requiresDocument: false,
    effect: 'read',
    input: z.strictObject({
      kind: z
        .enum([...LISTED_KINDS, 'set'])
        .optional()
        .describe('Only documents of this kind ("set" is the old name of "project").'),
      includeArchived: z
        .boolean()
        .optional()
        .describe('Also list archived projects (left out by default).'),
    }),
    async run(_host: AgentHostBase | null, { kind: named, includeArchived }) {
      const kind = named === 'set' ? 'project' : named
      const listed = await documents.list()
      return agentOk({
        documents: listed.filter(
          (document) =>
            (!kind || document.kind === kind) && (includeArchived || !document.archived),
        ),
      })
    },
  })
  const listProjects = defineAgentTool({
    name: 'list_projects',
    title: 'List projects',
    description:
      'Lists the projects in the library (Trash left out), as list_documents { kind: "project" } does: id, kind, name, last change and folder id. A project holds the drawings' +
      fullAppText(', designs, estimates') +
      ' and detail boards of one job; get_project reads one. Archived projects are left out unless includeArchived is true. Works with no document open.',
    documentKind: 'any',
    requiresDocument: false,
    effect: 'read',
    input: z.strictObject({
      includeArchived: z
        .boolean()
        .optional()
        .describe('Also list archived projects (left out by default).'),
    }),
    async run(_host: AgentHostBase | null, { includeArchived }) {
      const listed = await documents.list()
      return agentOk({
        projects: listed.filter(
          (document) => document.kind === 'project' && (includeArchived || !document.archived),
        ),
      })
    },
  })
  const openDocument = defineAgentTool({
    name: 'open_document',
    title: 'Open document',
    description:
      'Opens a library document by documentId (an id from list_documents) as the user would from the library: ' +
      fullAppText('a design in the design app, ') +
      "a PDF or a detail board in the PDF app, inside its project when it is in one; a project opens its overview (its documents by section, no app; open one of its documents for its tools), or with sheets: true its Sheets tab in the PDF app, made the active tab (the PDF tools then work on the project's sheets; a Sheets tab's id, sheets.<projectId>, opens it too). The tools then follow the opened document; call get_context to confirm it is open." +
      fullAppText(
        ' With beside: true, a PDF is shown in a tile beside the open design instead (the user sees the sheet next to the model): the design stays open and its tools stay active, the PDF read tools read the PDF by documentId, and pageId turns the tile to a page, so call it again with pageId to show the user the page you are reading.',
      ) +
      ' Nothing is created, changed or deleted. show: false opens nothing and only checks the document is in the library. Works with no document open' +
      fullAppText(' (except beside, which needs a design open)') +
      '.',
    documentKind: 'any',
    requiresDocument: false,
    effect: 'read',
    // C1, AT2: `page` is the old name of `pageId` (for one release).
    aliases: { id: 'documentId', page: 'pageId' },
    input: z.strictObject({
      documentId: z.string().min(1).describe('A document id from list_documents.'),
      beside: z
        .boolean()
        .optional()
        .describe(
          PDF_ONLY
            ? NOT_IN_THIS_APP
            : 'Show this PDF in a tile beside the open design instead of switching to it. PDFs only; needs a design open.',
        ),
      pageId: z
        .union([z.number().int().min(1), z.string().min(1)])
        .optional()
        .describe(
          'With beside: the page to show, a number from 1, a sheet number (A2.20) or a page id. Default: the page shown, else the first.',
        ),
      sheets: z
        .boolean()
        .optional()
        .describe(
          'A project: open its Sheets tab (made active) instead of its overview, for the PDF tools on its sheets.',
        ),
      // OP5: the cloud MCP's open_document inputs, so one call works on both.
      show: z
        .boolean()
        .optional()
        .describe(
          'false: do not open a window, only check the document is in the library; calls naming it by documentId then run on it without a window (the desktop MCP). Default true: open it for the user to see.',
        ),
      withSet: z
        .boolean()
        .optional()
        .describe(
          PDF_ONLY
            ? NOT_IN_THIS_APP
            : "The cloud connection's option to add a design's project to its session; the app has no session, so it changes nothing here.",
        ),
    }),
    async run(
      _host: AgentHostBase | null,
      { documentId: id, beside, pageId: page, sheets, show },
    ): Promise<AgentResult> {
      if (show === false) {
        if (beside || sheets)
          return agentRefusal('show: false cannot be combined with beside or sheets.')
        const entry = (await documents.list()).find((candidate) => candidate.id === id)
        if (!entry)
          return agentRefusal(
            `There is no document "${id}" in the library. List them with list_documents.`,
          )
        return agentOk({
          documentId: id,
          kind: entry.kind,
          name: entry.name,
          opened: false,
          message:
            'Not opened (show: false). Name it with documentId in later calls: a window that has it open runs them, else, in the desktop app, they run on it without a window.',
        })
      }
      if (page !== undefined && !beside)
        return agentRefusal(
          `pageId works with beside: true only${fullAppText(' (a PDF beside the design)')}.`,
        )
      if (sheets && beside) return agentRefusal('sheets and beside cannot be combined.')
      const refusal = await documents.open(
        id,
        beside ? { beside, page } : sheets ? { sheets } : undefined,
      )
      return refusal
        ? agentRefusal(refusal)
        : agentOk(
            beside ? { shownBeside: id, ...(page !== undefined ? { page } : {}) } : { opened: id },
          )
    },
  })
  const importDocument = defineAgentTool({
    name: 'import_document',
    title: 'Import document',
    description:
      "Copies a .pdf or .auxx file from this computer into the library without opening it (desktop app only). The user is asked first, by the file's name, each time; the file itself is not changed. A PDF the library already has is not copied again. Returns the document id for documentId (list_pages, place_underlay) or open_document.",
    documentKind: 'any',
    requiresDocument: false,
    effect: 'edit',
    // It adds to the library and leaves the open document alone: a view-only one does not refuse it.
    editsOpenDocument: false,
    input: z.strictObject({
      path: z.string().min(1).describe('The absolute path of a .pdf or .auxx file.'),
    }),
    async run(_host: AgentHostBase | null, { path }) {
      if (!documents.importFile) return agentRefusal(IMPORT_DOCUMENT_DESKTOP_ONLY)
      if (!/\.(pdf|auxx)$/i.test(path.trim()))
        return agentRefusal('Only .pdf and .auxx files can be imported.')
      if (!isAbsolutePath(path.trim()))
        return agentRefusal(`"${path.trim()}" is not an absolute path. Give the file's full path.`)
      try {
        const imported = await documents.importFile(path.trim())
        return agentOk({
          documentId: imported.id,
          kind: imported.kind,
          fileName: imported.fileName,
          ...(imported.reused ? { reused: true } : {}),
        })
      } catch (error) {
        return agentRefusal(error instanceof Error ? error.message : String(error))
      }
    },
  })
  const createDocument = defineAgentTool({
    name: 'create_document',
    title: 'Create document',
    description:
      'Makes a new design in the library and opens it, as New design in the app does. "template" absent: the default design template (the user\'s; list_design_templates marks it). Any other value names a design template by id or exact name from list_design_templates; the design is a copy of its standards, levels, views, sheets and any model content, in its units. "custom", "rectangle" and "l-shape" are shape layouts instead: Empty design (Level 1 and Level 2 with their plans, no walls) or the New design form\'s starting garage (24′ × 24′, 10′ ceiling, a 16′ door and its lifts), in imperial units. "name" names it (default "Untitled design"). On desktop its .auxx file is written in the folder for new documents. The design tools then act on it; call get_context to confirm. Only designs can be made. Works with no document open; an open document is saved and left, as open_document does.',
    documentKind: 'any',
    requiresDocument: false,
    effect: 'edit',
    // It adds to the library and leaves the open document alone: a view-only one does not refuse it.
    editsOpenDocument: false,
    input: z.strictObject({
      kind: z.enum(['design']).describe('What to make; only "design" for now.'),
      name: z.string().trim().min(1).max(200).optional().describe("The new design's name."),
      template: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .optional()
        .describe(
          'A design template id or exact name from list_design_templates (default: the default template), or a shape layout: custom (no walls), rectangle or l-shape.',
        ),
    }),
    async run(_host: AgentHostBase | null, { name, template }) {
      if (!documents.createDesign) return agentRefusal('This app cannot make designs.')
      try {
        const created = await documents.createDesign({
          ...(name !== undefined ? { name } : {}),
          ...(template !== undefined ? { template } : {}),
        })
        return agentOk({
          documentId: created.id,
          kind: 'design',
          name: created.name,
          ...(created.template ? { template: created.template } : {}),
          opened: true,
        })
      } catch (error) {
        return agentRefusal(error instanceof Error ? error.message : String(error))
      }
    },
  })
  const listTemplates = defineAgentTool({
    name: 'list_design_templates',
    title: 'List templates',
    description:
      'Lists the design templates a new design can start from (create_document { template }): id, name, place ("builtin", "device" for the library on this device, or "organization" with organizationId), units when known, description, and isDefault for the one used when no template is named. Templates are saved and replaced by the user, not by agents. Works with no document open.',
    documentKind: 'any',
    requiresDocument: false,
    effect: 'read',
    input: z.strictObject({}),
    async run() {
      if (!documents.listTemplates) return agentRefusal('This app has no design templates.')
      return agentOk({ templates: await documents.listTemplates() })
    },
  })
  const importDesign = defineAgentTool({
    name: IMPORT_DESIGN_TOOL,
    title: 'Import design',
    description: `Imports an .auxx design backup into the library on this device without opening it, as File › Import design does: the same checks and schema upgrade; a file that is refused (a .json backup, another kind of .auxx, a damaged file) adds nothing. Exactly one of path (an absolute path, read by the desktop app only, which asks the user first) or data (the file's bytes as base64, up to ${IMPORT_DESIGN_MAX_DATA_MB} MB). name renames the imported design. Returns its documentId for open_document and the design tools.`,
    documentKind: 'any',
    requiresDocument: false,
    effect: 'edit',
    // It adds to the library and leaves the open document alone: a view-only one does not refuse it.
    editsOpenDocument: false,
    input: z.strictObject({
      path: z
        .string()
        .min(1)
        .optional()
        .describe('The absolute path of a .auxx file on the computer the desktop app runs on.'),
      data: z
        .string()
        .min(1)
        .max(IMPORT_DESIGN_MAX_DATA_CHARS)
        .optional()
        .describe("The .auxx file's bytes, base64."),
      name: z.string().trim().min(1).max(200).optional().describe("The imported design's name."),
      device: z
        .string()
        .min(1)
        .optional()
        .describe(
          "The cloud connection's choice of device; the app imports on its own device, so it changes nothing here.",
        ),
    }),
    async run(_host: AgentHostBase | null, input) {
      const refusal = importDesignSourceRefusal(input)
      if (refusal) return agentRefusal(refusal)
      const { path, data, name } = input
      try {
        let imported: AgentImportedDesign
        if (path !== undefined) {
          if (!documents.importDesignPath) return agentRefusal(IMPORT_DESIGN_PATH_NEEDS_DESKTOP)
          if (!isAbsolutePath(path.trim()))
            return agentRefusal(
              `"${path.trim()}" is not an absolute path. Give the file's full path.`,
            )
          imported = await documents.importDesignPath(path.trim(), name)
        } else {
          if (!documents.importDesignBytes) return agentRefusal('This app cannot import designs.')
          const decoded = decodeImportData(data ?? '')
          if ('refusal' in decoded) return agentRefusal(decoded.refusal)
          imported = await documents.importDesignBytes(decoded.bytes, name)
        }
        return agentOk({
          documentId: imported.id,
          kind: 'design',
          name: imported.name,
          place: 'local',
          opened: false,
          ...(imported.missingFiles ? { missingFiles: imported.missingFiles } : {}),
          message: `"${imported.name}" was imported into the library on this device (not opened).${imported.missingFiles ? ` ${imported.missingFiles} of the files it names were not in the backup.` : ''}`,
        })
      } catch (error) {
        return agentRefusal(error instanceof Error ? error.message : String(error))
      }
    },
  })
  // H2: the library tools reach the library's documents (the app's; never a headless runner's).
  const library: readonly AgentNeed[] = ['library']
  return withAgentNeeds(
    [
      LIST_ACTIONS_TOOL,
      RUN_ACTION_TOOL,
      listDocuments,
      listProjects,
      openDocument,
      importDocument,
      importDesign,
      createDocument,
      listTemplates,
      // A project moved to a workspace.
      MOVE_PROJECT_TOOL,
    ],
    {
      list_documents: library,
      list_projects: library,
      open_document: library,
      import_document: library,
      [IMPORT_DESIGN_TOOL]: library,
      create_document: library,
      list_design_templates: library,
      move_project: library,
    },
  )
}
