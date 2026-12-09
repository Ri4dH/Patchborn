import { BRAND } from "@patchborn/shared";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DOCS, docBySlug } from "@/lib/docs/content";
import { Paragraph } from "@/lib/docs/render";

export function generateStaticParams() {
  return DOCS.map((d) => ({ slug: d.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const doc = docBySlug((await params).slug);
  return { title: doc ? `${doc.title} · ${BRAND.name}` : BRAND.name, description: doc?.summary };
}

/** A public docs page (static, no sign-in). */
export default async function DocPage({ params }: { params: Promise<{ slug: string }> }) {
  const doc = docBySlug((await params).slug);
  if (!doc) notFound();
  return (
    <article className="max-w-3xl space-y-6 leading-relaxed">
      <Link className="text-sm text-slate-600" href="/docs">
        ← All docs
      </Link>
      <h1 className="text-2xl font-semibold">{doc.title}</h1>
      <p className="text-slate-600">{doc.summary}</p>
      {doc.sections.map((s) => (
        <section key={s.heading} className="space-y-3">
          <h2 className="text-lg font-semibold">{s.heading}</h2>
          {s.body.map((p) => (
            <Paragraph
              key={typeof p === "string" ? p : "code" in p ? p.code : p.list.join("\n")}
              p={p}
            />
          ))}
        </section>
      ))}
    </article>
  );
}
