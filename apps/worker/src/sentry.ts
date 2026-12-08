import * as Sentry from "@sentry/node";

/**
 * Error reporting (docs/03). Errors only, no tracing; request bodies, cookies, headers and
 * query strings are dropped before sending (docs/09 T4: never forward payloads or tokens).
 */
export function initSentry(
  dsn: string | undefined,
  service: string,
  environment: string,
): ((err: unknown) => void) | null {
  if (!dsn) return null;
  Sentry.init({
    dsn,
    environment,
    serverName: service,
    // collect nothing from requests: no user info, cookies, headers, bodies, queries, SQL, locals
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      stackFrameVariables: false,
      genAI: { inputs: false, outputs: false },
    },
    tracesSampleRate: 0,
    beforeSend(event) {
      if (event.request)
        event.request = { method: event.request.method, url: event.request.url?.split("?")[0] };
      delete event.user;
      return event;
    },
    beforeBreadcrumb(b) {
      return b.category === "http" || b.category === "console" ? null : b;
    },
  });
  return (err) => Sentry.captureException(err);
}
