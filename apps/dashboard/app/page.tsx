import { BRAND, SDK_PACKAGE_NAME } from "@patchborn/shared";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Card, Code } from "@/components/ui";

/** Public landing page for signed-out visitors; signed-in users go to their apps (M5.7). */
export default async function Home() {
  const signedIn = (await cookies()).getAll().some((c) => c.name.endsWith("session_token"));
  if (signedIn) redirect("/apps");
  return (
    <div className="space-y-12">
      <section className="space-y-4 pt-6">
        <h1 className="text-4xl font-semibold tracking-tight">
          Attacks blocked inside your app, fixed by pull request.
        </h1>
        <p className="max-w-2xl text-lg text-slate-600">
          {BRAND.name} runs inside your Node.js app and stops SQL injection, shell injection, path
          traversal and SSRF at the exact call they target. Then it opens a pull request with the
          fix and a test that replays the real attack. You review and merge.
        </p>
        <div className="flex gap-3">
          <Link href="/login" className="rounded-md bg-brand px-4 py-2 font-medium text-white">
            Sign in
          </Link>
          <Link href="/docs/quickstart" className="rounded-md border px-4 py-2 font-medium">
            Read the quickstart
          </Link>
        </div>
      </section>
      <section className="grid gap-4 md:grid-cols-3">
        <Card title="1. Install in two lines">
          <Code>{`npm install ${SDK_PACKAGE_NAME}\nnode --import ${SDK_PACKAGE_NAME}/register server.js`}</Code>
        </Card>
        <Card title="2. Attacks are blocked">
          <p className="text-sm text-slate-600">
            A real lexer checks whether user input changes the meaning of a query, command, path or
            URL. Benign input like an apostrophe in a name passes.
          </p>
        </Card>
        <Card title="3. A fix arrives as a PR">
          <p className="text-sm text-slate-600">
            The code path stays blocked by a virtual patch until your fix is deployed and the route
            has been quiet. It never merges or deploys.
          </p>
        </Card>
      </section>
      <section className="space-y-2">
        <h2 className="text-2xl font-semibold">Open source</h2>
        <p className="text-sm text-slate-600">
          {BRAND.name} is an experimental open-source project (MIT). A self-hosted install has every
          feature unlocked. It is not production-hardened; read the security model before you rely
          on it.{" "}
          <Link className="underline" href="/docs/privacy">
            What data leaves your app
          </Link>
        </p>
      </section>
    </div>
  );
}
