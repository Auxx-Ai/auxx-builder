/**
 * Shared setup controls for local and cloud MCP connections: the app picker, `AgentSnippet` (a URL,
 * command or configuration in an input group with Copy at its end) and the starter prompt.
 */
import { Copy } from 'lucide-react'
import { APP_NAME } from '../config/app-edition'
import { Button } from './components/button'
import { IconButton } from './components/icon-button'
import { InputGroup, InputGroupAddon, InputGroupInput } from './components/input-group'
import { Section, SECTION_FLAT } from './components/section'
import { toast } from './components/sonner'

export type AgentApp = 'claude-desktop' | 'claude-code' | 'codex' | 'chatgpt'
const APPS: { id: AgentApp; label: string }[] = [
  { id: 'claude-desktop', label: 'Claude Desktop' },
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'chatgpt', label: 'ChatGPT' },
]

export function AgentAppSelector({
  value,
  onChange,
  local = false,
}: {
  value: AgentApp
  onChange: (app: AgentApp) => void
  local?: boolean
}) {
  return (
    <div role="group" aria-label="AI app" className="flex flex-wrap gap-1">
      {APPS.filter((app) => !local || app.id !== 'chatgpt').map((app) => (
        <Button
          key={app.id}
          size="sm"
          variant={value === app.id ? 'secondary' : 'ghost'}
          aria-pressed={value === app.id}
          onClick={() => onChange(app.id)}
        >
          {app.label}
        </Button>
      ))}
    </div>
  )
}

/**
 * A value to copy into an AI app, labelled: one line in a read-only input (selected on focus), several
 * (a configuration file) in a block; Copy at the end either way.
 */
export function AgentSnippet({
  label,
  value,
  testId,
  copyLabel = `Copy ${label}`,
}: {
  label: string
  value: string
  testId?: string
  /** The Copy button's accessible name; default "Copy ‹label›". */
  copyLabel?: string
}) {
  const multiline = value.includes('\n')
  const copy = (
    <InputGroupAddon className={multiline ? 'h-auto self-start pt-1 pr-1' : 'pr-1'}>
      <IconButton
        label={copyLabel}
        size="icon-xs"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value)
            toast.success('Copied.')
          } catch {
            toast.error("Couldn't copy. Select the text and copy it manually.")
          }
        }}
      >
        <Copy />
      </IconButton>
    </InputGroupAddon>
  )
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs font-medium">{label}</span>
      {multiline ? (
        <InputGroup className="h-auto items-start">
          <pre
            data-testid={testId}
            aria-label={label}
            className="min-w-0 flex-1 overflow-x-auto px-3 py-2 font-mono text-xs select-text"
          >
            <code>{value}</code>
          </pre>
          {copy}
        </InputGroup>
      ) : (
        <InputGroup>
          <InputGroupInput
            readOnly
            aria-label={label}
            value={value}
            data-testid={testId}
            className="font-mono text-xs sm:text-xs"
            onFocus={(event) => event.currentTarget.select()}
          />
          {copy}
        </InputGroup>
      )}
    </div>
  )
}

/** A collapsed section with a prompt to try a new connection with. */
export function AgentStarterPrompt() {
  return (
    <Section title="Try the connection" initialOpen={false} className={SECTION_FLAT}>
      <div className="flex flex-col gap-2 text-xs">
        <AgentSnippet
          label="Starter prompt"
          value="Tell me which document you can access and summarize its contents without changing anything."
        />
        <p className="text-muted-foreground">
          Keep the document open in {APP_NAME} with Allow AI agents on. Allow the first request in
          the app. You can undo edits in {APP_NAME}.
        </p>
      </div>
    </Section>
  )
}
