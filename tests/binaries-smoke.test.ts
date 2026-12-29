import { execFileSync } from "node:child_process";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";
import { startUserMcpHttp } from "../packages/xboard-user-mcp/src/index.js";
import { startAdminMcpHttp } from "../packages/xboard-admin-mcp/src/index.js";

const ROOT = path.resolve(__dirname, "..");

describe("Compiled Standalone Binaries (CLI & MCP stdio/HTTP)", () => {
  it("executes compiled xboard-user and xboard-admin CLI binaries cleanly", () => {
    const userHelp = execFileSync(
      process.execPath,
      [path.join(ROOT, "packages/xboard-user-cli/dist/cli.js"), "--help"],
      { encoding: "utf8" }
    );
    expect(userHelp).toContain("xboard-user");
    expect(userHelp).toContain("sub");
    expect(userHelp).toContain("order");

    const adminHelp = execFileSync(
      process.execPath,
      [path.join(ROOT, "packages/xboard-admin-cli/dist/cli.js"), "--help"],
      { encoding: "utf8" }
    );
    expect(adminHelp).toContain("xboard-admin");
    expect(adminHelp).toContain("--secure-path");
    expect(adminHelp).toContain("traffic-reset");
  });

  it("completes real MCP JSON-RPC stdio handshake against compiled xboard-user-mcp binary", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [path.join(ROOT, "packages/xboard-user-mcp/dist/cli.js"), "--read-only"],
      env: {
        ...process.env,
        XBOARD_USER_URL: "https://user.xboard.example"
      }
    });
    const client = new Client({ name: "stdio-smoke-user", version: "1.0.0" });
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools.some((t) => t.name === "xboard_user_account_overview")).toBe(true);
    expect(tools.some((t) => t.name.startsWith("xboard_admin_"))).toBe(false);
    await client.close();
  });

  it("completes real MCP JSON-RPC stdio handshake against compiled xboard-admin-mcp binary", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [path.join(ROOT, "packages/xboard-admin-mcp/dist/cli.js"), "--read-only"],
      env: {
        ...process.env,
        XBOARD_ADMIN_URL: "https://admin.xboard.example",
        XBOARD_ADMIN_SECURE_PATH: "sec_path_12345678"
      }
    });
    const client = new Client({ name: "stdio-smoke-admin", version: "1.0.0" });
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools.some((t) => t.name === "xboard_admin_dashboard_stats")).toBe(true);
    expect(tools.some((t) => t.name.startsWith("xboard_user_"))).toBe(false);
    await client.close();
  });

  it("starts Streamable HTTP transports for both User MCP and Admin MCP", async () => {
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
