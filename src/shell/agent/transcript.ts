/**
 * A conversation as text, for the Agent panel's copy buttons and the header's ⋯ menu: one bubble's
 * text, a tool call's details, the whole conversation as Markdown or JSON, and saving it as a file.
 */
import { toolLabel } from './tool-summary'
import type { AgentConversationState, AgentMessage, AgentPart } from './types'

/** A tool call's raw input and answer, as Details shows them. */
export function agentToolDetailsText(details: { input?: string; output?: string }): string {
  return [
    details.input && `Input:\n${details.input}`,
    details.output && `Result:\n${details.output}`,
  ]
    .filter(Boolean)
    .join('\n\n')
}

function fenced(text: string): string {
  // A fence longer than any backtick run inside, so the block cannot end early.
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((run) => run[0].length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}\n${text}\n${fence}`
}

function partMarkdown(part: AgentPart): string | null {
  switch (part.type) {
    case 'text':
      return part.text || null
    case 'tool': {
      const state = part.state === 'done' ? '' : ` (${part.state})`
      const lines = [`> **Tool: ${toolLabel(part.tool)}**${state}`]
      if (part.summary) lines.push(`> ${part.summary}`)
      const details = part.details && agentToolDetailsText(part.details)
      return details ? `${lines.join('\n')}\n\n${fenced(details)}` : lines.join('\n')
    }
    case 'approval': {
      const answer = { pending: 'waiting', approved: 'run', cancelled: 'cancelled' }[part.state]
      const preview = part.preview.map((line) => `> - ${line}`)
      return [`> **Needs your OK:** ${part.title} (${answer})`, ...preview].join('\n')
    }
    case 'pause':
      return `> **Paused** at ${part.reason === 'steps' ? `${part.steps} steps` : part.reason === 'tokens' ? 'the token limit' : 'the spending cap'} (${part.state})`
    case 'subagent': {
      const inner = part.parts
        .map(partMarkdown)
        .filter((text): text is string => !!text)
        .join('\n\n')
      const head = `> **Sub-agent: ${part.label}** (${part.state})${part.summary ? `\n> ${part.summary}` : ''}`
      return inner ? `${head}\n\n${inner}` : head
    }
  }
}

function messageMarkdown(message: AgentMessage): string {
  const body = message.parts
    .map(partMarkdown)
    .filter((text): text is string => !!text)
    .join('\n\n')
  const context = message.context?.length
    ? `\n\n_Context: ${message.context.map((chip) => chip.label).join(', ')}_`
    : ''
  return `## ${message.role === 'user' ? 'You' : 'Agent'}\n\n${body}${context}`
}

/** The whole conversation as Markdown: its title, then each message under "You" or "Agent". */
export function agentConversationMarkdown(conversation: AgentConversationState): string {
  // A title taken from a first message may run over several lines; a heading is one.
  const title = conversation.title.replace(/\s+/g, ' ').trim()
  return [`# ${title}`, ...conversation.messages.map(messageMarkdown)].join('\n\n')
}

/** The whole conversation as JSON: its title, mode, model, cost and messages as the panel holds them. */
export function agentConversationJson(conversation: AgentConversationState): string {
  const { id, title, mode, modelId, cost, messages } = conversation
  return JSON.stringify({ id, title, mode, modelId, cost, messages }, null, 2)
}

/** A file name from the conversation's title. */
export function agentConversationFileName(title: string, extension: 'md' | 'json'): string {
  const base =
    title
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Conversation'
  return `${base.slice(0, 80)}.${extension}`
}

/** Saves `text` as a download (the shell has no platform file host; desktop asks where). */
export function downloadAgentText(text: string, fileName: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  // Revoked after the click has started the download.
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}
