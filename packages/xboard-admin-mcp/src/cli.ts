import { startAdminMcpHttp, startAdminMcpStdio } from "./index.js";

function parseArgs(argv: string[]) {
  const opts: {
    transport: "stdio" | "http";
    port: number;
    host: string;
    baseUrl?: string;
    securePath?: string;
    token?: string;
    email?: string;
    password?: string;
    profile?: string;
    configPath?: string;
    readOnly?: boolean;
    help?: boolean;
  } = {
    transport: "stdio",
    port: Number(process.env.PORT || 3002),
    host: process.env.HOST || "127.0.0.1"
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--transport" && argv[i + 1]) {
      opts.transport = argv[++i] === "http" ? "http" : "stdio";
    } else if (arg === "--port" && argv[i + 1]) {
      opts.port = Number(argv[++i]);
    } else if (arg === "--host" && argv[i + 1]) {
      opts.host = argv[++i];
    } else if (arg === "--url" && argv[i + 1]) {
      opts.baseUrl = argv[++i];
    } else if (arg === "--secure-path" && argv[i + 1]) {
      opts.securePath = argv[++i];
    } else if (arg === "--token" && argv[i + 1]) {
      opts.token = argv[++i];
    } else if ((arg === "--email" || arg === "-e") && argv[i + 1]) {
      opts.email = argv[++i];
    } else if ((arg === "--password" || arg === "-w") && argv[i + 1]) {
      opts.password = argv[++i];
    } else if ((arg === "--profile" || arg === "-p") && argv[i + 1]) {
      opts.profile = argv[++i];
    } else if (arg === "--config" && argv[i + 1]) {
      opts.configPath = argv[++i];
    } else if (arg === "--read-only") {
      opts.readOnly = true;
    }
  }
  return opts;
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.help) {
    process.stdout.write(
      [
        "xboard-admin-mcp - Standalone Admin-plane MCP Server for Xboard V2 Admin API",
        "",
        "Usage:",
        "  xboard-admin-mcp [options]",
        "",
        "Options:",
        "  --transport <stdio|http>  MCP transport protocol (default: stdio)",
        "  --port <port>             HTTP port when --transport http (default: 3002)",
        "  --host <host>             HTTP bind host (default: 127.0.0.1)",
        "  --url <url>               Xboard base URL or https://panel.com/<secure_path> (or XBOARD_ADMIN_URL)",
        "  --secure-path <path>      Admin secure_path prefix (or XBOARD_ADMIN_SECURE_PATH)",
        "  --token <token>           Admin Bearer token (or XBOARD_ADMIN_TOKEN)",
        "  -e, --email <email>       Admin email for auto-login (or XBOARD_ADMIN_EMAIL)",
        "  -w, --password <pass>     Admin password for auto-login (or XBOARD_ADMIN_PASSWORD)",
        "  -p, --profile <name>      Admin profile name from ~/.config/xboard/admin.json",
        "  --config <path>           Custom admin config file path",
        "  --read-only               Expose only read-only observability tools (or XBOARD_ADMIN_READ_ONLY=1)",
        "  -h, --help                Show help"
      ].join("\n") + "\n"
    );
    return;
  }

  if (opts.transport === "http") {
    await startAdminMcpHttp(opts);
    process.stderr.write(
      `xboard-admin-mcp listening on http://${opts.host}:${opts.port}/mcp\n`
    );
  } else {
    await startAdminMcpStdio(opts);
  }
}

main().catch((err) => {
  process.stderr.write(`Fatal error in xboard-admin-mcp: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
