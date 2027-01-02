/**
 * Where the cloud backend answers for a page: `builder.auxx.ai` uses `api.builder.auxx.ai`,
 * `builder-staging.auxx.ai` uses `api.builder-staging.auxx.ai`, and a page on `localhost` or
 * `127.0.0.1` a local Worker (`wrangler dev`) on port 8787 of the same host, so the two stay one
 * site and the session cookie works. `VITE_AUXX_API_URL` (a build variable) replaces the answer for
 * any host. Any other host (a preview deployment, a self-hosted copy) has no cloud.
 */

/** The local Worker's port (`pnpm exec wrangler dev --port 8787`). */
export const LOCAL_API_PORT = 8787

const HOSTED_APIS: Readonly<Record<string, string>> = {
  'builder.auxx.ai': 'https://api.builder.auxx.ai',
  'builder-staging.auxx.ai': 'https://api.builder-staging.auxx.ai',
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** The API origin for a page at `page`, or null when this host has no cloud. */
export function cloudApiBase(
  page: { protocol: string; hostname: string },
  override?: string | null,
): string | null {
  const configured = override?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  const hosted = HOSTED_APIS[page.hostname]
  if (hosted) return hosted
  if (LOCAL_HOSTS.has(page.hostname)) return `http://${page.hostname}:${LOCAL_API_PORT}`
  return null
}

/**
 * The web app's origin beside the API at `apiBase`: where a link made in the desktop app opens. A
 * local or replaced API answers with the local web app, else the released one.
 */
export function cloudWebOrigin(apiBase: string): string {
  const hosted = Object.entries(HOSTED_APIS).find(([, api]) => api === apiBase)
  if (hosted) return `https://${hosted[0]}`
  const { hostname } = new URL(apiBase)
  return LOCAL_HOSTS.has(hostname) ? `http://${hostname}:3900` : 'https://builder.auxx.ai'
}
