import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: { index: "src/index.ts" },
    format: ["esm"],
    dts: true,
    clean: true,
    noExternal: ["@xboard/core", "@xboard/admin-sdk", "xboard-admin-mcp"]
  },
  {
    entry: { cli: "src/cli.ts" },
    format: ["esm"],
    dts: false,
    clean: false,
    banner: {
      js: "#!/usr/bin/env node"
    },
    noExternal: ["@xboard/core", "@xboard/admin-sdk", "xboard-admin-mcp"]
  }
]);
