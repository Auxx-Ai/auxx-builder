/**
 * The takeoff template tools (one agent path): `list_takeoff_templates` gives the templates a
 * project could apply with what would land, and `apply_takeoff_template` applies one, one step of
 * the project's history (`undo { scope: "project" }`). Both run the dialog's own functions
 * (`../project/apply-takeoff-template.ts`). Registered with the set tools, so they run with any
 * document open or none, and no PDF is read.
 *
 * `list_template_changes` and `accept_template_changes` run the Project page's own functions
 * (`../project/template-changes.ts`), so a change is listed with its $ effect per bid and accepted
 * as one step of the project's history.
 *
 * A book is read through the estimate link, so on a target with none lent (a cloud container) they
 * refuse, saying so; `src/pdf` may not read a book itself.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, dryRunField } from '../../agent/core/define'
import type { AnyAgentTool } from '../../agent/core/types'
import type { TakeoffTemplatePreview } from '../../platform/project-mode'
import { estimateLinkSource } from '../../shell/estimate-link'
import { takeoffTemplateChoices } from '../../shell/takeoff-template-choices'
import {
  applyTakeoffTemplate,
  previewTakeoffTemplate,
  type TakeoffTemplateRun,
} from '../project/apply-takeoff-template'
import {
  addFamilyToBook,
  type FamilyToBookRun,
  previewFamilyToBook,
} from '../project/add-family-to-book'
import { projectTakeoffOf } from '../project/takeoff-setup'
import {
  acceptTemplateChanges,
  listTemplateChanges,
  type TemplateChangesRun,
} from '../project/template-changes'
import type { TemplateWhatIf } from '../project/template-what-if'
import { folderNamedBy } from '../model/condition-family'
import { setIdField, setIdFor, type SetToolDeps, setTool } from './set-tools'

/** A preview as the agent reads it: with how many existing families new defaults reach (WE38). */
const answerOf = (preview: TakeoffTemplatePreview) => ({
  ...preview,
  familiesWithNewDefaultsCount: preview.familiesWithNewDefaults.length,
})

const NO_BOOKS = 'Cost books cannot be read here: takeoff templates need the app’s Estimator.'

