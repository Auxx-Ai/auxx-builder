/**
 * `auxx-mcp`, the stdio shim of the desktop MCP endpoint. Shipped in the app's resources
 * (`agent-shim/auxx-mcp.cjs`) and started by an MCP client through the app's own executable with
 * `ELECTRON_RUN_AS_NODE=1`:
 *
 *   "<Auxx Builder executable>" "<resources>/agent-shim/auxx-mcp.cjs" --endpoint "<userData>/agent-endpoint.json" --name auxx-desktop --launch "<Auxx Builder executable>"
 *
 * With agents allowed it starts the app in the background when it is not running (`launch.ts`).
 * Settings › AI agents copies this for Claude Desktop and Claude Code. The relay is `relay.ts`.
 */
import { appStarter, launchFromArgs } from './launch.ts'
import { endpointFileFromArgs, serverNameFromArgs, startRelay } from './relay.ts'

declare const __AUXX_VERSION__: string

const args = process.argv.slice(2)
const endpointFile = endpointFileFromArgs(args)
const log = (message: string) => process.stderr.write(`auxx-mcp: ${message}\n`)
const relay = startRelay({
  endpointFile,
  serverName: serverNameFromArgs(args),
  stdin: process.stdin,
  stdout: process.stdout,
  version: typeof __AUXX_VERSION__ === 'string' ? __AUXX_VERSION__ : '0.0.0',
  log,
  // The app is started in the background when it is not running and agents are allowed.
  startApp: appStarter({ endpointFile, launch: launchFromArgs(args), log }),
})
// Let stdout drain, then leave even if a connection lingers.
void relay.closed.then(() => setTimeout(() => process.exit(0), 1000).unref())
