import {
  BRAND,
  ENV_VARS,
  INPUT_SNIPPET_MAX,
  RETENTION,
  SDK_PACKAGE_NAME,
  SELF_HOSTED_LIMITS,
} from "@patchborn/shared";
import type { DocPage } from "./types";

const N = BRAND.name;
const SDK = SDK_PACKAGE_NAME;

/**
 * Public docs (docs/12 M5.4). Numbers and names come from the shared constants the code
 * uses, and `test/docs.test.ts` checks the privacy commitments against docs/09.
 */
export const DOCS: DocPage[] = [
  {
    slug: "quickstart",
    title: "Quickstart",
    summary: `Protect a Node.js app in about five minutes.`,
    sections: [
      {
        heading: "1. Install",
        body: [
          `${N} supports Node.js 22 and 24, CommonJS and ES modules, Express 4 and 5, Fastify 4 and 5, Next.js App Router route handlers on the Node runtime, and the \`pg\` and \`mysql2\` database drivers.`,
          { code: `npm install ${SDK}` },
          `**Next.js:** start with \`node --import ${SDK}/register node_modules/next/dist/bin/next start\` (or \`NODE_OPTIONS=--import=${SDK}/register\`), and add \`mysql2\` to \`serverExternalPackages\` in \`next.config\` if you use it, so Next does not bundle the driver out of the SDK's reach. \`pg\` is external by default.`,
        ],
      },
      {
        heading: "2. Load it before your app",
        body: [
          "The SDK must load before your own code so it can wrap the dangerous calls. Either start Node with the register flag:",
          { code: `node --import ${SDK}/register server.js` },
          "or make this the first line of your entry file:",
          { code: `import "${SDK}/register";` },
          `Express apps can add \`app.use(patchborn.expressErrorHandler())\` (import \`{ patchborn }\` from \`${SDK}\`) so blocked requests answer 403 instead of 500.`,
        ],
      },
      {
        heading: "3. Connect it to your dashboard",
        body: [
          `Create an app in the dashboard, copy the environment's token, and set it as \`${ENV_VARS.token}\` in your hosting provider's environment variables. Never commit it.`,
          `Without a token the SDK still protects your app, logs detections to stderr and sends nothing.`,
          `Prefer a pull request? Connect GitHub on the setup page and choose **Install it for me**: ${N} opens a PR that adds the dependency, loads the SDK and documents the token.`,
        ],
      },
      {
        heading: "4. Deploy",
        body: [
          `Within a minute the app shows **Protected (watching only)**. New apps start in monitor mode: attacks are reported, not blocked, so you can check for false positives first. Auto-shield still blocks the exact code path of each new incident.`,
          `When you are ready, switch detectors to block mode in Settings. Changes reach every instance within 60 seconds.`,
        ],
      },
      {
        heading: "Environment variables",
        body: [
          {
            list: [
              `\`${ENV_VARS.token}\`: environment token (\`${BRAND.tokenPrefixLive}…\` or \`${BRAND.tokenPrefixTest}…\`).`,
              `\`${ENV_VARS.mode}\`: override the mode for every detector: \`off\`, \`monitor\` or \`block\`.`,
              `\`${ENV_VARS.gitSha}\`: deployed commit, if it cannot be detected automatically (it is used to know when a fix is live).`,
              `\`${ENV_VARS.debug}\`: verbose logs to stderr.`,
              `\`${ENV_VARS.disable}\`: \`true\` turns the SDK off completely at the next start.`,
              `\`${ENV_VARS.endpoint}\`: your instance's API URL (required with a token; without it the SDK stays local-only).`,
            ],
          },
        ],
      },
    ],
  },
  {
    slug: "how-detection-works",
    title: "How detection works",
    summary:
      "Why runtime checks at the dangerous call catch real attacks with few false positives.",
    sections: [
      {
        heading: "At the call, not at the edge",
        body: [
          `A web application firewall looks at requests from outside and guesses. ${N} runs inside your app and checks the moment user input reaches something dangerous: a SQL query, a shell command, a file path or an outbound request. It sees exactly what your code is about to do.`,
        ],
      },
      {
        heading: "What it checks",
        body: [
          {
            list: [
              "**SQL injection** (`pg`, `mysql2`): does a piece of the request change the structure of the query, for example add a keyword, close a string or start a comment? Values passed as query parameters are always safe.",
              "**Shell injection** (`child_process`): does user input add a command, pipe, redirect or substitution to a shell command line?",
              "**Path traversal** (`fs`): does user input make a path leave the directory it was joined to, for example with `../`?",
              "**Server-side request forgery** (`http`, `https`, `fetch`): does a user-controlled URL point at a private, loopback or cloud-metadata address, including after DNS resolution and redirects?",
              '**NoSQL injection** (`mongodb`, also through Mongoose): does a request value arrive as an *object* with `$` operators (for example `{"$ne": null}` instead of a password) and reach a query filter, or does request text become a `$where` expression?',
              "**Prompt injection** (`@anthropic-ai/sdk`, `openai`; watch only): does request text with known injection phrasing (ignore previous instructions, fake system tags, tool coaxing) reach a model call that can use tools? Reported, never blocked.",
            ],
          },
          "Each check tokenizes the operation with a real lexer (PostgreSQL, MySQL, POSIX shell) and only flags input that changes its meaning. Text that merely looks suspicious, like an apostrophe in a name, is fine.",
        ],
      },
      {
        heading: "Monitor, block, virtual patches",
        body: [
          "In **monitor** mode an attack is reported and the call runs. In **block** mode the call is stopped and your code receives an error, which becomes a 403.",
          `A **virtual patch** blocks one code path (an incident's fingerprint) even in monitor mode. ${N} creates one automatically for each new incident (auto-shield) and lifts it after the real fix is deployed and the code path has been quiet.`,
        ],
      },
      {
        heading: "From attack to fix",
        body: [
          `Detections are grouped into incidents by detector, code location and route. If you enabled auto-fix and connected GitHub, a fix agent writes a code fix and a test that replays the real attack. ${N} checks the patch, verifies that the test fails before and passes after, and opens a pull request. You review and merge it; ${N} never merges or deploys.`,
        ],
      },
      {
        heading: "Performance",
        body: [
          "A query with no user input in it costs a substring check (under 5 µs at p99). Full tokenization of an 8 KB query stays under 200 µs at p99, and a typical request with five queries adds well under 1 ms. The SDK does no synchronous I/O after startup.",
        ],
      },
    ],
  },
  {
    slug: "privacy",
    title: "Privacy and safety commitments",
    summary: `What ${N} does with your traffic and your code, and what it never does.`,
    sections: [
      {
        heading: "Our commitments",
        body: [
          {
            list: [
              `**The SDK fails open and has a kill switch.** If the SDK itself errors, your original code runs unchanged. Set \`${ENV_VARS.disable}=true\` to turn it off entirely.`,
              `**We never receive request bodies, cookies or full headers.** A detection carries the route, the detector, your code location and a redacted snippet (at most ${INPUT_SNIPPET_MAX} characters) of the input that matched.`,
              `**Code is only processed when auto-fix is enabled, only for the incident, and deleted within ${RETENTION.agentSessionDays} days.** The fix agent reads your repository with a read-only token in an isolated session that is deleted after ${RETENTION.agentSessionDays} days.`,
              `**We never merge or deploy code.** ${N} opens pull requests; a person on your team merges them.`,
            ],
          },
        ],
      },
      {
        heading: "What is stored, and for how long",
        body: [
          {
            list: [
              `Detections (redacted snippets): 7 days by default, configurable up to ${SELF_HOSTED_LIMITS.maxRetentionDays} days per app.`,
              "Client IP addresses are stored only as salted hashes.",
              `Fix outputs (the agent's analysis and patch): ${RETENTION.fixOutputDays} days.`,
              `Agent sessions, which held your repository checkout: deleted after ${RETENTION.agentSessionDays} days.`,
              "Incidents, fix attempts and monthly reports: while your account exists.",
            ],
          },
          "Secrets that appear in a matched input (API keys, tokens, JWTs, private keys, long random strings) are masked inside the SDK before anything is sent.",
        ],
      },
      {
        heading: "Configuration is data, never code",
        body: [
          `The cloud tells the SDK which mode to use and which code paths to block. That configuration is plain data signed with Ed25519; the SDK checks the signature and never runs code it receives over the network. If the cloud is unreachable, the SDK keeps protecting with its last good configuration.`,
        ],
      },
      {
        heading: "The fix agent",
        body: [
          "Attack payloads are untrusted data. When they reach the fix agent they are cut short, delimited and labeled as attacker-controlled. The agent has no GitHub write access and no general internet access. Every patch is checked by deterministic rules (no CI, dependency or lockfile changes, no new eval, no network calls to fixed hosts, no skipped tests) and verified before a pull request is opened.",
        ],
      },
      {
        heading: "Third-party services",
        body: [
          "All optional: each is off until the operator of this instance configures it.",
          {
            list: [
              "Anthropic: the fix agent (only with auto-fix enabled)",
              "GitHub: repository access you grant through your GitHub App",
              "Slack: alerts and buttons",
              "Stripe: the optional billing module",
              "Resend: email",
              "Sentry: error reports, with request data removed",
            ],
          },
          "Report a security issue privately through GitHub private vulnerability reporting (see SECURITY.md in the repository).",
        ],
      },
    ],
  },
  {
    slug: "faq",
    title: "FAQ",
    summary: "Common questions before and after installing.",
    sections: [
      {
        heading: "Will it break my app?",
        body: [
          `No by design. The SDK fails open: any internal error falls back to your original code. New apps start in monitor mode, so nothing is blocked until you choose to, except code paths with a confirmed incident (auto-shield, which you can turn off).`,
        ],
      },
      {
        heading: "What happens if your cloud is down or my payment fails?",
        body: [
          "Protection keeps running. The SDK uses its last good configuration and keeps blocking what it blocked before. Plans only limit dashboard features such as fix pull requests and history, never protection.",
        ],
      },
      {
        heading: "Do you see my users' data?",
        body: [
          `Only the matched part of an attack, redacted and cut to ${INPUT_SNIPPET_MAX} characters. Never request bodies, cookies or full headers.`,
        ],
      },
      {
        heading: "Do I have to give you access to my code?",
        body: [
          "No. Detection and blocking work without GitHub. Connect GitHub only if you want fix pull requests or the install PR; the fix agent reads code only for an incident, with a read-only token.",
        ],
      },
      {
        heading: "How do I turn it off quickly?",
        body: [
          `Set \`${ENV_VARS.disable}=true\` and restart, or remove the register flag. To stop blocking without restarting, switch the detectors to monitor mode in Settings; that reaches every instance within 60 seconds.`,
        ],
      },
      {
        heading: "Which frameworks are supported?",
        body: [
          "Any Node.js 22 or 24 HTTP server. Route templates and parsed inputs for Express 4 and 5, Fastify 4 and 5, and Next.js App Router route handlers (Node runtime). Databases: PostgreSQL (`pg`), MySQL (`mysql2`) and MongoDB (`mongodb`, Mongoose).",
        ],
      },
      {
        heading: "Can the fix agent be tricked by an attacker?",
        body: [
          "Attackers control the payloads the agent sees, so we treat them as hostile: they are labeled untrusted, the agent cannot push code, and every patch passes deterministic safety checks, verification and your own review before it can be merged.",
        ],
      },
    ],
  },
];

export function docBySlug(slug: string): DocPage | undefined {
  return DOCS.find((d) => d.slug === slug);
}
