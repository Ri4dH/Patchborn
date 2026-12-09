import type { ReactNode } from "react";
import type { Para } from "./types";

/** Renders `code` and **bold** inside plain text (no HTML from content, React escapes text). */
export function Inline({ text }: { text: string }): ReactNode {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).filter(Boolean);
  return parts.map((p, i) => {
    const key = `${i}-${p.slice(0, 12)}`;
    if (p.startsWith("`")) return <code key={key}>{p.slice(1, -1)}</code>;
    if (p.startsWith("**")) return <strong key={key}>{p.slice(2, -2)}</strong>;
    return <span key={key}>{p}</span>;
  });
}

export function Paragraph({ p }: { p: Para }): ReactNode {
  if (typeof p === "string")
    return (
      <p>
        <Inline text={p} />
      </p>
    );
  if ("code" in p)
    return (
      <pre className="overflow-x-auto rounded-md bg-slate-900 p-4 text-sm text-slate-100">
        <code>{p.code}</code>
      </pre>
    );
  return (
    <ul className="list-disc space-y-1 pl-6">
      {p.list.map((item) => (
        <li key={item}>
          <Inline text={item} />
        </li>
      ))}
    </ul>
  );
}
