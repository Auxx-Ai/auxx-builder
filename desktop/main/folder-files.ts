/**
 * Writing into a folder the user chose (PDF-5 plan: Export set). The renderer may write only into a
 * folder the folder dialog returned in this run, and only plain file names there: a name with a
 * folder in it (`/`, `\`, `..`), a drive or a control character is refused, so a write can never
 * leave the chosen folder.
 */
import { join } from 'node:path'

/** Characters no file name may hold on macOS or Windows, and control characters. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
const UNSAFE = /[\\/:*?"<>|\u0000-\u001f]/

/** Whether `name` is a plain file name: no folder, not `.` or `..`, nothing Windows refuses. */
export function isPlainFileName(name: string): boolean {
  if (!name || name.length > 255 || UNSAFE.test(name)) return false
  if (name === '.' || name === '..' || /[. ]$/.test(name)) return false
  return true
}

/** The path `name` is written to in `folder`; throws for a name that is not a plain file name. */
export function folderFilePath(folder: string, name: string): string {
  if (!isPlainFileName(name)) throw new Error(`“${name}” is not a file name that can be written.`)
  return join(folder, name)
}
