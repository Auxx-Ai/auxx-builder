/**
 * The **Location** row of the dialogs that create a document (New Design, New PDF): this browser
 * (this computer on desktop) or one of the signed-in person's organizations where they can create
 * documents. An organization creates the document here first, then moves it there as Move to
 * organization does (`CloudDocuments.moveToOrganization`): it becomes that organization's cloud
 * document, with this browser's working copy. Without the cloud, signed out or without such an
 * organization, `useStoreIn` is null and the row renders nothing.
 *
 * A dialog asked from a project's Items (`new-in-project.ts`) starts on the project's place. New
 * project's **Saved in** (`useProjectSavedIn`) is the same choice for a project, starting on the
 * last place used (`project-saved-in.ts`) and remembering it.
 *
 * Both start in the window's active workspace: in a team workspace the default is that workspace
 * when the person can create there; in Personal it is the personal workspace (shown as Personal)
 * when the person has one, else this browser (this computer), and for a project the remembered
 * place only when it is Personal or this device. A dialog asked from a project's Items keeps the
 * project's place (L6), wherever it is.
 */
import { FieldInputAdapter } from './field-input-adapter'
import { FieldPanelRow } from './field-panel'
import type { useStoreIn } from './store-in'

export {
  type StoreIn,
  type StoreInOptions,
  useProjectSavedIn,
  useStoreIn,
} from './store-in'

/** The row itself, inside a `FieldPanel`; nothing when there is only this browser. */
export function StoreInRow({
  storeIn,
  disabled,
}: {
  storeIn: ReturnType<typeof useStoreIn>
  disabled?: boolean
}) {
  if (!storeIn) return null
  const { title, value, onChange, options } = storeIn.row
  return (
    <FieldPanelRow title={title}>
      <FieldInputAdapter
        kind="select"
        aria-label={title}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </FieldInputAdapter>
    </FieldPanelRow>
  )
}
