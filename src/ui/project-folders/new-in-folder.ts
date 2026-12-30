/**
 * New in folder: what a project's bound folders offer, and Add to project… for it. Pure apart from
 * `addFolderFiles`, which takes its effects as arguments (the platform's project folders, the
 * project's editor, intake), so it is tested on the fake bridge.
 *
 * - **Listed:** `arrived` and `changed` files, and `copying` ones the main process shows after 10
 *   minutes as Still copying (PF5), grouped by bound folder and subfolder (`newInFolderGroups`).
 * - **Add to project…** (`addFolderFiles`): the files go to intake as `IntakePdf`s whose bytes are
 *   read through the bound folder (`read`, which downloads an online-only file, PF5) and whose
 *   `origin` makes the register write their source records (PF7). Files of one subfolder are
 *   proposed as one issue named after it (`proposedIssueName`). A `changed` file whose bytes have
 *   the SHA-256 of its record (touched, not changed, PF8) only has its record's size and time
 *   updated, without intake.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import {
  isSourceOf,
  restampSourceFile,
  type SourceFolderKey,
} from '../../persistence/project-sources'
import { reviseProjectDocument } from '../../persistence/project-document'
import type { ProjectFolderHost } from '../../platform/project-folder-host'
import type {
  FolderFile,
  FolderFileState,
  ProjectFolderStatus,
} from '../../platform/project-folders'
import type { IntakePdf } from '../project-intake/intake-ui'

/** The states New in folder lists. */
export const NEW_IN_FOLDER_STATES: readonly FolderFileState[] = ['arrived', 'changed', 'copying']

/** The number a project's badge shows: arrived, changed and still copying files of its folders. */
export const newInFolderCount = (statuses: readonly ProjectFolderStatus[]): number =>
  statuses.reduce(
    (sum, status) => sum + status.counts.arrived + status.counts.changed + status.counts.copying,
    0,
  )

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/**
 * The overview row's words: "3 new files in Received", "2 new files, 1 changed in 2 folders",
 * "1 file still copying in Received"; `detail` the files still copying beside new ones.
 */
export function newInFolderText(
  files: readonly FolderFile[],
  statuses: readonly ProjectFolderStatus[],
): { main: string; detail?: string } {
  const arrived = files.filter((file) => file.state === 'arrived').length
  const changed = files.filter((file) => file.state === 'changed').length
  const copying = files.filter((file) => file.state === 'copying').length
  const folderIds = [...new Set(files.map((file) => file.folderId))]
  const name =
    folderIds.length === 1
      ? statuses.find((status) => status.binding.folderId === folderIds[0])?.binding.name
      : undefined
  const where = name ? ` in ${name}` : ` in ${plural(folderIds.length, 'folder', 'folders')}`
  const parts = [
    ...(arrived ? [plural(arrived, 'new file', 'new files')] : []),
    ...(changed ? [`${changed} changed`] : []),
  ]
  if (!parts.length) return { main: `${plural(copying, 'file', 'files')} still copying${where}` }
  return {
    main: `${parts.join(', ')}${where}`,
    ...(copying ? { detail: `${copying} still copying` } : {}),
  }
}

/** Whether `file` can be added (settled: not still copying). */
export const isAddable = (file: FolderFile): boolean =>
  file.state === 'arrived' || file.state === 'changed'

/** A file's subfolder inside its bound folder (`Addendum 2`), or '' at the top. */
export const subfolderOf = (relativePath: string): string => {
  const at = relativePath.lastIndexOf('/')
  return at < 0 ? '' : relativePath.slice(0, at)
}

/** A file's name without its folders. */
export const fileNameOf = (relativePath: string): string =>
  relativePath.slice(relativePath.lastIndexOf('/') + 1)

/** One group of New in folder: a bound folder's subfolder and its files, by path. */
export interface NewInFolderGroup {
  key: string
  folderId: string
  folderName: string
  /** '' for the folder itself. */
  subfolder: string
  /** "Received", "Received › Addendum 2". */
  label: string
  files: FolderFile[]
}

/**
 * `files` grouped by bound folder (in `statuses`' order) and subfolder (by name), each group's
 * files by path. Files of a folder `statuses` does not list are left out.
 */
export function newInFolderGroups(
  files: readonly FolderFile[],
  statuses: readonly ProjectFolderStatus[],
): NewInFolderGroup[] {
  const groups: NewInFolderGroup[] = []
  const compare = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })
  for (const status of statuses) {
    const { folderId, name } = status.binding
    const bySubfolder = new Map<string, FolderFile[]>()
    for (const file of files) {
      if (file.folderId !== folderId) continue
      const subfolder = subfolderOf(file.relativePath)
      bySubfolder.set(subfolder, [...(bySubfolder.get(subfolder) ?? []), file])
    }
    for (const subfolder of [...bySubfolder.keys()].sort(compare))
      groups.push({
        key: `${folderId}\n${subfolder}`,
        folderId,
        folderName: name,
        subfolder,
        label: subfolder ? `${name} › ${subfolder.replaceAll('/', ' › ')}` : name,
        files: bySubfolder.get(subfolder)!.sort((a, b) => compare(a.relativePath, b.relativePath)),
      })
  }
  return groups
}

