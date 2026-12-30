/**
 * The ways into the Agent panel that are buttons (in-app agent plan, IA23): the ribbon's Agent tab
 * right after the app's tabs, before ⌘K, and the rail's ✦ section in a project, with a dot while
 * the panel floats or a run is going. Both are hidden while the agent is off (IA25).
 */
import { Sparkles } from 'lucide-react'
import { IconButton } from '../../ui/components/icon-button'
import { SimpleTooltip } from '../../ui/components/tooltip'
import { cn } from '../../ui/lib/utils'
import { agentShortcut } from './agent-actions'
import { agentHost, useAgentAvailability, useAgentExternal } from './host'
import { toggleAgentPanel, useAgentPanel } from './store'
import './agent-buttons.css'

/**
 * Agent on the ribbon's tab row: drawn as a tab, over the agent avatar's blurred rainbow
 * (`agent-buttons.css`), with the rainbow as its underline while the panel is docked open. It
 * toggles the panel as the rail's ✦ and the chord do; it opens no button row of its own.
 */
export function AgentMenuButton() {
  const availability = useAgentAvailability()
  const panel = useAgentPanel()
  if (availability.state === 'off') return null
  const open = panel.open && panel.placement === 'docked'
  return (
    <SimpleTooltip content="Agent" shortcut={agentShortcut()} closeOnClick>
      <button
        type="button"
        aria-pressed={open}
        data-agent-menu-button=""
        onClick={toggleAgentPanel}
        className="ribbon-tab ribbon-agent-tab group/tab relative -my-px ml-0.5 flex shrink-0 self-stretch items-center px-px text-[13px] whitespace-nowrap text-foreground outline-none"
      >
        <span
          className={cn(
            'relative flex h-6 items-center rounded px-2.5 group-focus-visible/tab:ring-2 group-focus-visible/tab:ring-ring',
            open && 'font-medium',
          )}
        >
          <span aria-hidden className="ribbon-agent-glow absolute inset-0.5 rounded-full" />
          <span className="relative">Agent</span>
        </span>
        {open && (
          <span
            aria-hidden
            className="ribbon-agent-underline absolute inset-x-2 bottom-0 h-[2px] rounded-full"
          />
        )}
      </button>
    </SimpleTooltip>
  )
}

/** Whether the rail's ✦ shows its dot: the panel floats, or one of the person's runs is going. */
export function useAgentDot(): boolean {
  const panel = useAgentPanel()
  const running = useAgentExternal(agentHost()?.transport.running)
  return (panel.open && panel.placement === 'floating') || !!running
}

/** The rail's ✦ section (after Items): docked and open closes, floating docks back. */
export function AgentRailButton({ label }: { label: string }) {
  const availability = useAgentAvailability()
  const panel = useAgentPanel()
  const dot = useAgentDot()
  if (availability.state === 'off') return null
  return (
    <IconButton
      variant="ghost"
      size="icon-sm"
      label={label}
      shortcut={agentShortcut()}
      side="right"
      aria-pressed={panel.open && panel.placement === 'docked'}
      data-agent-rail-button=""
      data-dot={dot || undefined}
      className="relative"
      onClick={toggleAgentPanel}
    >
      <Sparkles />
      {dot && (
        <span
          aria-hidden
          data-agent-rail-dot=""
          className="absolute top-1 right-1 size-1.5 rounded-full bg-info ring-2 ring-background"
        />
      )}
    </IconButton>
  )
}
