import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts", "schemas/index": "src/schemas/index.ts" },
  format: ["esm", "cjs"],
  target: "node22",
  platform: "node",
  dts: true,
  sourcemap: true,
  clean: true,
});
