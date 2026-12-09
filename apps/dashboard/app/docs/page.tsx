import { BRAND } from "@patchborn/shared";
import Link from "next/link";
import { DOCS } from "@/lib/docs/content";

export const metadata = { title: `${BRAND.name} docs` };

/** Public docs index (no sign-in needed). */
export default function DocsIndex() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{BRAND.name} docs</h1>
      <ul className="space-y-4">
        {DOCS.map((d) => (
          <li key={d.slug}>
            <Link className="text-lg text-brand" href={`/docs/${d.slug}`}>
              {d.title}
            </Link>
            <p className="text-slate-600">{d.summary}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
