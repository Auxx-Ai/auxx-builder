/**
 * The documents to add to a set (PDF-5 plan): the open PDFs, the library's documents by folder and,
 * with `upload`, files from the computer, checked in one `LibraryDocumentPicker`. Moved out of the
 * PDF app's Add PDFs dialog (`set-dialogs.tsx`) so the Sets dialog's library pages, in every app,
 * use the same picker.
 */
import { useState } from 'react'
import type { LibraryFolder } from '../persistence/library-entry'
import { LibraryDocumentPicker, type LibraryPickerItem } from './library-document-picker'

/** The documents a set picker lists: open ones on top, then the library. */
export interface SetDocumentChoices {
  /** The PDFs open in tabs (not yet in the set). */
  open: readonly LibraryPickerItem[]
  /** The library's other documents (not open, not in the set); null while the library is read. */
  library: readonly LibraryPickerItem[] | null
  folders: readonly LibraryFolder[]
  /** Files from the computer, imported into the library; absent: no upload. */
  upload?: {
    pick: () => Promise<File[]>
    importFiles: (files: File[]) => Promise<LibraryPickerItem[]>
  }
}

/** The documents checked to start with: `checked` when given, else the open ones. */
export function useSetDocumentChoice(choices: SetDocumentChoices, checked?: readonly string[]) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () => new Set(checked ?? choices.open.map((document) => document.id)),
  )
  return { chosen, setChosen }
}

/** The picker over `choices`; `noun` names a document in its labels ("PDF", "design"). */
export function SetDocumentChoiceList({
  choices,
  chosen,
  setChosen,
  disabled,
  noun,
}: {
  choices: SetDocumentChoices
  chosen: ReadonlySet<string>
  setChosen: (next: Set<string>) => void
  disabled: boolean
  noun?: string
}) {
  return (
    <LibraryDocumentPicker
      noun={noun}
      open={choices.open}
      entries={choices.library}
      folders={choices.folders}
      checked={chosen}
      onCheckedChange={setChosen}
      disabled={disabled}
      upload={choices.upload}
    />
  )
}
