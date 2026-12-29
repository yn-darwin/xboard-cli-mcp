import { startUserMcpHttp, startUserMcpStdio } from "./index.js";

function parseArgs(argv: string[]) {
  const opts: {
    transport: "stdio" | "http";
    port: number;
    host: string;
    baseUrl?: string;
    token?: string;
    subscriptionToken?: string;
    email?: string;
    password?: string;
    profile?: string;
    configPath?: string;
    readOnly?: boolean;
    help?: boolean;
  } = {
    transport: "stdio",
    port: Number(process.env.PORT || 3001),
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
    } else if (arg === "--token" && argv[i + 1]) {
      opts.token = argv[++i];
    } else if (arg === "--sub-token" && argv[i + 1]) {
      opts.subscriptionToken = argv[++i];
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
        "xboard-user-mcp - Standalone User-plane MCP Server for Xboard",
        "",
        "Usage:",
        "  xboard-user-mcp [options]",
        "",
        "Options:",
        "  --transport <stdio|http>  MCP transport protocol (default: stdio)",
        "  --port <port>             HTTP port when --transport http (default: 3001)",
        "  --host <host>             HTTP bind host (default: 127.0.0.1)",
        "  --url <url>               Xboard base URL (or XBOARD_USER_URL / XBOARD_URL)",
        "  --token <token>           User Bearer token (or XBOARD_USER_TOKEN)",
        "  --sub-token <token>       Subscription token (or XBOARD_USER_SUB_TOKEN)",
        "  -e, --email <email>       User email for auto-login (or XBOARD_USER_EMAIL)",
        "  -w, --password <pass>     User password for auto-login (or XBOARD_USER_PASSWORD)",
        "  -p, --profile <name>      User profile name from ~/.config/xboard/user.json",
        "  --config <path>           Custom user config file path",
        "  --read-only               Expose only read-only query tools (or XBOARD_USER_READ_ONLY=1)",
        "  -h, --help                Show help"
      ].join("\n") + "\n"
    );
    return;
  }

  if (opts.transport === "http") {
    await startUserMcpHttp(opts);
    process.stderr.write(
      `xboard-user-mcp listening on http://${opts.host}:${opts.port}/mcp\n`
    );
  } else {
    await startUserMcpStdio(opts);
  }
}

main().catch((err) => {
  process.stderr.write(`Fatal error in xboard-user-mcp: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
