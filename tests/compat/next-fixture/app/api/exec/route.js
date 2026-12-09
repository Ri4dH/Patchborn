import { exec } from "node:child_process";
import { promisify } from "node:util";
import { guard } from "../_lib.js";

export async function POST(request) {
  const { name } = await request.json();
  return guard(async () => Response.json({ out: (await promisify(exec)(`echo ${name}`)).stdout }));
}
