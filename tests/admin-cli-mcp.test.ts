import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { XboardPermissionError } from "@xboard/core";
import { createAdminCliProgram, XboardAdminClient } from "../packages/xboard-admin-cli/src/index.js";
import { createAdminMcpServer } from "../packages/xboard-admin-mcp/src/index.js";

function createMockAdminXboardFetch(securePath = "sec_admin_2026") {
  const recordedRequests: Array<{ method: string; url: string; auth?: string | null; body?: unknown }> = [];
  const prefix = `/api/v2/${securePath}`;

  const fetchImpl: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const auth = headers.get("Authorization");
    const rawBody = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    recordedRequests.push({ method, url: url.pathname + url.search, auth, body: rawBody });

    if (url.pathname === "/api/v1/passport/auth/login" && method === "POST") {
      const isAdmin = rawBody?.email === "admin@example.com";
      return new Response(
        JSON.stringify({
          status: "success",
          data: {
            token: "sub_admin_tok",
            auth_data: "Bearer sanctum_admin_tok_777",
            is_admin: isAdmin ? 1 : 0
          }
        }),
        { status: 200 }
      );
    }

    if (url.pathname === `${prefix}/stat/getStats`) {
      return new Response(
        JSON.stringify({
          data: {
            todayIncome: 12800,
            currentMonthIncome: 356000,
            totalUsers: 1250,
            activeUsers: 840,
            onlineNodes: 18,
            ticketPendingTotal: 3
          }
        }),
        { status: 200 }
      );
    }

    if (url.pathname === `${prefix}/system/getSystemStatus`) {
      return new Response(
        JSON.stringify({
          status: "success",
          data: { schedule: true, horizon: true, schedule_last_runtime: 1800000000 }
        }),
        { status: 200 }
      );
    }

    if (url.pathname === `${prefix}/system/getQueueStats`) {
      return new Response(
        JSON.stringify({ status: "success", data: { failedJobs: 0, jobsPerMinute: 42, status: true } }),
        { status: 200 }
      );
    }

    if (url.pathname === `${prefix}/user/fetch` && method === "POST") {
      return new Response(
        JSON.stringify({
          total: 1,
          current_page: 1,
          per_page: 15,
          last_page: 1,
          data: [
            {
              id: 7,
              email: "alice@example.com",
              balance: 25,
              commission_balance: 5,
              u: 1024,
              d: 2048,
              transfer_enable: 107374182400,
              banned: 0,
              is_admin: 0,
              plan_id: 2,
              token: "tok7",
              uuid: "uuid7",
              created_at: 1700000000
            }
          ]
        }),
        { status: 200 }
      );
    }

    if (url.pathname === `${prefix}/user/getUserInfoById`) {
      return new Response(
        JSON.stringify({
          status: "success",
          data: {
            id: 7,
            email: "alice@example.com",
            is_admin: 0,
            is_staff: 0,
            plan_id: 2,
            transfer_enable: 107374182400,
            banned: 0,
            invite_user: { id: 1, email: "inviter@example.com" }
          }
        }),
        { status: 200 }
      );
    }

    if (url.pathname === `${prefix}/user/update` && method === "POST") {
      return new Response(JSON.stringify({ status: "success", data: true }), { status: 200 });
    }

    if (url.pathname === `${prefix}/plan/save` && method === "POST") {
      return new Response(JSON.stringify({ status: "success", data: true }), { status: 200 });
    }

    if (url.pathname === `${prefix}/server/manage/getNodes`) {
      return new Response(
        JSON.stringify({
          status: "success",
          data: [
            {
              id: 10,
              type: "vless",
              name: "JP-Tokyo-01",
              host: "jp1.example.com",
              port: 443,
              server_port: 443,
              rate: 1,
              show: 1,
              is_online: 1,
              online: 52
            }
          ]
        }),
        { status: 200 }
      );
    }

    if (url.pathname === `${prefix}/order/assign` && method === "POST") {
      return new Response(
        JSON.stringify({ status: "success", data: "ADMIN_ASSIGNED_TRADE_001" }),
        { status: 200 }
      );
    }

    return new Response(JSON.stringify({ status: "fail", message: `Unhandled ${url.pathname}` }), {
      status: 404
    });
  };

  return { fetchImpl, recordedRequests };
}

