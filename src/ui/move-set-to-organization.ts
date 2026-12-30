/**
 * Move to organization for any document. Every Move to organization of the library and the open
 * document goes through here. Since projects.md `PJ-5` (P7) a project moves with every document it
 * is the home of without asking (its references stay local); the question below (owner decision 5,
 * **Move members to organization**) is kept for a host that still refuses with
 * `SET_MEMBERS_ON_DEVICE_ERROR`. A detail board whose clips show PDFs that are only on this device
 * asks whether to move them along in the same step: **Move board and PDFs**, **Move board only**
 * (those clips then show "Source PDF not in the cloud" to everyone else) or Cancel.
 */
import {
  boardSourcesOnDevice,
  setMembersOnDevice,
  boardSourcesPhrase,
} from '../persistence/set-membership'
import type { CloudDocuments, LocalDocumentRef } from '../platform/platform'
import type { ConfirmResult } from './hooks/use-confirm'

type Confirm = (options: {
  title?: string
  description?: string
  confirmText?: string
  cancelText?: string
  alternateText?: string
}) => Promise<ConfirmResult>

/**
 * Moves `ref` to organization `orgId`; for a set with members on this device, asks `confirm`
 * whether to move them too; for a board showing PDFs only on this device, whether to move those
 * along or the board alone. Resolves false when the person declined (nothing moved).
 */
export async function moveToOrganizationAsking(
  host: Pick<CloudDocuments, 'moveToOrganization'>,
  ref: LocalDocumentRef,
  orgId: string,
  confirm: Confirm,
  organizationName = 'the workspace',
): Promise<boolean> {
  try {
    await host.moveToOrganization(ref, orgId)
    return true
  } catch (error) {
    const pdfs = boardSourcesOnDevice(error)
    if (pdfs) {
      const one = pdfs.length === 1
      // A project's sheet files are offered as their project ("the sheets of project …").
      const them = !one || pdfs[0]!.kind === 'project'
      const answer = await confirm({
        title: 'Move source PDFs too?',
        description: `This board shows ${boardSourcesPhrase(pdfs)} only on this device. Move ${them ? 'them' : 'it'} to ${organizationName} with the board? If not, ${them ? 'their clips show' : 'its clips show'} “Source PDF not in the cloud” to everyone else until ${them ? 'they are' : 'it is'} moved.`,
        confirmText: one ? 'Move board and PDF' : 'Move board and PDFs',
        alternateText: 'Move board only',
      })
      if (answer === false) return false
      await host.moveToOrganization(ref, orgId, { sources: answer === true ? 'move' : 'skip' })
      return true
    }
    const members = setMembersOnDevice(error)
    if (!members) throw error
    const names = members.map((member) => `“${member.name}”`).join(', ')
    const accepted = await confirm({
      title: 'Move members to workspace',
      description: `A workspace project holds only documents of its workspace. ${members.length === 1 ? `Its member ${names} is` : `Its ${members.length} members ${names} are`} on this device: move ${members.length === 1 ? 'it' : 'them'} to ${organizationName} with the project?`,
      confirmText: 'Move members to workspace',
    })
    if (accepted !== true) return false
    await host.moveToOrganization(ref, orgId, { members: 'move' })
    return true
  }
}
