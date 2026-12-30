// Vite tree-shakes named JSON imports, so only the version string ships in the bundle.
// release-please bumps package.json on every release, keeping this in step automatically.
import { version } from '../../package.json'

export { APP_NAME } from './app-edition'
export const APP_VERSION = version
