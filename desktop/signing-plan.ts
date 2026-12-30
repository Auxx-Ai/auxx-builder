/**
 * How a desktop build is signed, decided by the environment alone (the release workflows set it
 * from repository secrets), for Auxx Builder and for Auxx PDF as its own app.
 *
 * With a Developer ID certificate the macOS app is signed with the hardened runtime and, given
 * notarization credentials, notarized with `notarytool`; without one it is signed ad hoc: it runs
 * on the Mac that built it, and Gatekeeper refuses it elsewhere. Windows is signed through Azure
 * Trusted Signing when its credentials and names are set, unsigned otherwise.
 */
import type { MacConfiguration, WindowsConfiguration } from 'electron-builder'

export type Env = Readonly<Record<string, string | undefined>>

const set = (env: Env, ...names: string[]): boolean => names.every((name) => Boolean(env[name]))

export interface SigningPlan {
  /** `developer-id`: `CSC_LINK` (a `.p12`) or `CSC_NAME` (a keychain identity); else ad hoc. */
  mac: 'developer-id' | 'ad-hoc'
  /** Notarize with an App Store Connect API key, or an Apple ID and app-specific password. */
  notarize: boolean
  /** Azure Trusted Signing: service principal credentials plus the account's names. */
  windows: 'azure-trusted-signing' | 'unsigned'
}

export const AZURE_SIGNING_ENV = [
  'AZURE_TENANT_ID',
  'AZURE_CLIENT_ID',
  'AZURE_CLIENT_SECRET',
  'AZURE_TRUSTED_SIGNING_ENDPOINT',
  'AZURE_TRUSTED_SIGNING_ACCOUNT',
  'AZURE_TRUSTED_SIGNING_PROFILE',
  'AZURE_TRUSTED_SIGNING_PUBLISHER',
] as const

export function signingPlan(env: Env = process.env): SigningPlan {
  const developerId = set(env, 'CSC_LINK') || set(env, 'CSC_NAME')
  const notaryCredentials =
    set(env, 'APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER') ||
    set(env, 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID')
  return {
    mac: developerId ? 'developer-id' : 'ad-hoc',
    notarize: developerId && notaryCredentials,
    windows: set(env, ...AZURE_SIGNING_ENV) ? 'azure-trusted-signing' : 'unsigned',
  }
}

/** Whether a build for `platform` may be given to others: signed, and on macOS also notarized. */
export function releasable(platform: NodeJS.Platform, plan: SigningPlan): boolean {
  if (platform === 'darwin') return plan.mac === 'developer-id' && plan.notarize
  return platform === 'win32' && plan.windows === 'azure-trusted-signing'
}

/** electron-builder's macOS signing options. */
export function macSigning(env: Env) {
  const plan = signingPlan(env)
  const developerId = plan.mac === 'developer-id'
  return {
    // Ad hoc ('-') without a certificate. The hardened runtime is what notarization requires; an ad
    // hoc signature with it would need library validation turned off, so local builds leave it off.
    identity: developerId ? undefined : '-',
    hardenedRuntime: developerId,
    gatekeeperAssess: false,
    entitlements: 'desktop/build/entitlements.mac.plist',
    entitlementsInherit: 'desktop/build/entitlements.mac.plist',
    notarize: plan.notarize,
  } satisfies MacConfiguration
}

/** electron-builder's Windows signing options; undefined leaves the installer unsigned. */
export function windowsSigning(env: Env): WindowsConfiguration['azureSignOptions'] {
  if (signingPlan(env).windows !== 'azure-trusted-signing') return undefined
  return {
    endpoint: env.AZURE_TRUSTED_SIGNING_ENDPOINT!,
    codeSigningAccountName: env.AZURE_TRUSTED_SIGNING_ACCOUNT!,
    certificateProfileName: env.AZURE_TRUSTED_SIGNING_PROFILE!,
    publisherName: env.AZURE_TRUSTED_SIGNING_PUBLISHER!,
  }
}
