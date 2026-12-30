/**
 * The activities this feature owns: the `tool` state, the hosted tool and its kinds, Edit form, the
 * sketch session, the measure tools and the Tool Chest run. Registered once
 * (`registerPdfActivities`); each getter reads the latest render's values through `deps()`, the
 * render read the predicates make today. The live ones (`hosted-tool:live`, `hosted-tool:busy`) ask
 * the tool host's `current()` when read.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import {
  PDF_EDIT_FORM_TOOL_ID,
  type EditFormState,
} from '../../../../forms/authoring/edit-form-tool'
import { PDF_EDIT_SKETCH_TOOL_ID } from '../../../../measure/sketch'
import { PDF_FILL_AREA_TOOL_ID } from '../../../../tools/fill'
import { PDF_HIDE_SIMILAR_TOOL_ID } from '../../../../tools/hide-similar/hide-similar-tool'
import { PDF_INSPECT_TOOL_ID } from '../../../../tools/inspect/inspect-tool'
import { PDF_SELECT_TEXT_TOOL_ID } from '../../../../tools/text'
import { formSessionRests } from '../../../form-session-wiring'
import { type PdfActivityInputs, registerPdfActivities } from '../../registries/pdf-registries'
import { definePdfAppFeature } from '../feature'
import { snapHostActive, type ToolHostView } from './tool-session'

export interface ToolActivityDeps {
  /** The `tool` state. */
  tool: string
  toolHost: ToolHostView & {
    current?(): { id: string; label: string; busy: boolean } | null
  }
  /** P5 `agentTool` of this render (the fallback of `hosted-tool:live` without `current`). */
  agentTool: string | null
  /** `toolSketch` (`sketchSessionOf`). */
  toolSketch: unknown
  /** P16 `chestRunning`. */
  chestRunning: boolean
}

/** The ids this feature registers, by id. */
export function toolActivityInputs(deps: () => ToolActivityDeps): PdfActivityInputs {
  const toolId = () => deps().toolHost.toolId
  const formRests = () => {
    const { toolHost } = deps()
    return (
      toolHost.toolId === PDF_EDIT_FORM_TOOL_ID &&
      formSessionRests(toolHost.state as EditFormState | null)
    )
  }
  return {
    'tool-state': () => deps().tool !== 'select' && deps().tool !== 'pan',
    pan: () => deps().tool === 'pan',
    'hosted-tool': () => !!toolId(),
    'hosted-tool:live': () => {
      const { toolHost, agentTool } = deps()
      if (!toolHost.current) return !!agentTool
      const running = toolHost.current()
      return !!running && running.id !== PDF_SELECT_TEXT_TOOL_ID
    },
    'hosted-tool:busy': () => {
      const running = deps().toolHost.current?.() ?? null
      return !!running && running.id !== PDF_SELECT_TEXT_TOOL_ID && running.busy
    },
    'select-text': () => toolId() === PDF_SELECT_TEXT_TOOL_ID,
    'select-text:stateless': () => toolId() === PDF_SELECT_TEXT_TOOL_ID && !deps().toolHost.state,
    inspect: () => toolId() === PDF_INSPECT_TOOL_ID,
    'hide-similar': () => toolId() === PDF_HIDE_SIMILAR_TOOL_ID,
    'drawing-tool': () => snapHostActive(deps().toolHost),
    form: () => toolId() === PDF_EDIT_FORM_TOOL_ID,
    'form:rests': formRests,
    'fill-area': () => toolId() === PDF_FILL_AREA_TOOL_ID,
    'edit-sketch': () => toolId() === PDF_EDIT_SKETCH_TOOL_ID,
    'sketch-machine': () => {
      const sketch = deps().toolSketch
      return typeof sketch === 'object' && sketch !== null && 'machine' in sketch
    },
    'measure-tool': () => {
      const id = toolId()
      return (
        !!id &&
        (id.startsWith('pdf-measure') ||
          id.startsWith('pdf-calibrate') ||
          id === 'pdf-scale-region')
      )
    },
    chest: () => deps().chestRunning,
  }
}

export const toolActivitiesFeature = definePdfAppFeature<ToolActivityDeps, FeatureInstance>(
  'tools-sessions.activities',
  ({ runtime, deps }) => {
    registerPdfActivities(runtime, toolActivityInputs(deps))
    return {}
  },
)
