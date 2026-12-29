import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { createUserCliProgram } from "../packages/xboard-user-cli/src/index.js";
import { createUserMcpServer } from "../packages/xboard-user-mcp/src/index.js";

function createMockUserXboardFetch() {
  const recordedRequests: Array<{ method: string; url: string; auth?: string | null; body?: unknown }> = [];

  const fetchImpl: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const auth = headers.get("Authorization");
    const rawBody = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    recordedRequests.push({ method, url: url.pathname + url.search, auth, body: rawBody });

    if (url.pathname === "/api/v1/passport/auth/login" && method === "POST") {
      return new Response(
        JSON.stringify({
          status: "success",
          message: "ok",
          data: {
            token: "sub_tok_abc123",
            auth_data: "Bearer sanctum_user_tok_999",
            is_admin: 0
          }
        }),
        { status: 200 }
      );
    }

    if (url.pathname === "/api/v1/user/info") {
      return new Response(
        JSON.stringify({
          status: "success",
          data: {
            email: "alice@example.com",
            uuid: "uuid-alice-1",
            plan_id: 2,
            transfer_enable: 107374182400,
            balance: 2500,
            commission_balance: 500,
            expired_at: 1800000000,
            banned: 0,
            remind_expire: 1,
            remind_traffic: 1,
            created_at: 1700000000
          }
        }),
        { status: 200 }
      );
    }

    if (url.pathname === "/api/v1/user/getSubscribe") {
      return new Response(
        JSON.stringify({
          status: "success",
          data: {
            plan_id: 2,
            token: "sub_tok_abc123",
            u: 1073741824,
            d: 5368709120,
            transfer_enable: 107374182400,
            email: "alice@example.com",
            uuid: "uuid-alice-1",
            expired_at: 1800000000,
            reset_day: 12,
            subscribe_url: "https://xboard.example/s/sub_tok_abc123",
            plan: { id: 2, name: "Pro 100G", transfer_enable: 100 }
          }
        }),
        { status: 200 }
      );
    }

    if (url.pathname === "/api/v1/user/getStat") {
      return new Response(JSON.stringify({ status: "success", data: [0, 1, 4] }), { status: 200 });
    }

    if (url.pathname === "/api/v1/client/subscribe") {
      return new Response("proxies:\n  - name: HK-01\n    type: vless\n", {
        status: 200,
        headers: { "Content-Type": "text/yaml" }
      });
    }

    if (url.pathname === "/api/v1/user/order/save" && method === "POST") {
      return new Response(
        JSON.stringify({ status: "success", data: "202612290001" }),
        { status: 200 }
      );
    }

    if (url.pathname === "/api/v1/user/server/fetch") {
      return new Response(
        JSON.stringify({
          data: [{ id: 1, name: "HK-VLESS-01", type: "vless", rate: "1.0", is_online: 1, tags: ["HK"] }]
        }),
        { status: 200 }
      );
    }

    return new Response(JSON.stringify({ status: "fail", message: `Unhandled ${url.pathname}` }), {
      status: 404
    });
  };

  return { fetchImpl, recordedRequests };
}

describe("Standalone User CLI & User MCP", () => {
  it("runs xboard-user CLI login, account info, sub download, and order creation with isolated profile", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "xboard-user-cli-"));
    const configPath = path.join(tmpDir, "user.json");
    const { fetchImpl, recordedRequests } = createMockUserXboardFetch();
    const outputs: string[] = [];

    const runCli = async (args: string[]) => {
      outputs.length = 0;
      const program = createUserCliProgram({
        stdout: (line) => outputs.push(line),
        env: {},
        fetch: fetchImpl
      });
      await program.parseAsync(["node", "xboard-user", "--config", configPath, ...args]);
      return outputs.join("\n");
    };

    await runCli([
      "--url",
      "https://xboard.example",
      "auth",
      "login",
      "--email",
      "alice@example.com",
      "--password",
      "password123"
    ]);
    expect(fs.existsSync(configPath)).toBe(true);

    const infoJson = await runCli(["--json", "account", "info"]);
    expect(JSON.parse(infoJson).email).toBe("alice@example.com");

    const clashYaml = await runCli(["sub", "download", "--flag", "clashmeta"]);
    expect(clashYaml).toContain("proxies:");

    const orderJson = await runCli([
      "--json",
      "order",
      "create",
      "--plan-id",
      "2",
      "--period",
      "monthly",
      "--coupon",
      "NEWYEAR"
    ]);
    expect(JSON.parse(orderJson).trade_no).toBe("202612290001");

    const orderReq = recordedRequests.find((r) => r.url === "/api/v1/user/order/save");
    expect(orderReq?.body).toEqual({
      plan_id: 2,
      period: "month_price",
      coupon_code: "NEWYEAR"
    });

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("exposes strictly User-plane MCP tools, resources, prompts, and respects --read-only mode", async () => {
    const { fetchImpl } = createMockUserXboardFetch();

    const mcpServer = createUserMcpServer({
      baseUrl: "https://xboard.example",
      token: "Bearer sanctum_user_tok_999",
      subscriptionToken: "sub_tok_abc123",
      fetch: fetchImpl
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-user-client", version: "1.0.0" });
    await Promise.all([mcpServer.connect(serverTransport), client.connect(clientTransport)]);

    const { tools } = await client.listTools();
    const toolNames = tools.map((t) => t.name);

    expect(toolNames).toContain("xboard_user_account_overview");
    expect(toolNames).toContain("xboard_user_create_order");
    // Guarantee zero Admin-plane tool leakage!
    expect(toolNames.some((n) => n.startsWith("xboard_admin_"))).toBe(false);

    const overviewRes = await client.callTool({
      name: "xboard_user_account_overview",
      arguments: {}
    });
    const textContent = (overviewRes.content as Array<{ type: string; text: string }>)[0].text;
    const parsedOverview = JSON.parse(textContent);
    expect(parsedOverview.user.email).toBe("alice@example.com");
    expect(parsedOverview.counts.open_tickets).toBe(1);

    const resources = await client.listResources();
    expect(resources.resources.map((r) => r.uri)).toContain("xboard://user/subscription");

    const subResource = await client.readResource({ uri: "xboard://user/subscription" });
    expect(JSON.parse(subResource.contents[0].text as string).subscribe_url).toBe(
      "https://xboard.example/s/sub_tok_abc123"
    );

    await client.close();

    // Verify readOnly mode removes mutating tools
    const roServer = createUserMcpServer({
      baseUrl: "https://xboard.example",
      token: "Bearer sanctum_user_tok_999",
      readOnly: true,
      fetch: fetchImpl
    });
    const [roClientTransport, roServerTransport] = InMemoryTransport.createLinkedPair();
    const roClient = new Client({ name: "ro-client", version: "1.0.0" });
    await Promise.all([roServer.connect(roServerTransport), roClient.connect(roClientTransport)]);
    const roTools = (await roClient.listTools()).tools.map((t) => t.name);
    expect(roTools).toContain("xboard_user_account_overview");
    expect(roTools).not.toContain("xboard_user_create_order");
    expect(roTools).not.toContain("xboard_user_reset_security");
    await roClient.close();
  });
});
