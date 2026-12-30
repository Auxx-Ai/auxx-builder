/**
 * The IPC channels of DT-3 (documents as files), shared by the main process (`documents.ts`) and
 * the preload. `invoke` channels answer; `event` channels go from main to the renderer; `send`
 * channels go from the renderer without an answer.
 */
export const DOCUMENT_CHANNELS = Object.freeze({
  loadWorkingCopies: 'auxx:documents:load-working-copies',
  writeWorkingIndex: 'auxx:documents:write-working-index',
  writeWorkingDesign: 'auxx:documents:write-working-design',
  removeWorkingCopy: 'auxx:documents:remove-working-copy',
  /** invoke → boolean: a design save as a journal entry (PRS8); false: write it whole. */
  appendWorkingChanges: 'auxx:documents:append-working-changes',
  /** invoke → string | null: a design's working copy with its journal replayed (PRS8). */
  readWorkingDesign: 'auxx:documents:read-working-design',
  readPdfBody: 'auxx:documents:read-pdf-body',
  writePdfBody: 'auxx:documents:write-pdf-body',
  removePdfBody: 'auxx:documents:remove-pdf-body',
  pdfBodyIds: 'auxx:documents:pdf-body-ids',
  links: 'auxx:documents:links',
  linkFile: 'auxx:documents:link-file',
  writeFile: 'auxx:documents:write-file',
  /** Move to project: a document's file moved beside another's. */
  moveBeside: 'auxx:documents:move-beside',
  recover: 'auxx:documents:recover',
  /** send */
  flushDone: 'auxx:documents:flush-done',
  /** send: the renderer answers flush requests (or stops, with `false`). */
  listenFlush: 'auxx:documents:listen-flush',
  /** send: the renderer listens for open requests (or stops, with `false`). */
  listenOpenFiles: 'auxx:documents:listen-open-files',
  /** event */
  flushRequest: 'auxx:documents:flush-request',
  /** event */
  openFiles: 'auxx:documents:open-files',
  /** event (`DesktopWorkingChange`): another window's working-copy write */
  workingChanged: 'auxx:documents:working-changed',
  /** invoke → number: the index generation */
  workingGeneration: 'auxx:documents:working-generation',

  showOpenDialog: 'auxx:files:show-open-dialog',
  showSaveDialog: 'auxx:files:show-save-dialog',
  showFolderDialog: 'auxx:files:show-folder-dialog',
  newDocumentFolder: 'auxx:files:new-document-folder',
  freeFileName: 'auxx:files:free-file-name',
  readFile: 'auxx:files:read',
  writeUserFile: 'auxx:files:write',
  /** RD14: a user's file written in pieces (`chunked-write.ts`). */
  beginUserWrite: 'auxx:files:begin-write',
  writeUserChunk: 'auxx:files:write-chunk',
  endUserWrite: 'auxx:files:end-write',
  abortUserWrite: 'auxx:files:abort-write',
  writeFolderFile: 'auxx:files:write-in-folder',
  /** An export written beside a document's own file (decision 3). */
  writeBesideDocument: 'auxx:files:write-beside-document',
  addRecentFile: 'auxx:files:add-recent',
  removeRecentFile: 'auxx:files:remove-recent',
  recentFiles: 'auxx:files:recent',
  revealInFolder: 'auxx:files:reveal',
  showMessage: 'auxx:files:show-message',
  /** An agent's import of a file into the library: the user confirms it by name. */
  importAgentFile: 'auxx:files:import-agent-file',
  /** The folders agents may read images in, granted through main's own folder dialog. */
  agentFolders: 'auxx:files:agent-folders',
  addAgentFolder: 'auxx:files:add-agent-folder',
  removeAgentFolder: 'auxx:files:remove-agent-folder',
  readAgentImage: 'auxx:files:read-agent-image',
  listAgentImages: 'auxx:files:list-agent-images',
  settings: 'auxx:files:settings',
  setSettings: 'auxx:files:set-settings',

  /** A project's sheet files and sheet records (`project-sheets.ts`). */
  sheetWriteFile: 'auxx:sheets:write-file',
  sheetReadFile: 'auxx:sheets:read-file',
  sheetMissingFiles: 'auxx:sheets:missing-files',
  sheetReleaseFiles: 'auxx:sheets:release-files',
  sheetFileSizes: 'auxx:sheets:file-sizes',
  sheetDeleteFiles: 'auxx:sheets:delete-files',
  sheetReadRecords: 'auxx:sheets:read-records',
  sheetIds: 'auxx:sheets:sheet-ids',
  sheetSaveRecords: 'auxx:sheets:save-records',
  sheetSummaries: 'auxx:sheets:summaries',
  sheetReadSummaries: 'auxx:sheets:read-summaries',
  sheetProjectIds: 'auxx:sheets:project-ids',
  sheetDeleteProject: 'auxx:sheets:delete-project',
  sheetUnwritten: 'auxx:sheets:unwritten',
  sheetMarkWritten: 'auxx:sheets:mark-written',
  sheetRecover: 'auxx:sheets:recover',
  /** The sheet sync state, `sync.json` in the project's folder. */
  sheetReadSync: 'auxx:sheets:read-sync',
  sheetApplySync: 'auxx:sheets:apply-sync',
  sheetReadHeads: 'auxx:sheets:read-heads',
  sheetWriteHeads: 'auxx:sheets:write-heads',
  /** The intake journal in the project's folder. */
  sheetIntakeJournals: 'auxx:sheets:intake-journals',
  sheetPutIntakeJournal: 'auxx:sheets:put-intake-journal',
  sheetDeleteIntakeJournal: 'auxx:sheets:delete-intake-journal',
  /** The project's full archive (`.auxx` format 11, `project-archive.ts`). */
  sheetExportArchive: 'auxx:sheets:export-archive',
  sheetReadArchiveProject: 'auxx:sheets:read-archive-project',
  sheetImportArchive: 'auxx:sheets:import-archive',
  /** An `.auxx` file's size, format and kind (Open routes large archives to the import). */
  auxxHead: 'auxx:files:auxx-head',
} as const)
