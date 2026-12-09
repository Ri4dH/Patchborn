# ADR-0026: Fastify and Next.js adapters

- Status: accepted
- Date: 2026-12-08

## Context
M6.1: Fastify adapter; Next.js App Router (Node runtime) adapter with `waitUntil` flush.
Both frameworks already ran inside the SDK's request context (http server patch), but
neither keeps parsed inputs on the raw `IncomingMessage`. Without an adapter, bodies and
route params were invisible, and so were route templates.

## Decision
- **Fastify without monkey-patching.** Subscribe to the `fastify.initialization`
  diagnostics channel (Fastify 4 and 5 publish it for every instance) and add `onRequest`
  (params, query, route template) and `preValidation` (body) hooks. They store inputs in
  a new `ctx.framework` slot that takes precedence over raw-request fields.
- **Next.js App Router** reads bodies through the web `Request` API, so
  `Request.prototype.json/text/formData` are wrapped. Inside a request context the resolved
  value becomes the body input, and the original promise is returned untouched. Pages
  Router API routes keep `req.body` and need nothing. No route templates for App Router
  yet (Next has no public API for them); the path is used.
- **waitUntil.** When the platform exposes a request context
  (`Symbol.for("@next/request-context")` or `"@vercel/request-context"`), each detection's
  flush is passed to its `waitUntil`, so serverless functions do not drop events.
- **Bundling caveat.** Next bundles server dependencies that are not on its external list.
  `pg` is external by default, `mysql2` is not. The quickstart tells Next users to add
  `mysql2` to `serverExternalPackages`, and the compat fixture does.
- Verified for real: compat matrix Node 22/24 × CJS/ESM × Express 4/5 × Fastify 4/5
  (56 tests), and `next build` + `next start` with the SDK preloaded (7 tests).

## Consequences
- Writing the fail-open tests for the new hooks exposed a pre-existing gap: the http
  server patch read `agent.enabled` outside its `try`. That is fixed without risking a
  second `emit`.