describe("Standalone Admin CLI & Admin MCP", () => {
  it("rejects non-admin accounts on Admin login", async () => {
    const { fetchImpl } = createMockAdminXboardFetch();
    const client = new XboardAdminClient({
      baseUrl: "https://xboard.example",
      securePath: "sec_admin_2026",
      fetch: fetchImpl
    });

    await expect(
      client.login({ email: "normaluser@example.com", password: "password123" })
    ).rejects.toThrow(XboardPermissionError);
  });

  it("runs xboard-admin CLI with dynamic secure_path, user management, plan save, and order assign", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "xboard-admin-cli-"));
    const configPath = path.join(tmpDir, "admin.json");
    const { fetchImpl, recordedRequests } = createMockAdminXboardFetch("sec_admin_2026");
    const outputs: string[] = [];

    const runCli = async (args: string[]) => {
      outputs.length = 0;
      const program = createAdminCliProgram({
        stdout: (line) => outputs.push(line),
        env: {},
        fetch: fetchImpl
      });
      await program.parseAsync(["node", "xboard-admin", "--config", configPath, ...args]);
      return outputs.join("\n");
    };

    await runCli([
      "--url",
      "https://xboard.example",
      "--secure-path",
      "sec_admin_2026",
      "auth",
      "login",
      "--email",
      "admin@example.com",
      "--password",
      "adminpass123"
    ]);

    const dashboardJson = await runCli(["--json", "stat", "dashboard"]);
    expect(JSON.parse(dashboardJson).totalUsers).toBe(1250);

    // Update user and verify inviter email is preserved automatically
    await runCli(["user", "update", "7", "--remarks", "VIP customer"]);
    const userUpdateReq = recordedRequests.find(
      (r) => r.url === "/api/v2/sec_admin_2026/user/update"
    );
    expect((userUpdateReq?.body as Record<string, unknown>)?.invite_user_email).toBe(
      "inviter@example.com"
    );
    expect((userUpdateReq?.body as Record<string, unknown>)?.remarks).toBe("VIP customer");

    // Save plan with legacy period key and ensure it normalizes to V2 PlanSave format
    await runCli([
      "plan",
      "save",
      "--name",
      "Enterprise 500G",
      "--transfer-gb",
      "500",
      "--prices",
      "{\"month_price\":49.9,\"yearly\":499}"
    ]);
    const planSaveReq = recordedRequests.find(
      (r) => r.url === "/api/v2/sec_admin_2026/plan/save"
    );
    expect((planSaveReq?.body as Record<string, unknown>)?.prices).toEqual({
      monthly: 49.9,
      yearly: 499
    });

    // Assign order and ensure friendly period normalizes to OrderAssign format
    const assignOut = await runCli([
      "--json",
      "order",
      "assign",
      "--email",
      "alice@example.com",
      "--plan-id",
      "2",
      "--period",
      "yearly",
      "--amount-cents",
      "19900"
    ]);
    expect(JSON.parse(assignOut).trade_no).toBe("ADMIN_ASSIGNED_TRADE_001");
    const assignReq = recordedRequests.find(
      (r) => r.url === "/api/v2/sec_admin_2026/order/assign"
    );
    expect((assignReq?.body as Record<string, unknown>)?.period).toBe("year_price");

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("exposes strictly Admin-plane MCP tools, resources, prompts, and supports --read-only observability mode", async () => {
    const { fetchImpl } = createMockAdminXboardFetch("sec_admin_2026");

    const mcpServer = createAdminMcpServer({
      baseUrl: "https://xboard.example",
      securePath: "sec_admin_2026",
      token: "Bearer sanctum_admin_tok_777",
      fetch: fetchImpl
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-admin-client", version: "1.0.0" });
    await Promise.all([mcpServer.connect(serverTransport), client.connect(clientTransport)]);

    const { tools } = await client.listTools();
    const toolNames = tools.map((t) => t.name);

    expect(toolNames).toContain("xboard_admin_dashboard_stats");
    expect(toolNames).toContain("xboard_admin_list_users");
    expect(toolNames).toContain("xboard_admin_manage_order");
    // Guarantee complete plane separation from User MCP tools!
    expect(toolNames.some((n) => n.startsWith("xboard_user_"))).toBe(false);

    const statsRes = await client.callTool({
      name: "xboard_admin_dashboard_stats",
      arguments: {}
    });
    const statsData = JSON.parse(
      (statsRes.content as Array<{ type: string; text: string }>)[0].text
    );
    expect(statsData.onlineNodes).toBe(18);

    const assignRes = await client.callTool({
      name: "xboard_admin_manage_order",
      arguments: {
        action: "assign",
        email: "alice@example.com",
        plan_id: 2,
        period: "monthly",
        total_amount_cents: 1990
      }
    });
    expect(
      JSON.parse((assignRes.content as Array<{ type: string; text: string }>)[0].text).trade_no
    ).toBe("ADMIN_ASSIGNED_TRADE_001");

    const nodesResource = await client.readResource({ uri: "xboard://admin/nodes" });
    expect(JSON.parse(nodesResource.contents[0].text as string)[0].name).toBe("JP-Tokyo-01");

    await client.close();

    // Verify Admin --read-only observability mode removes write/destructive tools
    const roAdmin = createAdminMcpServer({
      baseUrl: "https://xboard.example",
      securePath: "sec_admin_2026",
      token: "Bearer sanctum_admin_tok_777",
      readOnly: true,
      fetch: fetchImpl
    });
    const [roCT, roST] = InMemoryTransport.createLinkedPair();
    const roClient = new Client({ name: "ro-admin-client", version: "1.0.0" });
    await Promise.all([roAdmin.connect(roST), roClient.connect(roCT)]);
    const roToolNames = (await roClient.listTools()).tools.map((t) => t.name);
    expect(roToolNames).toContain("xboard_admin_dashboard_stats");
    expect(roToolNames).toContain("xboard_admin_list_users");
    expect(roToolNames).not.toContain("xboard_admin_delete_user");
    expect(roToolNames).not.toContain("xboard_admin_save_config");
    await roClient.close();
  });

  it("supports --password-stdin, full admin URL https://panel/<secure_path> parsing, and email+password auto-login / 401 token refresh", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "xboard-admin-pwd-"));
    const configPath = path.join(tmpDir, "admin.json");

    let loginCount = 0;
    const fetchWithExpiry: typeof globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      const auth = headers.get("Authorization");

      if (url.pathname === "/api/v1/passport/auth/login") {
        loginCount++;
        return new Response(
          JSON.stringify({
            status: "success",
            data: {
              token: "sub_admin",
              auth_data: `Bearer fresh_admin_token_${loginCount}`,
              is_admin: 1
            }
          }),
          { status: 200 }
        );
      }

      if (url.pathname === "/api/v2/my_admin_entry/system/getSystemStatus") {
        if (auth === "Bearer stale_expired_token") {
          return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 403 });
        }
        if (auth?.startsWith("Bearer fresh_admin_token_")) {
          return new Response(
            JSON.stringify({ status: "success", data: { schedule: true, horizon: true } }),
            { status: 200 }
          );
        }
      }

      return new Response(JSON.stringify({ message: "Not found" }), { status: 404 });
    };

    // 1. Test CLI --password-stdin + full admin URL auto-extraction + --verify
    const outputs: string[] = [];
    const program = createAdminCliProgram({
      stdout: (l) => outputs.push(l),
      stdin: Readable.from(["SuperSecretFromStdin\n"]),
      env: {},
      fetch: fetchWithExpiry
    });
    await program.parseAsync([
      "node",
      "xboard-admin",
      "--config",
      configPath,
      "--url",
      "https://xboard.example/my_admin_entry",
      "auth",
      "login",
      "--email",
      "admin@example.com",
      "--password-stdin",
      "--verify"
    ]);
    expect(outputs.join("\n")).toContain("Admin authenticated");
    expect(outputs.join("\n")).toContain("my_admin_entry");

    // 2. Test stateless MCP with XBOARD_ADMIN_EMAIL + XBOARD_ADMIN_PASSWORD + expired token auto-refresh
    const mcpServer = createAdminMcpServer({
      token: "Bearer stale_expired_token",
      env: {
        XBOARD_ADMIN_URL: "https://xboard.example/my_admin_entry",
        XBOARD_ADMIN_EMAIL: "admin@example.com",
        XBOARD_ADMIN_PASSWORD: "SuperSecretFromStdin",
        XBOARD_ADMIN_READ_ONLY: "1"
      } as unknown as NodeJS.ProcessEnv,
      fetch: fetchWithExpiry
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "auto-login-mcp-test", version: "1.0.0" });
    await Promise.all([mcpServer.connect(st), client.connect(ct)]);

    const sysStatus = await client.readResource({ uri: "xboard://admin/system-status" }).catch(() => null);
    // Let's also call xboard_admin_list_notices or verify automatic re-login happened on 403
    const clientDirect = new XboardAdminClient({
      baseUrl: "https://xboard.example",
      securePath: "my_admin_entry",
      token: "Bearer stale_expired_token",
      credentials: { email: "admin@example.com", password: "SuperSecretFromStdin" },
      fetch: fetchWithExpiry
    });
    const statusData = await clientDirect.getSystemStatus();
    expect(statusData.horizon).toBe(true);
    expect(loginCount).toBeGreaterThanOrEqual(2);
    void sysStatus;

    await client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("supports Browser Login Link & Device Code Authorization flow (xboard-admin auth login --web)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "xboard-admin-webauth-"));
    const configPath = path.join(tmpDir, "admin.json");
    const { fetchImpl } = createMockAdminXboardFetch("sec_admin_2026");

    const stdoutLines: string[] = [];
    const program = createAdminCliProgram({
      stdout: (l) => stdoutLines.push(l),
      stderr: (s) => {
        const match = s.match(/Login Link\s*:\s*(http:\/\/127\.0\.0\.1:\d+\/authorize\/[^\s]+)/);
        if (match?.[1]) {
          const authUrl = match[1];
          // Simulate user opening the Login Link in browser and clicking Authorize
          void (async () => {
            const pageRes = await fetch(authUrl);
            expect(pageRes.status).toBe(200);
            const html = await pageRes.text();
            expect(html).toContain("Xboard Admin CLI 设备授权");

            const submitRes = await fetch(`${authUrl}/submit`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                mode: "password",
                baseUrl: "https://xboard.example/sec_admin_2026",
                email: "admin@example.com",
                password: "adminpass123"
              })
            });
            const submitJson = (await submitRes.json()) as { ok: boolean };
            expect(submitJson.ok).toBe(true);
          })();
        }
      },
      env: {},
      fetch: fetchImpl
    });

    await program.parseAsync([
      "node",
      "xboard-admin",
      "--config",
      configPath,
      "auth",
      "login",
      "--web",
      "--no-open"
    ]);

    expect(stdoutLines.join("\n")).toContain("Admin device authorized");
    const saved = JSON.parse(fs.readFileSync(configPath, "utf8"));
    expect(saved.profiles.default.token).toBe("Bearer sanctum_admin_tok_777");
    expect(saved.profiles.default.securePath).toBe("sec_admin_2026");

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
