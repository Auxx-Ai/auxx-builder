/**
 * The session's working chains as a line kind (`line-kinds/tools/session-chain.ts`, TU-MOD-4) with
 * the session tools' own messages: what Trim/Extend, Offset and Split (TU-MOD-5) inside a sketch
 * edit session edit through, on the same kind-free cores as the model's line tools.
 */
import { SKETCH_SESSION_POLICY } from '../../actions/session-modify-policy'
import { sessionChainLineTools } from '../../line-kinds/tools/session-chain'
import {
  OFFSET_LINE_MESSAGE,
  SPLIT_FIRST_MESSAGE,
  SPLIT_HAS_POINT_MESSAGE,
  SPLIT_SECOND_PICK_MESSAGE,
  TRIM_SKETCH_LINE_MESSAGE,
} from './messages'

/** The messages of the session's Split hooks. */
export const SESSION_SPLIT_TEXTS = {
  splitLine: SPLIT_FIRST_MESSAGE,
  splitSecond: SPLIT_SECOND_PICK_MESSAGE,
  splitHasPoint: SPLIT_HAS_POINT_MESSAGE,
}

export const SESSION_CHAIN_LINE_TOOLS = sessionChainLineTools(
  { trimLine: TRIM_SKETCH_LINE_MESSAGE, offsetLine: OFFSET_LINE_MESSAGE, ...SESSION_SPLIT_TEXTS },
  // Read when a split runs, never while modules initialise.
  { splitClosedLoop: () => SKETCH_SESSION_POLICY.split.closedLoop },
)
