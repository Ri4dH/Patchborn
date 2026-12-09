import { BRAND } from "@patchborn/shared";

/** RFC 9116 security.txt (docs/09 §Compliance roadmap: responsible disclosure). */
export function GET(): Response {
  const expires = new Date(Date.now() + 180 * 86_400_000).toISOString();
  const body = [
    `Contact: mailto:security@${BRAND.domain}`,
    `Expires: ${expires}`,
    "Preferred-Languages: en",
    `Policy: https://app.${BRAND.domain}/docs/privacy`,
    "",
  ].join("\n");
  return new Response(body, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=86400",
    },
  });
}