/** The tools over `deps`; `link` is the estimate link's, lent by the router. */
export function createTakeoffTemplateTools(
  deps: SetToolDeps,
  link: TakeoffTemplateRun['link'] = estimateLinkSource,
  whatIf?: TemplateWhatIf,
): AnyAgentTool[] {
  const run: TakeoffTemplateRun = { editor: deps.editor, link }
  const list = setTool({
    name: 'list_takeoff_templates',
    title: 'List takeoff templates',
    description:
      'The cost books’ takeoff templates a project could apply, one per trade, each with what would land in the project’s Takeoff (`lands`: tabs, families, category sets, values and properties, `as` when a taken name lands with its trade) what cannot land, with why (`waits`: a choice whose name the project’s own choice holds), and the project’s families from before that new defaults reach, whose quantities can change (`familiesWithNewDefaults`, with `familiesWithNewDefaultsCount`). `applied`: the project picked it already; `refusal`: it cannot be applied. Changes nothing, with documents open or closed.',
    effect: 'read',
    input: z.strictObject({ setId: setIdField }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const source = await link()
      if (!source?.takeoffBookTemplate) return agentRefusal(NO_BOOKS)
      const books = (await deps.library.listLibrary()).filter(
        (entry) => entry.kind === 'cost-book' && !entry.trashed,
      )
      const choices = await takeoffTemplateChoices(
        books.map((entry) => entry.id),
        source,
      )
      const project = await deps.editor.read(id)
      const picked = new Set((project.takeoffTemplates ?? []).map((pick) => pick.bookId))
      const templates = []
      for (const choice of choices)
        templates.push({
          ...answerOf(await previewTakeoffTemplate(run, id, choice.bookId)),
          applied: picked.has(choice.bookId),
        })
      return agentOk({ setId: id, templates })
    },
  })
  const apply = setTool({
    name: 'apply_takeoff_template',
    title: 'Apply a takeoff template',
    description:
      'Applies a cost book’s takeoff template to a project (list_takeoff_templates): its tabs, families and category sets land in the project’s Takeoff, linked to the book by id, one per trade. Trades never merge; applying again adds only what is missing. Every default the book gives lands (WE38), so the project’s existing families that new defaults reach can change their quantities: `familiesWithNewDefaults` names them and `familiesWithNewDefaultsCount` counts them, in a dry run before applying. `waits`: what cannot land. One step of the project’s history (undo { scope: "project" }). dryRun: true gives what would land.',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      bookId: z.string().min(1).describe('The cost book, from list_takeoff_templates.'),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      if (!(await link())?.takeoffBookTemplate) return agentRefusal(NO_BOOKS)
      const preview = await previewTakeoffTemplate(run, id, input.bookId)
      if (preview.refusal) return agentRefusal(preview.refusal)
      if (input.dryRun) return agentOk({ setId: id, dryRun: true, ...answerOf(preview) })
      const refusal = await applyTakeoffTemplate(run, id, input.bookId)
      if (refusal) return agentRefusal(refusal)
      return agentOk({ setId: id, ...answerOf(preview) })
    },
  })
  const familyRun: FamilyToBookRun = {
    editor: deps.editor,
    link: async () => (await link()) as Awaited<ReturnType<FamilyToBookRun['link']>>,
  }
  const addToBook = setTool({
    name: 'add_family_to_book',
    title: 'Add a family to the book',
    description:
      'WB23: writes a project-only family (a family of the project’s takeoff with no link to a book) into the takeoff template of a book the project uses, in the tab or family it sits under, or `parentId` (`places` lists them). Its conditions stay in the project, and `leftOut` lists what names this project’s own sets. A book listing editors gets a change request instead and stays as it was until an editor accepts it (`status: "requested"`, ED8); the family then stays project-only. Added, the family takes its link in one step of the project’s history (undo { scope: "project" }); that undo drops the link and the book keeps its copy, removed on the Takeoff template tab. No number moves. dryRun: true gives what would go.',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      family: z.string().min(1).describe('The family: folder id, name or path (“Walls › Tilt”).'),
      bookId: z.string().min(1).optional().describe('Needed when the project uses several books.'),
      parentId: z
        .string()
        .min(1)
        .optional()
        .describe('The template group or family it goes in; default: where it sits.'),
      note: z.string().max(2000).optional().describe('For the book’s editors.'),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      if (!(await link())?.takeoffBookTemplate) return agentRefusal(NO_BOOKS)
      const project = await deps.editor.read(id)
      const folders = projectTakeoffOf(project).conditions?.folders ?? []
      const folder = folderNamedBy(folders, input.family)
      if (!folder)
        return agentRefusal(
          `The project’s takeoff has no one family “${input.family}”. A PDF’s own family goes in with bring into project first.`,
        )
      const request = {
        folderId: folder.id,
        bookId: input.bookId,
        parentId: input.parentId,
        note: input.note,
      }
      const preview = await previewFamilyToBook(familyRun, id, request)
      if (preview.refusal) return agentRefusal(preview.refusal)
      if (input.dryRun) return agentOk({ setId: id, dryRun: true, ...preview })
      const outcome = await addFamilyToBook(familyRun, id, request)
      if ('refusal' in outcome) return agentRefusal(outcome.refusal)
      return agentOk({ setId: id, ...outcome })
    },
  })
  const changesRun: TemplateChangesRun = {
    editor: deps.editor,
    link: link as unknown as TemplateChangesRun['link'],
    ...(whatIf ? { whatIf } : {}),
  }
  const listChanges = setTool({
    name: 'list_template_changes',
    title: 'List template changes',
    description:
      'WB24: what differs between the cost books’ takeoff templates a project picked and its own copy: a family’s setup, and a category’s default or value properties the book holds. Each change has its `key`, what changes, and its $ effect per bid (`effects`: `delta` on the bid total, null when not known; `held`: changes that wait for a person even on a Live bid, outside `delta`). `total` is every change together. `bids` gives each bid’s Live or Frozen state; `readsPdf`: it takes a change when that PDF is next opened. Tabs, columns and layout are read live and are never listed. Changes nothing.',
    effect: 'read',
    input: z.strictObject({ setId: setIdField }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      if (!(await link())?.takeoffBookTemplate) return agentRefusal(NO_BOOKS)
      return agentOk({ setId: id, ...(await listTemplateChanges(changesRun, id)) })
    },
  })
  const acceptChanges = setTool({
    name: 'accept_template_changes',
    title: 'Accept template changes',
    description:
      'WB24: takes changes from list_template_changes into the project’s own copy, `keys` or every change listed, advancing the project’s accepted revision. Live bids take them on arrival; Frozen bids queue them in Review. One step of the project’s history (undo { scope: "project" } restores the project, and Live bids follow it back). A key the book has moved past is refused: list again. dryRun: true gives what would be taken and its $ effect, changing nothing.',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      keys: z.array(z.string().min(1)).optional().describe('Absent: every change listed.'),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      if (!(await link())?.takeoffBookTemplate) return agentRefusal(NO_BOOKS)
      if (input.dryRun) {
        const listed = await listTemplateChanges(changesRun, id)
        const unknown = input.keys?.find(
          (key) => !listed.changes.some((change) => change.key === key),
        )
        if (unknown) return agentRefusal('The book changed since this was listed: list again.')
        return agentOk({
          setId: id,
          dryRun: true,
          ...listed,
          changes: listed.changes.filter((change) => input.keys?.includes(change.key) ?? true),
        })
      }
      const outcome = await acceptTemplateChanges(changesRun, id, input.keys)
      if ('refusal' in outcome) return agentRefusal(outcome.refusal)
      return agentOk({ setId: id, ...outcome })
    },
  })
  return [list, apply, addToBook, listChanges, acceptChanges] as AnyAgentTool[]
}
