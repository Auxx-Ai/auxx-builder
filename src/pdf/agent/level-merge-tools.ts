/**
 * Merging levels for the agent: `merge_levels` merges levels of the project's list (saved or
 * proposed: as the Levels tab's Merge into…) into the one that stays, and `unmerge_level` takes a
 * merged level back out (as Unmerge on Project › Levels and grids). Each one project edit (one undo
 * step, `undo { scope: "project" }`), with `dryRun` to preview. `project_levels` lists the levels
 * and the pairs that look like one (`mergeSuggestions`).
 */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import type { AnyAgentTool } from '../../agent/core/types'
import { unmergeProjectLevel } from '../../persistence/level-merge'
import { reviseProjectDocument } from '../../persistence/project-document'
import { levelOfName } from '../../persistence/project-levels'
import { mergeLevelRows, readLevelList } from '../drawing-index/level-list'
import { aspectListFor, drawingTagsStore } from '../settings/drawing-tags'
import { drawingsFor } from './element-tools'
import { changeOut, setIdField, type SetToolDeps, setTool } from './set-tools'

const aspects = () => aspectListFor(drawingTagsStore().getSnapshot())

const dryRunField = z
  .boolean()
  .optional()
  .describe('Preview only: report what would change without saving.')

const mergeLevels = (deps: SetToolDeps) =>
  setTool({
    name: 'merge_levels',
    title: 'Merge levels',
    description:
      "Merges levels of the project that are one floor named two ways (older structural drawings say B8, the later issue and the architectural set P8) into the level that stays (into): the others' names become its aliases, their elevations of disciplines it lacks become its own (a discipline both have keeps its elevation; reported in conflicts), it is confirmed when either was, and the view levels naming a merged level move to it. Levels by id, name or alias as project_levels lists them, saved or proposed. Never merge without the user's say: project_levels lists mergeSuggestions; prefer the level the newest drawings name as into. One project edit (undo with scope project); unmerge_level takes a level back out.",
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      into: z.string().min(1).describe('The level that stays: id, name or alias.'),
      levels: z
        .array(z.string().min(1))
        .min(1)
        .max(20)
        .describe('The levels merged into it: ids, names or aliases.'),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const drawings = await drawingsFor(deps, host, input)
      if ('refusal' in drawings) return agentRefusal(drawings.refusal)
      const set = drawings.set
      if (!set) return agentRefusal('Levels are kept in a project: add the PDF to one first.')
      const done: {
        merge?: { into: string; levelNames: string[]; moved: number; conflicts: string[] }
      } = {}
      const outcome = await deps.editor.edit(
        set.documentId,
        'Merge levels',
        (current) => {
          const list = readLevelList(drawings.indexes, {
            findings: current.findings,
            register: current.sheets,
            members: current.members,
            aspects: aspects(),
            levels: current.levels,
            rejectedLevels: current.rejectedLevels,
            levelShifts: current.levelShifts,
          })
          const into = levelOfName(list.levels, input.into)
          if (!into) return `No level is “${input.into}” (project_levels).`
          const ids: string[] = []
          for (const text of input.levels) {
            const level = levelOfName(list.levels, text)
            if (!level) return `No level is “${text}” (project_levels).`
            if (level.id !== into.id) ids.push(level.id)
          }
          const change = mergeLevelRows(current, list, { into: into.id, levels: ids })
          if ('refusal' in change) return change.refusal
          done.merge = change.merge
          return reviseProjectDocument(current, (draft) => {
            draft.levels = change.levels
            draft.findings = change.findings
            draft.dismissedLevelMerges = change.dismissedLevelMerges ?? []
          })
        },
        { dryRun: input.dryRun },
      )
      if (!outcome.ok) return agentRefusal(outcome.reason)
      return agentOk({
        setId: set.documentId,
        ...(done.merge && {
          into: done.merge.into,
          merged: done.merge.levelNames,
          viewLevelsMoved: done.merge.moved,
          ...(done.merge.conflicts.length && { conflicts: done.merge.conflicts }),
        }),
        ...changeOut(outcome),
      })
    },
  })

const unmergeLevel = (deps: SetToolDeps) =>
  setTool({
    name: 'unmerge_level',
    title: 'Unmerge level',
    description:
      'Takes a level merged into another (merge_levels, or Merge into… by the user) back out as it was: level is the level that stayed, from the merged one (id or one of its names, as project_levels lists under mergedFrom). Its names leave the aliases, the elevations it gave go back with it, and the view levels the merge moved name it again; a merged level that was only proposed comes back as a proposal. One project edit (undo with scope project).',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      level: z.string().min(1).describe('The level that stayed: id, name or alias.'),
      from: z.string().min(1).describe('The merged level: its id or one of its names.'),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const drawings = await drawingsFor(deps, host, input)
      if ('refusal' in drawings) return agentRefusal(drawings.refusal)
      const set = drawings.set
      if (!set) return agentRefusal('Levels are kept in a project: add the PDF to one first.')
      const done: { into?: string; restored?: string; moved?: number } = {}
      const outcome = await deps.editor.edit(
        set.documentId,
        'Unmerge level',
        (current) => {
          const change = unmergeProjectLevel(current, { level: input.level, from: input.from })
          if ('refusal' in change) return change.refusal
          done.into = change.into
          done.restored = change.levelNames[0]
          done.moved = change.moved
          return reviseProjectDocument(current, (draft) => {
            draft.levels = change.levels
            draft.findings = change.findings
          })
        },
        { dryRun: input.dryRun },
      )
      if (!outcome.ok) return agentRefusal(outcome.reason)
      return agentOk({
        setId: set.documentId,
        level: done.into,
        restored: done.restored,
        viewLevelsMoved: done.moved,
        ...changeOut(outcome),
      })
    },
  })

/** The merge tools over `deps` (LM4). */
export function createLevelMergeTools(deps: SetToolDeps): AnyAgentTool[] {
  return [mergeLevels(deps), unmergeLevel(deps)] as AnyAgentTool[]
}
