import type { LlmOperation } from "../detectors/prompt.js";
import type { LibraryPatch } from "../hooks/libraries.js";
import { wrapMethod } from "../util/patch.js";
import { type SinkSpec, wrapSink } from "./sink.js";

const MAX_TEXTS = 200;

/** Collects text from strings, content blocks ({type:"text", text}) and nested parts. */
function texts(value: unknown, out: string[], depth = 0): void {
  if (out.length >= MAX_TEXTS || depth > 6 || value === null || value === undefined) return;
  if (typeof value === "string") {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const v of value) texts(v, out, depth + 1);
    return;
  }
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    for (const k of ["text", "content", "input", "system", "instructions", "messages"])
      if (k in o) texts(o[k], out, depth + 1);
  }
}

function operation(provider: string, body: unknown): LlmOperation | null {
  if (body === null || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const hasTools =
    (Array.isArray(b.tools) && b.tools.length > 0) ||
    (Array.isArray(b.functions) && b.functions.length > 0);
  const out: string[] = [];
  texts(b.system, out);
  texts(b.instructions, out);
  texts(b.messages, out);
  texts(b.input, out);
  return { kind: "llm", provider, texts: out, hasTools };
}

function spec(name: string, provider: string): SinkSpec {
  return {
    name,
    family: provider,
    level: "client",
    extract: (args) => operation(provider, args[0]),
    // monitor-only: never blocks, so the convention is never used to deliver a block
    convention: () => "promise",
  };
}

function patchCreate(cls: unknown, s: SinkSpec): void {
  const proto = (cls as { prototype?: Record<string, unknown> } | null)?.prototype;
  if (proto && typeof proto.create === "function")
    wrapMethod(proto, "create", (o) => wrapSink(s, o));
}

const anthropicMessages = spec("anthropic.messages.create", "anthropic");
const anthropicBeta = spec("anthropic.beta.messages.create", "anthropic");
const openaiChat = spec("openai.chat.completions.create", "openai");
const openaiResponses = spec("openai.responses.create", "openai");

type Classes = Record<string, unknown> | undefined;

/** `@anthropic-ai/sdk`: Messages and Beta.Messages `create` (M6.4, monitor-only). */
export const anthropicPatch: LibraryPatch = {
  module: "@anthropic-ai/sdk",
  files: [
    "@anthropic-ai/sdk",
    "@anthropic-ai/sdk/resources/messages/messages",
    "@anthropic-ai/sdk/resources/beta/messages/messages",
  ],
  patch(exports, file) {
    const e = exports as Record<string, unknown>;
    if (file.endsWith("/beta/messages/messages")) return patchCreate(e.Messages, anthropicBeta);
    if (file.endsWith("/messages/messages")) return patchCreate(e.Messages, anthropicMessages);
    const client = (e.default ?? e.Anthropic) as Classes;
    patchCreate(client?.Messages, anthropicMessages);
    patchCreate((client?.Beta as Classes)?.Messages, anthropicBeta);
  },
};

/** `openai`: chat.completions and responses `create` (M6.4, monitor-only). */
export const openaiPatch: LibraryPatch = {
  module: "openai",
  files: [
    "openai",
    "openai/resources/chat/completions/completions",
    "openai/resources/responses/responses",
  ],
  patch(exports, file) {
    const e = exports as Record<string, unknown>;
    if (file.endsWith("/completions/completions")) return patchCreate(e.Completions, openaiChat);
    if (file.endsWith("/responses/responses")) return patchCreate(e.Responses, openaiResponses);
    const client = (e.default ?? e.OpenAI) as Classes;
    patchCreate((client?.Chat as Classes)?.Completions, openaiChat);
    patchCreate(client?.Responses, openaiResponses);
  },
};
