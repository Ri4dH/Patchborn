import { patchborn } from "@patchborn/node";

export const dynamic = "force-dynamic";
export function GET() {
  return Response.json(patchborn.status());
}
