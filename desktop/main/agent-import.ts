/**
 * An AI agent's import (improvement plan IM-7; decision 6: asked per file), in the main process:
 * the path must be absolute; it is resolved to the real file first (links followed), the user is
 * asked by that file's name (Cancel is the default answer), and only then is that resolved file
 * read, once, for the renderer to copy into the library. A file larger than
 * `AGENT_LIMITS.maxImportBytes` is refused before the question. No Electron here, so Node's test
 * runner drives it (`agent-import.test.ts`); `documents.ts` hands it the message box.
 */
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute } from 'node:path'
import { AGENT_LIMITS } from '../../src/config/agent-policy.ts'
import { isDocumentPath } from './open-requests.ts'

/** The question as the message box shows it (`Electron.MessageBoxOptions`). */
export interface AgentImportQuestion {
  type: 'question'
  message: string
  detail: string
  buttons: string[]
  defaultId: number
  cancelId: number
}

/** The question for the real file `file`: Import or Cancel, Cancel the default and the Escape answer. */
export function agentImportQuestion(file: string): AgentImportQuestion {
  return {
    type: 'question',
    message: `An AI agent wants to import “${basename(file)}” into the library.`,
    detail: `${file}\n\nThe file is copied into the library; the file itself is not changed.`,
    buttons: ['Import', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  }
}

/**
 * The test switch `AUXX_DESKTOP_AGENT_IMPORT` (`import` or `cancel`: answered without a dialog),
 * read in unpackaged builds only (`pnpm start:desktop`, the desktop end-to-end test), as the other
 * switches that skip a question of the user (`AUXX_DESKTOP_SIGN_IN_URL_FILE`).
 */
export function agentImportAnswer(
  isPackaged: boolean,
  env: Record<string, string | undefined>,
): 'import' | 'cancel' | undefined {
  if (isPackaged) return undefined
  const value = env.AUXX_DESKTOP_AGENT_IMPORT
  return value === 'import' || value === 'cancel' ? value : undefined
}

const megabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`

/**
 * The file `path` an agent asks to import, read after the user allowed it: its real name and
 * bytes, or null when the user refused. Rejects with the reason to show for a relative path, a
 * missing file, another kind of file or one too large.
 */
export async function readAgentImport(
  path: string,
  options: {
    ask(question: AgentImportQuestion): Promise<boolean>
    /** The test switch's answer (`agentImportAnswer`). */
    answer?: 'import' | 'cancel'
    maxBytes?: number
  },
): Promise<{ fileName: string; bytes: Uint8Array } | null> {
  const maxBytes = options.maxBytes ?? AGENT_LIMITS.maxImportBytes
  const given = String(path)
  if (!isAbsolute(given)) throw new Error(`“${given}” is not an absolute path.`)
  // The real file, before the question: the name asked about is the file read.
  const file = await realpath(given).catch(() => null)
  const found = file ? await stat(file).catch(() => null) : null
  if (!file || !found?.isFile()) throw new Error(`There is no file “${given}”.`)
  if (!isDocumentPath(file)) throw new Error('Only .auxx and .pdf files can be imported.')
  const tooLarge = (size: number) =>
    new Error(
      `“${basename(file)}” is ${megabytes(size)}; files larger than ${megabytes(maxBytes)} are not imported.`,
    )
  if (found.size > maxBytes) throw tooLarge(found.size)
  const allowed = options.answer
    ? options.answer === 'import'
    : await options.ask(agentImportQuestion(file))
  if (!allowed) return null
  const bytes = new Uint8Array(await readFile(file))
  // It may have grown since the question.
  if (bytes.byteLength > maxBytes) throw tooLarge(bytes.byteLength)
  return { fileName: basename(file), bytes }
}
