/**
 * The Agent panel's content, connected to the tab's store (`./store.ts`) and host (`./host.ts`):
 * the header, then the setup screen, the conversation list or one conversation with its composer.
 * Rendered once into the panel's host node (`./agent-panel-host.tsx`), so it never remounts when
 * the panel pops out or docks back: the composer's text, its caret and a streaming conversation
 * survive every move.
 */
import {
  type KeyboardEvent,
  type Ref,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { AgentMentionPicker, applyMention, mentionQuery } from './agent-mention-picker'
import { AgentBoard } from './agent-board-view'
import { toast } from '../../ui/components/sonner'
import type { FloatingGripProps } from '../../ui/floating/use-floating-surface'
import { useConfirm } from '../../ui/hooks/use-confirm'
import {
  AgentComposer,
  AgentConversationList,
  type AgentGuideOpener,
  AgentGuidesStrip,
  AgentHeader,
  type AgentHeaderMenu,
  AgentMessages,
  AgentSetupScreen,
  copyAgentText,
} from './agent-panel-view'
import {
  type AgentMention,
  agentMentions,
  agentPictureAttachments,
  dropAgentPicture,
  hideAmbientChip,
  isAmbientChip,
  mentionChip,
  takeAgentViewPicture,
  useAmbientChips,
} from './context'
import { canOpenAgentGuide, openAgentGuide } from './guide-open'
import { agentGuidesUsed } from './guide-reads'
import { agentHost, useAgentAvailability, useAgentExternal } from './host'
import {
  addAgentChip,
  agentCanShow,
  clearAgentChips,
  closeAgentPanel,
  deleteAgentConversations,
  composerChips,
  dockAgentPanel,
  popOutAgentPanel,
  removeAgentChip,
  requestAgentShow,
  showAgentConversation,
  showAgentList,
  startAgentConversation,
  useAgentPanel,
} from './store'
import {
  agentConversationFileName,
  agentConversationJson,
  agentConversationMarkdown,
  downloadAgentText,
} from './transcript'
import type {
  AgentAttachment,
  AgentAvailability,
  AgentConversation,
  AgentConversationScope,
  AgentConversationState,
} from './types'

/** How many times the content mounted in this tab (the specs check a move does not remount it). */
let mounts = 0

export function AgentPanelContent({
  headerRef,
  grip,
}: {
  headerRef?: Ref<HTMLElement>
  /** The floating window's drag, from its header. */
  grip?: FloatingGripProps
}) {
  const [mount] = useState(() => ++mounts)
  const availability = useAgentAvailability()
  const panel = useAgentPanel()
  const host = agentHost()
  const conversation = useMemo(
    () =>
      host && availability.state === 'ready' && panel.view.kind === 'conversation'
        ? host.transport.open(panel.view.id)
        : null,
    [host, availability.state, panel.view],
  )
  const state = useConversation(conversation)
  const [confirm, ConfirmDialog] = useConfirm()
  const menu: AgentHeaderMenu | undefined =
    availability.state === 'ready' && state
      ? {
          onCopy: () =>
            void copyAgentText(agentConversationMarkdown(state)).then(
              (ok) => ok && toast.success('Conversation copied.'),
            ),
          onDownloadMarkdown: () =>
            downloadAgentText(
              agentConversationMarkdown(state),
              agentConversationFileName(state.title, 'md'),
              'text/markdown',
            ),
          onDownloadJson: () =>
            downloadAgentText(
              agentConversationJson(state),
              agentConversationFileName(state.title, 'json'),
              'application/json',
            ),
          onOpenSettings: () => host?.openSettings(availability.admin ? 'organization' : 'you'),
          onDelete: async () => {
            const accepted = await confirm({
              title: `Delete “${state.title}”?`,
              description:
                'This deletes the conversation and its messages, and cannot be undone. A run still going stops.',
              confirmText: 'Delete',
              destructive: true,
            })
            if (accepted !== true) return
            await deleteAgentConversations([state.id]).catch(() => {
              /* the conversation stays; the list shows what is left */
            })
          },
        }
      : undefined
  const header = (title: string, back: boolean, cost: number | null) => (
    <AgentHeader
      title={title}
      placement={panel.placement}
      cost={cost}
      {...(availability.state === 'ready' && availability.month && { month: availability.month })}
      {...(back && { onBack: () => showAgentList(false) })}
      {...(availability.state === 'ready' && {
        onNew: () =>
          void startAgentConversation().catch(() => {
            /* the view stays; the transport shows its own error */
          }),
        creating: panel.creating,
      })}
      onPopOut={popOutAgentPanel}
      onDock={dockAgentPanel}
      onClose={closeAgentPanel}
      {...(back && menu && { menu })}
      headerRef={headerRef}
      {...(grip && { grip })}
    />
  )
  return (
    <div className="flex h-full min-h-0 flex-col" data-agent-content="" data-agent-mount={mount}>
      {availability.state === 'setup' ? (
        <>
          {header('Agent', false, null)}
          <AgentSetupScreen
            availability={availability}
            onOpenSettings={(page) => host?.openSettings(page)}
          />
        </>
      ) : availability.state === 'ready' && state && conversation ? (
        <>
          {header(state.title, true, state.cost)}
          <ConversationBody availability={availability} conversation={conversation} state={state} />
        </>
      ) : availability.state === 'ready' ? (
        <>
          {header('Agent', false, null)}
          <ListBody admin={availability.admin} />
        </>
      ) : null}
      {ConfirmDialog()}
    </div>
  )
}

const NO_STATE = { subscribe: () => () => {}, get: () => null }

function useConversation(conversation: AgentConversation | null): AgentConversationState | null {
  return useSyncExternalStore(
    conversation?.subscribe ?? NO_STATE.subscribe,
    conversation?.getSnapshot ?? NO_STATE.get,
    conversation?.getSnapshot ?? NO_STATE.get,
  )
}

/** `admin`: AI settings opens the organization's AI agents page, else You › AI agents. */
function ListBody({ admin }: { admin: boolean }) {
  const panel = useAgentPanel()
  const host = agentHost()
  const all = panel.view.kind === 'list' && panel.view.all
  const projectId = panel.workspace.projectId
  const scope = useMemo<AgentConversationScope>(
    () => (all ? { kind: 'all' } : projectId ? { kind: 'project', projectId } : { kind: 'loose' }),
    [all, projectId],
  )
  const list = useMemo(() => host?.transport.conversations(scope) ?? null, [host, scope])
  const rows = useAgentExternal(list)
  return (
    <AgentConversationList
      rows={rows}
      inProject={!!projectId}
      all={all}
      onOpen={showAgentConversation}
      onShowAll={showAgentList}
      onDelete={deleteAgentConversations}
      onOpenSettings={() => host?.openSettings(admin ? 'organization' : 'you')}
    />
  )
}

function ConversationBody({
  availability,
  conversation,
  state,
}: {
  availability: Extract<AgentAvailability, { state: 'ready' }>
  conversation: AgentConversation
  state: AgentConversationState
}) {
  const panel = useAgentPanel()
  const [text, setText] = useState('')
  const [attachments, setAttachments] = useState<AgentAttachment[]>([])
  const textarea = useRef<HTMLTextAreaElement | null>(null)
  const files = useRef<HTMLInputElement | null>(null)
  // The textarea grows with its text up to its maximum height (the composer autosizes).
  useEffect(() => {
    const element = textarea.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight}px`
  }, [text])
  const running = state.status === 'submitted' || state.status === 'streaming'
  const blocked =
    state.status === 'waiting'
      ? 'Answer the card above first'
      : state.status === 'paused'
        ? 'Continue or stop the run first'
        : null
  // IA10: the document's chip, the focused app's page and selection, then what was added.
  const ambient = useAmbientChips()
  const own = composerChips(panel)
  const chips =
    own[0]?.kind === 'document' ? [own[0], ...ambient, ...own.slice(1)] : [...ambient, ...own]
  const [notice, setNotice] = useState<string | null>(null)
  // "@": the query typed before the caret, the picker's highlighted row, an "@" closed by Escape.
  const [caret, setCaret] = useState(0)
  const [active, setActive] = useState(0)
  const [dismissed, setDismissed] = useState<number | null>(null)
  const typed = mentionQuery(text, caret)
  const mention = typed && typed.at !== dismissed ? typed : null
  const candidates = useMemo(
    () => (mention ? agentMentions(mention.query) : []),
    [mention?.query, mention !== null],
  )
  useEffect(() => setActive(0), [mention?.query])
  useEffect(() => {
    const element = textarea.current
    if (!element) return
    const read = () => setCaret(element.selectionStart ?? element.value.length)
    element.addEventListener('keyup', read)
    element.addEventListener('click', read)
    element.addEventListener('select', read)
    return () => {
      element.removeEventListener('keyup', read)
      element.removeEventListener('click', read)
      element.removeEventListener('select', read)
    }
  }, [])
  const pick = (picked: AgentMention) => {
    if (!mention) return
    const next = applyMention(text, mention.at, caret, picked.label)
    setText(next.text)
    setCaret(next.caret)
    addAgentChip(mentionChip(picked))
    requestAnimationFrame(() => {
      textarea.current?.focus()
      textarea.current?.setSelectionRange(next.caret, next.caret)
    })
  }
  const onMentionKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!mention) return
    const keys = ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape']
    if (!keys.includes(event.key) || event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && event.shiftKey) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') setDismissed(mention.at)
    else if (event.key === 'ArrowDown') setActive((active + 1) % Math.max(1, candidates.length))
    else if (event.key === 'ArrowUp')
      setActive((active - 1 + candidates.length) % Math.max(1, candidates.length))
    else if (candidates[active]) pick(candidates[active])
    else setDismissed(mention.at)
  }
  const fileChips = attachments.map((file) => ({
    id: `file:${file.id}`,
    kind: 'file' as const,
    label: file.name,
  }))
  const send = () => {
    const message = text.trim()
    if (!message || running || blocked) return
    conversation.send({
      text: message,
      context: chips,
      attachments: [...attachments, ...agentPictureAttachments(chips)],
    })
    setText('')
    setCaret(0)
    setDismissed(null)
    setNotice(null)
    setAttachments([])
    clearAgentChips()
  }
  const insertAt = (insert: string) => {
    const element = textarea.current
    const start = element?.selectionStart ?? text.length
    const end = element?.selectionEnd ?? text.length
    setText(text.slice(0, start) + insert + text.slice(end))
    setCaret(start + insert.length)
    setDismissed(null)
    requestAnimationFrame(() => {
      element?.focus()
      element?.setSelectionRange(start + insert.length, start + insert.length)
    })
  }
  // PG15: the guides the conversation read; an entry opens in its discipline's guide.
  const guides = useMemo(() => agentGuidesUsed(state.messages), [state.messages])
  const guideProjectId = panel.workspace.projectId
  const opener = useMemo((): AgentGuideOpener => {
    const guideOf = (discipline: string) =>
      guides.find((guide) => guide.discipline === discipline)?.guideId
    // In a project the guide opens as the project sees it (PG14), else read only.
    return {
      canOpen: (discipline) =>
        canOpenAgentGuide({ discipline, guideId: guideOf(discipline) }, guideProjectId),
      open: (target) =>
        void openAgentGuide(
          { ...target, guideId: target.guideId ?? guideOf(target.discipline) },
          guideProjectId,
        ),
    }
  }, [guides, guideProjectId])
  return (
    <>
      <AgentGuidesStrip guides={guides} opener={opener} />
      <AgentBoard rows={state.board} />
      <AgentMessages
        conversation={state}
        actions={{
          onUndo: (id) => conversation.undo(id),
          onAnswer: (id, run) => conversation.answer(id, run),
          onResume: (id, go) => conversation.resume(id, go),
          ...(agentCanShow() && {
            onShow: (part) => {
              if (part.target) requestAgentShow(part.target)
            },
          }),
          guides: opener,
        }}
      />
      {/* The "@" picker and its keys sit over the composer; its keys go before the textarea's. */}
      <div className="relative shrink-0" onKeyDownCapture={onMentionKeys}>
        {mention && (
          <AgentMentionPicker
            candidates={candidates}
            active={active}
            onActiveChange={setActive}
            onPick={pick}
          />
        )}
        {notice && (
          <p role="status" className="px-3 pt-1 text-xs text-muted-foreground" data-agent-notice="">
            {notice}
          </p>
        )}
        <AgentComposer
          textareaRef={textarea}
          text={text}
          onTextChange={(next) => {
            setText(next)
            setCaret(textarea.current?.selectionStart ?? next.length)
          }}
          chips={[...chips, ...fileChips]}
          onRemoveChip={(id) => {
            if (id.startsWith('file:'))
              setAttachments((list) => list.filter((file) => `file:${file.id}` !== id))
            else if (isAmbientChip(id)) hideAmbientChip(id)
            else {
              if (id.startsWith('view-picture:')) dropAgentPicture(id)
              removeAgentChip(id)
            }
          }}
          mode={state.mode}
          onModeChange={(mode) => conversation.setMode(mode)}
          models={availability.models}
          modelId={state.modelId ?? availability.defaultModelId}
          onModelChange={(id) => conversation.setModel(id)}
          running={running}
          blocked={blocked}
          onSend={send}
          onStop={() => conversation.stop()}
          onMention={() => insertAt('@')}
          onPicture={() => {
            setNotice('Taking a picture of the view…')
            takeAgentViewPicture().then(
              () => setNotice(null),
              (error: unknown) =>
                setNotice(error instanceof Error ? error.message : 'No picture of the view'),
            )
          }}
          onAttach={() => files.current?.click()}
        />
      </div>
      <input
        ref={files}
        type="file"
        multiple
        hidden
        aria-hidden
        tabIndex={-1}
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])]
          event.target.value = ''
          setAttachments((list) => [
            ...list,
            ...picked.map((file, index) => ({
              id: `${Date.now()}-${index}`,
              name: file.name,
              type: file.type,
              size: file.size,
              file,
            })),
          ])
        }}
      />
    </>
  )
}
