/**
 * Adjustable limits of agent control: how much one agent call may change, list or render. Policy,
 * not product rules.
 */
export const AGENT_LIMITS = Object.freeze({
  /** The records one edit call may change (created, changed or deleted) before it is refused. */
  maxRecordsPerEdit: 500,
  /** The records one bulk edit (`copy_to_levels`, `tag_all`) may change (decision 2). */
  maxRecordsPerBulkEdit: 2000,
  /** The operations one `apply_batch` call runs at most (all of them one edit, A9). */
  maxBatchOperations: 200,
  /** The records one list call returns at most; the result says when it left some out. */
  maxListedRecords: 1000,
  /**
   * The context limit of one tool answer, in tokens estimated as 4 characters each (agent token
   * budget, TB1; pictures not counted): a longer text answer is kept aside under a `resultId`, and
   * the model gets its outline and `read_result` to page it (`server/agent/stored-answers.ts`).
   */
  maxAnswerTokens: 8000,
  /** The answers kept aside per conversation or MCP session; past it, or the characters below, the oldest go. */
  maxStoredAnswers: 50,
  /** The characters (about bytes) of the answers kept aside per conversation or MCP session (20 MB). */
  maxStoredAnswerChars: 20_000_000,
  /** The ids one `get_records` call reads at most. */
  maxReadIds: 200,
  /** The widest picture `render_view` returns, in pixels; a wider canvas is scaled down. */
  maxRenderWidthPx: 2048,
  /** The default width of a `render_view` picture when the call names none, in pixels. */
  defaultRenderWidthPx: 1024,
  /**
   * `render_page` without a width (agent token budget): a whole page fits a square this many pixels
   * wide, an overview to find where to look (about 520 picture tokens for a landscape sheet against
   * about 930 at 1024; one whole-page picture in the $20 run was 766 KB). Detail is a region or an
   * explicit width up to `maxRenderWidthPx`.
   */
  pageOverviewPx: 768,
  /** `render_page` of a region without a width: the region fits a square this many pixels wide. */
  regionRenderPx: 1024,
  /** The JPEG quality of `render_view { format: 'jpeg' }` when the call names none. */
  defaultJpegQuality: 0.8,
  /**
   * The fewest pixels a paper millimetre takes in a fitted `render_view` picture without
   * `annotationScale`: standard annotation text (2.4 mm) is then about 12 px high.
   */
  minRenderPxPerPaperMm: 5,
  /**
   * In-app agent runs: a tool answer older than this many steps is sent again as a one-line stub.
   * The cut moves every this many steps, so the cache holds between.
   */
  answerStubAfterSteps: 6,
  /** In-app agent runs: the older pictures a run keeps besides its latest step's. */
  picturesKept: 2,
  /** How long `render_view` waits for a view it opened to be on screen, in milliseconds. */
  viewOpenTimeoutMs: 5000,
  /** The largest file `import_document` copies into the library, in bytes (500 MB). */
  maxImportBytes: 500 * 1024 * 1024,
  /**
   * The largest image file `place_image` and `import_images` read from a path or fetch from a URL,
   * in bytes (50 MB).
   */
  maxImageFileBytes: 50 * 1024 * 1024,
  /** How long a URL fetch of an image may take, in milliseconds. */
  imageFetchTimeoutMs: 20_000,
  /** How many redirects a URL fetch of an image follows. */
  imageFetchRedirects: 3,
  /** The most images one `import_images` call places. */
  maxImportImages: 200,
  /**
   * The most image bytes the server fetches by URL for one call when they travel as data inside the
   * relayed call: only to a tab whose tool takes no `blob`, or for a person who may not store files
   * in the workspace; otherwise they go as workspace blobs, with no per-call total
   * (`server/agent/image-urls.ts`). Conservative, not measured against the relay's message limit.
   */
  maxRelayedImageBytes: 8 * 1024 * 1024,
  /**
   * The most image bytes the server fetches by URL for one call that runs headless (no window has
   * the document open): the runner reads them all into one Worker isolate (128 MB) or container.
   */
  maxHeadlessImageBytes: 64 * 1024 * 1024,
})

/** The version of the in-page API `window.auxx` (A5); raised when a call's contract changes. */
export const AGENT_API_VERSION = 1

/**
 * Takeoff guides as the agent receives them. Policy, not product rules.
 */
export const GUIDE_AGENT_LIMITS = Object.freeze({
  /**
   * The longest body of a measurement rule a tool result carries inline in its `guide` block (in
   * characters, the plan's N); a longer one, and every other kind, gives id, title and summary only
   * (`get_guide_entries` reads the rest).
   */
  inlineBodyMaxChars: 700,
  /** The entries one `get_guide_entries` call reads at most. */
  maxEntryIds: 50,
  /** The entries one `guide` block lists at most; the block says how many it left out. */
  maxBlockEntries: 12,
  /** The events the session's agent activity log keeps (the oldest go first). */
  maxActivityEvents: 500,
})

/**
 * The sentence the agent's instructions carry about takeoff guides ("How the agent receives it" 1):
 * a pointer, never the content. The remote MCP server's `INSTRUCTIONS` (`server/mcp/session.ts`)
 * and the desktop endpoint's say the same.
 */
export const GUIDE_INSTRUCTION =
  'Before taking off a discipline, call get_takeoff_guide; resolve every checklist item with resolve_checklist_item before reporting quantities.'

/**
 * An estimate as a team of sub-agents. Policy, not product rules.
 */
export const AGENT_TEAM_LIMITS = Object.freeze({
  /** Hand-offs of one conversation running at once; more wait for a slot (TB7). */
  parallelHandOffs: 4,
  /**
   * A board task's steps at most per hand-off: the member's own cap. Sub-agents' steps never count
   * against the run's 60 (IA14), which counts the coordinator's own only.
   */
  taskSteps: 30,
  /** A board task's billed tokens at most per hand-off (cache reads at the provider's weight). */
  taskBilledTokens: 450_000,
  /**
   * What one run may spend, in dollars, coordinator and every sub-agent together (the cost of the
   * usage rows, from the prices in `ai-models.ts`). At it the run pauses on a Continue card that
   * states the spend; Continue allows this much again. $10 is the target for a whole estimate
   * (TB5): an estimate on target never pauses, and one running over asks before it spends a second
   * $10. Hand-offs in flight see it after each of their steps, so a run passes it by at most their
   * last steps.
   */
  runSpendUsd: 10,
})
