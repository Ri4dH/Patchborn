import { defineConfig, type Options } from "tsup";

// Two builds share the same sources. The ESM `register` entry also installs the
// import-in-the-middle loader hook; the CJS one does not. @patchborn/shared is bundled so
// the only runtime dependencies stay require-in-the-middle and import-in-the-middle.
const common: Options = {
  target: "node22",
  platform: "node",
  sourcemap: true,
  noExternal: ["@patchborn/shared"],
  // Config-signing public keys for release builds: CONFIG_PUBLIC_KEYS='[{"kid":"k1","key":"…"}]'
  define: { __PB_CONFIG_KEYS__: JSON.stringify(process.env.CONFIG_PUBLIC_KEYS ?? "[]") },
};

export default defineConfig([
  {
    ...common,
    entry: { index: "src/index.ts", register: "src/register.esm.ts" },
    format: ["esm"],
    dts: { entry: { index: "src/index.ts" } },
    clean: true,
  },
  {
    ...common,
    entry: { index: "src/index.ts", register: "src/register.cjs.ts" },
    format: ["cjs"],
    dts: { entry: { index: "src/index.ts" } },
    clean: false,
  },
]);
