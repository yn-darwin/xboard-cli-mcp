import { execFileSync } from "node:child_process";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";
import { startUserMcpHttp } from "../packages/xboard-user-mcp/src/index.js";
import { startAdminMcpHttp } from "../packages/xboard-admin-mcp/src/index.js";

const ROOT = path.resolve(__dirname, "..");
const USER_BIN = path.join(ROOT, "bin/xboard-user");
const ADMIN_BIN = path.join(ROOT, "bin/xboard-admin");

describe("Standalone CLI Binaries & Built-in `mcp` Subcommand (stdio & HTTP)", () => {
  it("executes xboard-user and xboard-admin CLIs and prints zero-Node MCP config", () => {
    const userHelp = execFileSync(USER_BIN, ["--help"], { encoding: "utf8" });
    expect(userHelp).toContain("xboard-user");
    expect(userHelp).toContain("mcp");
    expect(userHelp).toContain("sub");

    const adminHelp = execFileSync(ADMIN_BIN, ["--help"], { encoding: "utf8" });
    expect(adminHelp).toContain("xboard-admin");
    expect(adminHelp).toContain("mcp");
    expect(adminHelp).toContain("traffic-reset");

    const adminMcpCfg = JSON.parse(
      execFileSync(ADMIN_BIN, ["mcp", "config", "--portable", "--read-only"], { encoding: "utf8" })
    );
    expect(adminMcpCfg).toEqual({
      mcpServers: {
        "xboard-admin": {
          command: "xboard-admin",
          args: ["mcp", "--read-only"]
        }
      }
    });

    const userMcpCfg = JSON.parse(
      execFileSync(USER_BIN, ["mcp", "config", "--portable"], { encoding: "utf8" })
    );
    expect(userMcpCfg).toEqual({
      mcpServers: {
        "xboard-user": {
          command: "xboard-user",
          args: ["mcp"]
        }
      }
    });
  });

  it("completes real MCP JSON-RPC stdio handshake directly via `xboard-user mcp`", async () => {
    const transport = new StdioClientTransport({
      command: USER_BIN,
      args: ["mcp", "--read-only"],
      env: {
        ...process.env,
        XBOARD_USER_URL: "https://user.xboard.example"
      }
    });
    const client = new Client({ name: "stdio-cli-user", version: "1.0.0" });
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools.some((t) => t.name === "xboard_user_account_overview")).toBe(true);
    expect(tools.some((t) => t.name.startsWith("xboard_admin_"))).toBe(false);
    await client.close();
  });

  it("completes real MCP JSON-RPC stdio handshake directly via `xboard-admin mcp`", async () => {
    const transport = new StdioClientTransport({
      command: ADMIN_BIN,
      args: ["mcp", "--read-only"],
      env: {
        ...process.env,
        XBOARD_ADMIN_URL: "https://admin.xboard.example",
        XBOARD_ADMIN_SECURE_PATH: "sec_path_12345678"
      }
    });
    const client = new Client({ name: "stdio-cli-admin", version: "1.0.0" });
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools.some((t) => t.name === "xboard_admin_dashboard_stats")).toBe(true);
    expect(tools.some((t) => t.name.startsWith("xboard_user_"))).toBe(false);
    await client.close();
  });

  it("starts Streamable HTTP transports cleanly", async () => {
    const userHttp = await startUserMcpHttp({ port: 0, host: "127.0.0.1" });
    const adminHttp = await startAdminMcpHttp({ port: 0, host: "127.0.0.1" });

    try {
      const userAddr = userHttp.address() as { port: number };
      const adminAddr = adminHttp.address() as { port: number };

      const userHealth = await fetch(`http://127.0.0.1:${userAddr.port}/healthz`).then((r) => r.json());
      const adminHealth = await fetch(`http://127.0.0.1:${adminAddr.port}/healthz`).then((r) => r.json());

      expect(userHealth).toEqual({ status: "ok", service: "xboard-user-mcp" });
      expect(adminHealth).toEqual({ status: "ok", service: "xboard-admin-mcp" });
    } finally {
      userHttp.close();
      adminHttp.close();
    }
  });
});
