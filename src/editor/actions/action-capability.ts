/** Whether an action may run now. Imports nothing, so every app's tools and menus can name it. */
export interface ActionCapability {
  allowed: boolean
  /** Readable reason, present exactly when the action is refused. */
  reason?: string
}
