import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "tsup";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN_DIR = path.join(ROOT, "bin");

fs.mkdirSync(BIN_DIR, { recursive: true });

const targets = [
  {
    name: "xboard-user",
    entry: "packages/xboard-user-cli/src/cli.ts"
  },
  {
    name: "xboard-admin",
    entry: "packages/xboard-admin-cli/src/cli.ts"
  }
];

for (const target of targets) {
  console.log(`Bundling self-contained CLI+MCP entry: bin/${target.name} ...`);
  const tmpOutDir = path.join(BIN_DIR, `.tmp-${target.name}`);
  fs.rmSync(tmpOutDir, { recursive: true, force: true });

  await build({
    entry: { cli: path.join(ROOT, target.entry) },
    format: ["cjs"],
    target: "node20",
    platform: "node",
    splitting: false,
    dts: false,
    minify: false,
    clean: true,
    silent: true,
    noExternal: [/.*/],
    outDir: tmpOutDir
  });

  const builtFile = fs.existsSync(path.join(tmpOutDir, "cli.cjs"))
    ? path.join(tmpOutDir, "cli.cjs")
    : path.join(tmpOutDir, "cli.js");
  const rawCode = fs.readFileSync(builtFile, "utf8");
  const stripped = rawCode.replace(/^#!.*\r?\n/, "");
  const finalBinPath = path.join(BIN_DIR, target.name);

  fs.writeFileSync(finalBinPath, `#!/usr/bin/env node\n${stripped}`, {
    encoding: "utf8",
    mode: 0o755
  });
  fs.chmodSync(finalBinPath, 0o755);
  fs.rmSync(tmpOutDir, { recursive: true, force: true });

  const sizeKb = (fs.statSync(finalBinPath).size / 1024).toFixed(1);
  console.log(`  -> bin/${target.name} (${sizeKb} KB, includes built-in \`${target.name} mcp\` stdio server)`);
}
