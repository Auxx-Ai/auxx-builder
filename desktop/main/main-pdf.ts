/**
 * The main process of Auxx PDF as its own app: the shared app (`main.ts`) with no cloud account, no
 * structural solver and no updater; `pdf-parts.ts` adds the new version notice. The build defines
 * `__AUXX_APP__` as `pdf` (`app-edition.ts`).
 */
import './pdf-parts.ts'
import './main.ts'