/**
 * PF6: the issue proposed for `files` taken in together: their subfolder's own name when they all
 * share one (the last part: `Addendum 2` of `Received/Addendum 2`); else none (the dialog's own).
 */
export function proposedIssueName(
  files: readonly Pick<FolderFile, 'relativePath'>[],
): string | undefined {
  const subfolders = new Set(files.map((file) => subfolderOf(file.relativePath)))
  if (subfolders.size !== 1) return undefined
  const [only] = subfolders
  return only ? only.slice(only.lastIndexOf('/') + 1) : undefined
}

/** The folder key of a binding (its id and its hint), for its source records. */
export const folderKeyOf = (status: ProjectFolderStatus): SourceFolderKey => ({
  folderId: status.binding.folderId,
  ...(status.binding.hintId ? { hintId: status.binding.hintId } : {}),
})

/** `files` as intake's received PDFs, read through their bound folder, each with its origin. */
export function folderIntakePdfs(
  host: Pick<ProjectFolderHost, 'read'>,
  files: readonly FolderFile[],
  statuses: readonly ProjectFolderStatus[],
): IntakePdf[] {
  return files.map((file) => {
    const status = statuses.find((each) => each.binding.folderId === file.folderId)
    const hintId = status?.binding.hintId
    const bytes = () => host.read(file.folderId, file.relativePath)
    return {
      name: fileNameOf(file.relativePath),
      bytes,
      size: file.size,
      file: async () => new Blob([(await bytes()) as BlobPart], { type: 'application/pdf' }),
      origin: {
        folderId: file.folderId,
        ...(hintId ? { folderHintId: hintId } : {}),
        relativePath: file.relativePath,
        size: file.size,
        mtimeMs: file.mtimeMs,
      },
      ...(file.onlineOnly ? { onlineOnly: true } : {}),
    }
  })
}

/** Lowercase hex SHA-256 of `bytes`. */
export async function sha256OfBytes(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** What `addFolderFiles` needs from the app. */
export interface AddFolderFilesDeps {
  host: Pick<ProjectFolderHost, 'read'>
  /** The project as stored. */
  read(projectId: string): Promise<ProjectDocument>
  /** One step of the project's history (the shared project editor). */
  edit(
    projectId: string,
    label: string,
    change: (project: ProjectDocument) => ProjectDocument,
  ): Promise<{ ok: true } | { ok: false; reason: string }>
  /** Intake (`runProjectIntake`): the dialog, then the runs; null when cancelled or failed. */
  intake(pdfs: IntakePdf[], options: { issueName?: string }): Promise<string[] | null>
}

/** What `addFolderFiles` did. */
export interface AddFolderFilesOutcome {
  /** Changed files whose bytes were the same (PF8): their records updated, nothing taken in. */
  restamped: string[]
  /** Files handed to intake. */
  offered: number
  /** Intake's answer (the volumes added), null when cancelled or failed, undefined when not run. */
  volumes?: string[] | null
}

/**
 * Add to project… for `files` of project `projectId` (see the file comment). Files still copying
 * are left out.
 */
export async function addFolderFiles(
  deps: AddFolderFilesDeps,
  projectId: string,
  files: readonly FolderFile[],
  statuses: readonly ProjectFolderStatus[],
): Promise<AddFolderFilesOutcome> {
  const addable = files.filter(isAddable)
  const rest: FolderFile[] = []
  const touched: { file: FolderFile; key: SourceFolderKey; sha256: string }[] = []
  // PF8: a changed file is read; the same SHA-256 as its record's is a touch, not a change.
  const changed = addable.filter((file) => file.state === 'changed')
  const project = changed.length ? await deps.read(projectId) : null
  for (const file of addable) {
    const status = statuses.find((each) => each.binding.folderId === file.folderId)
    const record =
      file.state === 'changed' && status && project
        ? project.sourceFiles?.find(
            (each) =>
              isSourceOf(each, folderKeyOf(status)) && each.relativePath === file.relativePath,
          )
        : undefined
    if (record && status) {
      const sha256 = await sha256OfBytes(await deps.host.read(file.folderId, file.relativePath))
      if (sha256 === record.sha256) {
        touched.push({ file, key: folderKeyOf(status), sha256 })
        continue
      }
    }
    rest.push(file)
  }
  const restamped: string[] = []
  if (touched.length) {
    const done = await deps.edit(projectId, 'Update source files', (current) => {
      let any = false
      const next = reviseProjectDocument(current, (draft) => {
        for (const { file, key, sha256 } of touched)
          if (
            restampSourceFile(draft, key, {
              relativePath: file.relativePath,
              size: file.size,
              mtimeMs: file.mtimeMs,
              sha256,
            })
          )
            any = true
      })
      return any ? next : current
    })
    if (done.ok) restamped.push(...touched.map(({ file }) => file.relativePath))
    else rest.push(...touched.map(({ file }) => file))
  }
  if (!rest.length) return { restamped, offered: 0 }
  const issueName = proposedIssueName(rest)
  const volumes = await deps.intake(folderIntakePdfs(deps.host, rest, statuses), {
    ...(issueName ? { issueName } : {}),
  })
  return { restamped, offered: rest.length, volumes }
}
