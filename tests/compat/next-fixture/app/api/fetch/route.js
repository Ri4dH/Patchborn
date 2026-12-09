import { guard } from "../_lib.js";

export async function POST(request) {
  const { url } = await request.json();
  return guard(async () => new Response(await (await fetch(url)).text()));
}
