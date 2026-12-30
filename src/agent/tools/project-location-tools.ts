/**
 * `move_project`: a project and its home documents moved to a workspace as the Move project dialog
 * moves them, through the source the app lends (`registerAgentProjectLocation`). One tool for a
 * project on this device (Move to workspace…), the documents of a mixed workspace project still on
 * this device (Fix…: the project's own workspace as the target) and a move between workspaces. It
 * changes where documents are saved, so it is a wide edit: the in-app agent asks first
 * (`run-policy.ts`) and `dryRun` says what would move. Imports only `src/agent/core` and zod.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, defineAgentTool, dryRunField } from '../core/define'
import { agentProjectLocation, NO_PROJECT_LOCATION } from '../core/project-location'
import type { AgentHostBase } from '../core/types'

/** `move_project`. */
export const MOVE_PROJECT_TOOL = defineAgentTool({
  name: 'move_project',
  title: 'Move project',
  description:
    'Moves a project and the documents it is the home of to a workspace, as Move project in the app does. A project on this device moves to workspaceId (its documents first, then the project; a stopped move leaves the project on this device with some documents moved, and calling again finishes it). Its sheets go up in the background once the project is linked: the answer’s sheets and get_project’s location.sheets say how far, and sheets not up yet are not lost if the call ends. A workspace project moves to another workspace in one step (admins and owners of both; its team is cleared, since the people are the other workspace’s). Naming the project’s own workspace moves its documents still only on this device there and tries sheets that could not go up again (Fix). Documents the project only references that are only on this device always move too: each becomes this project’s home unless another project on this device is its home, when it stays a reference. A reference in another workspace cannot move and is listed under staying. Refused during an intake of the project, when the target has no room, is read-only or the person may not create projects there. get_project gives the location; dryRun: true lists what would move.',
  documentKind: 'any',
  requiresDocument: false,
  effect: 'edit',
  // It moves library documents and leaves the open document's content alone.
  editsOpenDocument: false,
  input: z.strictObject({
    projectId: z.string().min(1).describe('The project (list_projects, get_project).'),
    workspaceId: z
      .string()
      .min(1)
      .describe('The target workspace’s id (list_organizations, get_project’s location).'),
    dryRun: dryRunField,
  }),
  async run(host: AgentHostBase | null, input) {
    const source = agentProjectLocation(host)
    if (!source) return agentRefusal(NO_PROJECT_LOCATION)
    try {
      return agentOk(
        await source.move({
          projectId: input.projectId,
          workspaceId: input.workspaceId,
          dryRun: input.dryRun ?? false,
        }),
      )
    } catch (error) {
      return agentRefusal(error instanceof Error ? error.message : String(error))
    }
  },
})
