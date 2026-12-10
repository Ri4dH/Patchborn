/**
 * The single source of brand values (CLAUDE.md). Never hard-code these elsewhere:
 * import them from here.
 */
export const BRAND = {
  name: "Patchborn",
  npmScope: "@patchborn",
  domain: "patchborn.io",
  envPrefix: "PATCHBORN_",
  tokenPrefixLive: "pb_live_",
  tokenPrefixTest: "pb_test_",
} as const;

/** npm package name of the Node.js SDK. */
export const SDK_PACKAGE_NAME = `${BRAND.npmScope}/node` as const;

/** Default cloud endpoint for the SDK (placeholder domain, docs/04). */
export const DEFAULT_ENDPOINT = `https://api.${BRAND.domain}` as const;

/** SDK environment variable names (docs/04 §Environment variables). */
export const ENV_VARS = {
  token: `${BRAND.envPrefix}TOKEN`,
  endpoint: `${BRAND.envPrefix}ENDPOINT`,
  mode: `${BRAND.envPrefix}MODE`,
  gitSha: `${BRAND.envPrefix}GIT_SHA`,
  debug: `${BRAND.envPrefix}DEBUG`,
  disable: `${BRAND.envPrefix}DISABLE`,
  /** Extra config-signing public key ("kid:base64"); ignored for the default endpoint. */
  configPublicKey: `${BRAND.envPrefix}CONFIG_PUBLIC_KEY`,
} as const;

/** Opt-in for tests and evals that call paid APIs (Anthropic, GitHub); "1" enables them. */
export const LIVE_AGENT_TESTS_ENV = `${BRAND.envPrefix}LIVE_AGENT_TESTS` as const;

/**
 * Sign-in of the local demo (`DEMO_MODE=true`, ADR-0033). Public on purpose: a demo instance
 * is local-only and must never be exposed.
 */
export const DEMO_LOGIN = {
  email: `demo@${BRAND.name.toLowerCase()}.local`,
  password: `${BRAND.name.toLowerCase()}-demo`,
} as const;
