import fs from "node:fs";
import path from "node:path";
import { Command } from "commander";
import {
  FetchLike,
  createAdminProfileStore,
  formatBytes,
  formatCents,
  formatTimestamp,
  maskSecret,
  normalizeBaseUrl,
  normalizeBearerToken,
  normalizeSecurePath,
  probeAdminUrlSettings,
  promptPassword,
  promptText,
  readStdinLine,
  renderKeyValue,
  renderTable,
  resolveAdminConfig,
  runDeviceWebAuth,
  splitAdminUrlAndSecurePath
} from "@xboard/core";
import {
  AdminFilterCondition,
  BulkUserScope,
  ServerProtocolType,
  XboardAdminClient
} from "@xboard/admin-sdk";
import { startAdminMcpHttp, startAdminMcpStdio } from "xboard-admin-mcp";

function resolveSelfExecutable(fallbackName: string): string {
  const execBase = path.basename(process.execPath).replace(/\.exe$/i, "");
  if (execBase !== "node" && execBase !== "bun") {
    return process.execPath;
  }
  return process.argv[1] ? path.resolve(process.argv[1]) : fallbackName;
}

export interface AdminCliContextOptions {
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  stdin?: NodeJS.ReadableStream;
  env?: NodeJS.ProcessEnv;
  fetch?: FetchLike;
}

interface AdminGlobalFlags {
  url?: string;
  securePath?: string;
  token?: string;
  authEmail?: string;
  authPassword?: string;
  profile?: string;
  config?: string;
  timeout?: string;
  json?: boolean;
}

function parseJsonInput<T = Record<string, unknown>>(jsonOrFile: string): T {
  const trimmed = jsonOrFile.trim();
  if (trimmed.startsWith("@")) {
    const filePath = trimmed.slice(1);
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  }
  return JSON.parse(trimmed) as T;
}

function parseCsvIds(raw: string): number[] {
  return raw
    .split(",")
    .map((x) => Number(x.trim()))
    .filter((n) => !Number.isNaN(n) && n > 0);
}

export function createAdminCliProgram(ctx: AdminCliContextOptions = {}): Command {
  const out = ctx.stdout ?? ((s: string) => process.stdout.write(`${s}\n`));
  const env = ctx.env ?? process.env;

  const program = new Command();
  program
    .name("xboard-admin")
    .description("Standalone Admin-plane CLI for Xboard V2 Admin API (cedar2025/Xboard)")
    .version("0.1.0")
    .option(
      "--url <url>",
      "Xboard base URL or full admin entry URL https://panel.com/<secure_path> (overrides XBOARD_ADMIN_URL / profile)"
    )
    .option(
      "--secure-path <path>",
      "Admin secure_path prefix for /api/v2/<secure_path>/* (overrides XBOARD_ADMIN_SECURE_PATH / profile)"
    )
    .option("--token <token>", "Admin Sanctum Bearer token (overrides XBOARD_ADMIN_TOKEN / profile)")
    .option("--auth-email <email>", "Admin login email for stateless auth (or XBOARD_ADMIN_EMAIL)")
    .option("--auth-password <password>", "Admin login password for stateless auth (or XBOARD_ADMIN_PASSWORD)")
    .option("-p, --profile <name>", "Admin profile name")
    .option("--config <path>", "Custom admin config file path")
    .option("--timeout <ms>", "HTTP request timeout in milliseconds", "30000")
    .option("--json", "Output raw JSON for automation", false);

  const getGlobals = (): AdminGlobalFlags => program.opts<AdminGlobalFlags>();

  const makeClient = (requireSecurePath = true): XboardAdminClient => {
    const g = getGlobals();
    const resolved = resolveAdminConfig(
      {
        baseUrl: g.url,
        securePath: g.securePath,
        token: g.token,
        email: g.authEmail,
        password: g.authPassword,
        profile: g.profile,
        configPath: g.config
      },
      env,
      requireSecurePath
    );
    return new XboardAdminClient({
      baseUrl: resolved.baseUrl,
      securePath: resolved.securePath || undefined,
      token: resolved.token,
      credentials: resolved.credentials,
      timeoutMs: g.timeout ? Number(g.timeout) : 30_000,
      fetch: ctx.fetch
    });
  };

  const emit = (data: unknown, humanRenderer?: () => string): void => {
    if (getGlobals().json || !humanRenderer) {
      out(JSON.stringify(data, null, 2));
      return;
    }
    out(humanRenderer());
  };

  // ==================== profile ====================
  const profileCmd = program
    .command("profile")
    .description("Manage isolated Admin-plane profiles (~/.config/xboard/admin.json)");

  profileCmd
    .command("list")
    .description("List saved admin profiles")
    .action(() => {
      const store = createAdminProfileStore(getGlobals().config, env);
      const state = store.load();
      const rows = Object.entries(state.profiles).map(([name, prof]) => ({
        active: name === state.activeProfile ? "*" : "",
        name,
        baseUrl: prof.baseUrl,
        securePath: prof.securePath,
        email: prof.email ?? "-",
        token: maskSecret(prof.token)
      }));
      emit({ activeProfile: state.activeProfile, configPath: store.filePath, profiles: state.profiles }, () =>
        renderTable(rows, [
          { header: "ACTIVE", get: (r) => r.active },
          { header: "PROFILE", get: (r) => r.name },
          { header: "URL", get: (r) => r.baseUrl },
          { header: "SECURE_PATH", get: (r) => r.securePath },
          { header: "EMAIL", get: (r) => r.email },
          { header: "TOKEN", get: (r) => r.token }
        ])
      );
    });

  profileCmd
    .command("show")
    .description("Show resolved active admin configuration")
    .action(() => {
      const g = getGlobals();
      const resolved = resolveAdminConfig(
        {
          baseUrl: g.url,
          securePath: g.securePath,
          token: g.token,
          profile: g.profile,
          configPath: g.config
        },
        env,
        false
      );
      const view = { ...resolved, token: maskSecret(resolved.token) };
      emit(view, () =>
        renderKeyValue([
          ["Profile", view.profileName],
          ["Config File", view.configPath],
          ["Base URL", view.baseUrl],
          ["Secure Path", view.securePath || "(not set)"],
          ["Email", view.email ?? "-"],
          ["Admin Token", view.token]
        ])
      );
    });

  profileCmd
    .command("set")
    .description("Create or update an admin profile directly")
    .requiredOption("--base-url <url>", "Xboard base URL")
    .requiredOption("--admin-path <securePath>", "Admin secure_path")
    .option("--name <profile>", "Profile name", "default")
    .option("--auth-token <token>", "Admin Sanctum Bearer token")
    .option("--email <email>", "Admin email label")
    .action((opts) => {
      const store = createAdminProfileStore(getGlobals().config, env);
      const existing = store.getProfile(opts.name).profile;
      store.setProfile(
        opts.name,
        {
          baseUrl: normalizeBaseUrl(opts.baseUrl),
          securePath: normalizeSecurePath(opts.adminPath),
          token: opts.authToken ? normalizeBearerToken(opts.authToken) : existing?.token,
          email: opts.email ?? existing?.email,
          updatedAt: new Date().toISOString()
        },
        true
      );
      emit({ ok: true, profile: opts.name, configPath: store.filePath }, () =>
        `Saved admin profile "${opts.name}" in ${store.filePath}`
      );
    });

  profileCmd
    .command("use <name>")
    .description("Switch active admin profile")
    .action((name: string) => {
      const store = createAdminProfileStore(getGlobals().config, env);
      store.useProfile(name);
      emit({ ok: true, activeProfile: name }, () => `Switched active admin profile to "${name}"`);
    });

  profileCmd
    .command("remove <name>")
    .description("Remove a saved admin profile")
    .action((name: string) => {
      const store = createAdminProfileStore(getGlobals().config, env);
      const removed = store.removeProfile(name);
      emit({ ok: removed, profile: name }, () =>
        removed ? `Removed admin profile "${name}"` : `Admin profile "${name}" not found`
      );
    });

  // ==================== auth ====================
  const authCmd = program.command("auth").description("Administrator authentication");

  authCmd
    .command("login")
    .description(
      "Authorize CLI via Browser Device Login Link (default), interactive TTY (--tty), --password-stdin, or flags"
    )
    .option("--web", "Use local browser login link & device code authorization (default when no password flags given)")
    .option("--no-open", "Print the login link without auto-opening system browser")
    .option("--tty", "Prompt for URL, email, and hidden password in terminal instead of browser link", false)
    .option("-e, --email <email>", "Admin email")
    .option("-w, --password <password>", "Admin password")
    .option("--password-stdin", "Read admin password from stdin", false)
    .option("--admin-path <securePath>", "Admin secure_path (can also be passed via --secure-path or inside --url)")
    .option("--verify", "Probe /api/v2/<secure_path>/system/getSystemStatus after login to confirm secure_path", false)
    .option("--no-save", "Do not persist credentials to disk")
    .action(async (opts) => {
      const g = getGlobals();
      const errOut = ctx.stderr ?? ((s: string) => process.stderr.write(`${s}\n`));
      const store = createAdminProfileStore(g.config, env);
      const { name, profile } = store.getProfile(g.profile);

      const explicitUrl = g.url || env.XBOARD_ADMIN_URL?.trim() || env.XBOARD_URL?.trim();
      const explicitPath = opts.adminPath || g.securePath || env.XBOARD_ADMIN_SECURE_PATH?.trim();

      const hasDirectSecret = Boolean(
        opts.password || g.authPassword || env.XBOARD_ADMIN_PASSWORD || opts.passwordStdin
      );
      const useWebFlow = Boolean(opts.web) || (!opts.tty && !hasDirectSecret && ctx.stdin === undefined);

      if (useWebFlow) {
        let defaultBaseUrl = profile?.baseUrl ?? "";
        let defaultSecurePath = explicitPath || profile?.securePath || "";

        if (explicitUrl) {
          const probed = await probeAdminUrlSettings(explicitUrl, ctx.fetch);
          if (probed?.securePath) {
            defaultBaseUrl = probed.baseUrl;
            defaultSecurePath = explicitPath ? normalizeSecurePath(explicitPath) : probed.securePath;
          } else {
            const split = splitAdminUrlAndSecurePath(explicitUrl, explicitPath, !explicitPath);
            defaultBaseUrl = split.baseUrl;
            defaultSecurePath = split.securePath || defaultSecurePath;
          }
        }

        const verified = await runDeviceWebAuth({
          plane: "admin",
          defaultBaseUrl,
          defaultSecurePath,
          defaultEmail: opts.email || g.authEmail || env.XBOARD_ADMIN_EMAIL || profile?.email || "",
          openBrowser: opts.open !== false && Boolean(process.stdout.isTTY),
          onReady: ({ authorizeUrl, userCode, expiresInSec }) => {
            errOut(
              [
                "",
                "=== Xboard Admin Device Authorization ===",
                `Device Code : ${userCode}`,
                `Login Link  : ${authorizeUrl}`,
                `Expires In  : ${expiresInSec}s`,
                "Open the Login Link in your browser to complete authorization...",
                ""
              ].join("\n")
            );
          },
          onVerify: async (sub) => {
            let finalBaseUrl = normalizeBaseUrl(sub.baseUrl);
            let finalSecurePath = sub.securePath ? normalizeSecurePath(sub.securePath) : "";
            if (!finalSecurePath) {
              const split = splitAdminUrlAndSecurePath(sub.baseUrl, undefined, true);
              finalBaseUrl = split.baseUrl;
              if (!split.securePath) {
                throw new Error("请填写后台安全路径 (secure_path)");
              }
              finalSecurePath = normalizeSecurePath(split.securePath);
            } else {
              const split = splitAdminUrlAndSecurePath(sub.baseUrl, finalSecurePath, false);
              finalBaseUrl = split.baseUrl;
            }

            const client = new XboardAdminClient({
              baseUrl: finalBaseUrl,
              securePath: finalSecurePath,
              timeoutMs: g.timeout ? Number(g.timeout) : 30_000,
              fetch: ctx.fetch
            });

            let finalToken: string;
            let finalEmail = sub.email;
            if (sub.mode === "token" && sub.token) {
              client.setToken(sub.token);
              await client.checkSession();
              finalToken = client.http.getToken()!;
            } else {
              const auth = await client.login({
                email: sub.email!,
                password: sub.password!
              });
              finalToken = auth.auth_data;
            }

            if (opts.verify) {
              await client.getSystemStatus();
            }

            if (opts.save !== false) {
              store.setProfile(name, {
                baseUrl: client.http.baseUrl,
                securePath: finalSecurePath,
                token: finalToken,
                email: finalEmail || profile?.email,
                updatedAt: new Date().toISOString()
              });
            }

            return {
              email: finalEmail,
              baseUrl: client.http.baseUrl,
              securePath: finalSecurePath,
              maskedToken: maskSecret(finalToken)
            };
          }
        });

        emit(
          {
            status: "authenticated",
            profile: name,
            ...verified,
            savedTo: opts.save !== false ? store.filePath : undefined
          },
          () =>
            renderKeyValue([
              ["Status", "Admin device authorized"],
              ["Profile", name],
              ["Email", verified.email ?? "-"],
              ["Base URL", verified.baseUrl],
              ["Secure Path", verified.securePath ?? "-"],
              ["Admin Token", verified.maskedToken],
              ["Config Saved", opts.save !== false ? store.filePath : "no (--no-save)"]
            ])
        );
        return;
      }

      let rawUrl = explicitUrl || profile?.baseUrl;
      let userTypedInteractiveUrl = false;
      if (!rawUrl) {
        rawUrl = await promptText("Xboard Admin URL (e.g. https://panel.example.com/<secure_path>)", {
          input: ctx.stdin
        });
        userTypedInteractiveUrl = true;
      }

      let baseUrlForLogin: string;
      let resolvedSecurePath: string | undefined;

      if (explicitPath) {
        const split = splitAdminUrlAndSecurePath(rawUrl, explicitPath, false);
        baseUrlForLogin = split.baseUrl;
        resolvedSecurePath = split.securePath;
      } else if (!explicitUrl && !userTypedInteractiveUrl && profile?.baseUrl && profile?.securePath) {
        // Re-authenticating an existing saved profile where baseUrl and securePath are already separated
        baseUrlForLogin = normalizeBaseUrl(profile.baseUrl);
        resolvedSecurePath = profile.securePath;
      } else {
        // Probe live HTML window.settings first (handles subpath deployments like https://panel.example.com/xboard/8f7a6b5c accurately)
        const probed = await probeAdminUrlSettings(rawUrl, ctx.fetch);
        if (probed?.securePath) {
          baseUrlForLogin = probed.baseUrl;
          resolvedSecurePath = probed.securePath;
        } else {
          const split = splitAdminUrlAndSecurePath(rawUrl, undefined, true);
          baseUrlForLogin = split.baseUrl;
          resolvedSecurePath = split.securePath || profile?.securePath;
        }
      }

      if (!resolvedSecurePath) {
        resolvedSecurePath = await promptText("Admin secure_path", { input: ctx.stdin });
      }
      resolvedSecurePath = normalizeSecurePath(resolvedSecurePath);

      const email =
        opts.email ||
        g.authEmail ||
        env.XBOARD_ADMIN_EMAIL?.trim() ||
        (await promptText("Admin Email", { defaultValue: profile?.email, input: ctx.stdin }));

      let password: string | undefined = opts.password || g.authPassword || env.XBOARD_ADMIN_PASSWORD;
      if (opts.passwordStdin) {
        password = await readStdinLine(ctx.stdin);
      } else if (!password) {
        password = await promptPassword("Admin Password", { input: ctx.stdin });
      }

      const client = new XboardAdminClient({
        baseUrl: baseUrlForLogin,
        securePath: resolvedSecurePath,
        timeoutMs: g.timeout ? Number(g.timeout) : 30_000,
        fetch: ctx.fetch
      });

      const auth = await client.login({ email, password });

      let systemVerified: boolean | undefined;
      if (opts.verify) {
        await client.getSystemStatus();
        systemVerified = true;
      }

      let savedTo: string | undefined;
      if (opts.save !== false) {
        store.setProfile(name, {
          baseUrl: client.http.baseUrl,
          securePath: resolvedSecurePath,
          token: auth.auth_data,
          email,
          updatedAt: new Date().toISOString()
        });
        savedTo = store.filePath;
      }
      emit(
        {
          ...auth,
          email,
          baseUrl: client.http.baseUrl,
          securePath: resolvedSecurePath,
          securePathVerified: systemVerified,
          savedTo
        },
        () =>
          renderKeyValue([
            ["Status", "Admin authenticated"],
            ["Email", email],
            ["Base URL", client.http.baseUrl],
            ["Secure Path", resolvedSecurePath],
            ["Path Verified", systemVerified !== undefined ? systemVerified : "skipped (pass --verify to probe)"],
            ["Admin Token", maskSecret(auth.auth_data)],
            ["Config Saved", savedTo ?? "no (--no-save)"]
          ])
      );
    });

  authCmd
    .command("status")
    .description("Verify current admin session and privileges")
    .action(async () => {
      const res = await makeClient(false).checkSession();
      emit(res, () =>
        renderKeyValue([
          ["Logged In", res.is_login],
          ["Is Admin", Boolean(res.is_admin)]
        ])
      );
    });

  authCmd
    .command("logout")
    .description("Clear stored admin token from active profile")
    .action(() => {
      const g = getGlobals();
      const store = createAdminProfileStore(g.config, env);
      const { name, profile } = store.getProfile(g.profile);
      if (profile) {
        store.setProfile(name, {
          baseUrl: profile.baseUrl,
          securePath: profile.securePath,
          updatedAt: new Date().toISOString()
        });
      }
      emit({ ok: true, profile: name }, () => `Cleared admin token for profile "${name}"`);
    });

  // ==================== stat ====================
  const statCmd = program.command("stat").description("Platform revenue, user, and traffic analytics");

  statCmd
    .command("overview")
    .description("Fetch executive overview (/stat/getOverride)")
    .action(async () => {
      const data = await makeClient().getStatsOverview();
      emit(data, () => renderKeyValue(Object.entries(data)));
    });

  statCmd
    .command("dashboard")
    .description("Fetch comprehensive dashboard KPIs & growth rates (/stat/getStats)")
    .action(async () => {
      const data = await makeClient().getStats();
      emit(data, () => renderKeyValue(Object.entries(data)));
    });

  statCmd
    .command("orders")
    .description("Fetch daily order & commission statistics (/stat/getOrder)")
    .option("--start-date <YYYY-MM-DD>", "Start date")
    .option("--end-date <YYYY-MM-DD>", "End date")
    .option(
      "--type <metric>",
      "Specific metric (paid_total, paid_count, commission_total, commission_count)"
    )
    .action(async (opts) => {
      const res = await makeClient().getOrderStats({
        start_date: opts.startDate,
        end_date: opts.endDate,
        type: opts.type
      });
      emit(res, () => JSON.stringify(res, null, 2));
    });

  statCmd
    .command("traffic-rank")
    .description("Get top 10 traffic ranking for nodes or users (/stat/getTrafficRank)")
    .requiredOption("--type <node|user>", "Ranking target: node or user")
    .option("--start-time <unix>", "Start unix timestamp")
    .option("--end-time <unix>", "End unix timestamp")
    .action(async (opts) => {
      const rows = await makeClient().getTrafficRank({
        type: opts.type,
        start_time: opts.startTime ? Number(opts.startTime) : undefined,
        end_time: opts.endTime ? Number(opts.endTime) : undefined
      });
      emit(rows, () =>
        renderTable(rows, [
          { header: "ID", get: (r) => String(r.id ?? "-") },
          { header: "NAME", get: (r) => String(r.name ?? "-") },
          { header: "TRAFFIC", get: (r) => formatBytes(Number(r.value ?? 0)) },
          { header: "PREVIOUS", get: (r) => formatBytes(Number(r.previousValue ?? 0)) },
          { header: "CHANGE", get: (r) => `${r.change ?? 0}%` }
        ])
      );
    });

  statCmd
    .command("server-rank-today")
    .description("Fetch today's real-time node traffic ranking")
    .action(async () => {
      const rows = await makeClient().getServerLastRank();
      emit(rows, () => JSON.stringify(rows, null, 2));
    });

  statCmd
    .command("server-rank-yesterday")
    .description("Fetch yesterday's node traffic ranking")
    .action(async () => {
      const rows = await makeClient().getServerYesterdayRank();
      emit(rows, () => JSON.stringify(rows, null, 2));
    });

  statCmd
    .command("user-traffic <userId>")
    .description("Fetch daily traffic records for a specific user")
    .option("--page <page>", "Page number", "1")
    .option("--page-size <size>", "Records per page", "10")
    .action(async (userId: string, opts) => {
      const res = await makeClient().getUserTrafficStats({
        user_id: Number(userId),
        page: Number(opts.page),
        pageSize: Number(opts.pageSize)
      });
      emit(res, () =>
        renderTable(res.data, [
          { header: "RECORD_AT", get: (r) => formatTimestamp(r.record_at as number) },
          { header: "UPLOAD", get: (r) => formatBytes(Number(r.u ?? 0)) },
          { header: "DOWNLOAD", get: (r) => formatBytes(Number(r.d ?? 0)) },
          { header: "RATE", get: (r) => String(r.server_rate ?? "-") }
        ])
      );
    });

  // ==================== system ====================
  const sysCmd = program.command("system").description("System health, Horizon queues, and admin audit logs");

  sysCmd
    .command("status")
    .description("Check scheduler and Horizon status (/system/getSystemStatus)")
    .action(async () => {
      const status = await makeClient().getSystemStatus();
      emit(status, () =>
        renderKeyValue([
          ["Scheduler Healthy", status.schedule],
          ["Horizon Running", status.horizon],
          ["Schedule Last Runtime", formatTimestamp(status.schedule_last_runtime)]
        ])
      );
    });

  sysCmd
    .command("queue-stats")
    .description("Fetch Horizon queue throughput and failed job counts")
    .action(async () => {
      const stats = await makeClient().getQueueStats();
      emit(stats, () => renderKeyValue(Object.entries(stats)));
    });

  sysCmd
    .command("queue-workload")
    .description("Fetch current Horizon queue workload breakdown")
    .action(async () => {
      const workload = await makeClient().getQueueWorkload();
      emit(workload, () => JSON.stringify(workload, null, 2));
    });

  sysCmd
    .command("queue-masters")
    .description("Fetch Horizon master supervisors")
    .action(async () => {
      const masters = await makeClient().getQueueMasters();
      emit(masters, () => JSON.stringify(masters, null, 2));
    });

  sysCmd
    .command("failed-jobs")
    .description("List failed Horizon queue jobs")
    .option("--page <page>", "Page number", "1")
    .option("--page-size <size>", "Page size (min 10)", "20")
    .action(async (opts) => {
      const jobs = await makeClient().getHorizonFailedJobs({
        current: Number(opts.page),
        page_size: Number(opts.pageSize)
      });
      emit(jobs, () => JSON.stringify(jobs, null, 2));
    });

  sysCmd
    .command("audit-logs")
    .description("Query administrator audit logs (/system/getAuditLog)")
    .option("--page <page>", "Page number", "1")
    .option("--page-size <size>", "Page size (min 10)", "20")
    .option("--action <method>", "Filter HTTP action (GET/POST)")
    .option("--admin-id <id>", "Filter by admin user ID")
    .option("--keyword <kw>", "Search keyword in URI or request_data")
    .action(async (opts) => {
      const res = await makeClient().getAuditLogs({
        current: Number(opts.page),
        page_size: Number(opts.pageSize),
        action: opts.action,
        admin_id: opts.adminId ? Number(opts.adminId) : undefined,
        keyword: opts.keyword
      });
      emit(res, () =>
        renderTable(res.data, [
          { header: "ID", get: (r) => String(r.id ?? "-") },
          { header: "ADMIN", get: (r) => String((r.admin as { email?: string })?.email ?? r.admin_id ?? "-") },
          { header: "ACTION", get: (r) => String(r.action ?? "-") },
          { header: "URI", get: (r) => String(r.uri ?? "-") },
          { header: "IP", get: (r) => String(r.ip ?? "-") },
          { header: "TIME", get: (r) => formatTimestamp(r.created_at as number) }
        ])
      );
    });

  // ==================== config & mail-template ====================
  const cfgCmd = program.command("config").description("Read and update Xboard system settings");

  cfgCmd
    .command("get [groupKey]")
    .description(
      "Fetch system config (optional group: site, safe, subscribe, invite, server, frontend, email, telegram, app, subscribe_template)"
    )
    .action(async (groupKey?: string) => {
      const data = await makeClient().getConfig(groupKey);
      emit(data, () => JSON.stringify(data, null, 2));
    });

  cfgCmd
    .command("set")
    .description("Save system configuration keys (pass --data '<json>' or --data @file.json)")
    .requiredOption("-d, --data <json>", "JSON object (or @path.json) of config keys to update")
    .action(async (opts) => {
      const payload = parseJsonInput<Record<string, unknown>>(opts.data);
      const ok = await makeClient().saveConfig(payload);
      emit({ saved: ok, keys: Object.keys(payload) }, () =>
        `Updated ${Object.keys(payload).length} config setting(s): ${Object.keys(payload).join(", ")}`
      );
    });

  cfgCmd
    .command("set-telegram-webhook")
    .description("Configure and register Telegram Bot webhook")
    .option("--bot-token <token>", "Optional Telegram bot token override")
    .action(async (opts) => {
      const res = await makeClient().setTelegramWebhook(opts.botToken);
      emit(res, () => renderKeyValue(Object.entries(res)));
    });

  cfgCmd
    .command("test-mail")
    .description("Send a test email to current admin account")
    .action(async () => {
      const res = await makeClient().testSendMail();
      emit(res, () => JSON.stringify(res, null, 2));
    });

  const mailTplCmd = program.command("mail-template").description("Manage customizable email templates");

  mailTplCmd
    .command("list")
    .description("List all mail templates (verify, notify, remindExpire, remindTraffic, mailLogin)")
    .action(async () => {
      const list = await makeClient().listMailTemplates();
      emit(list, () =>
        renderTable(list, [
          { header: "NAME", get: (t) => String(t.name ?? "-") },
          { header: "LABEL", get: (t) => String(t.label ?? "-") },
          { header: "CUSTOMIZED", get: (t) => Boolean(t.customized) },
          { header: "SUBJECT", get: (t) => String(t.subject ?? "(default)") }
        ])
      );
    });

  mailTplCmd
    .command("get <name>")
    .description("Fetch mail template content and variables")
    .action(async (name: string) => {
      const tpl = await makeClient().getMailTemplate(name);
      emit(tpl, () => JSON.stringify(tpl, null, 2));
    });

  mailTplCmd
    .command("save <name>")
    .description("Save custom subject and HTML content for a mail template")
    .requiredOption("--subject <subject>", "Email subject")
    .option("--content <html>", "HTML content string")
    .option("--content-file <path>", "Read HTML content from file")
    .action(async (name: string, opts) => {
      const content = opts.contentFile ? fs.readFileSync(opts.contentFile, "utf8") : opts.content;
      if (!content) {
        throw new Error("Provide either --content or --content-file.");
      }
      const ok = await makeClient().saveMailTemplate({
        name,
        subject: opts.subject,
        content
      });
      emit({ saved: ok, name }, () => `Saved mail template "${name}".`);
    });

  mailTplCmd
    .command("reset <name>")
    .description("Reset a mail template back to built-in default")
    .action(async (name: string) => {
      const ok = await makeClient().resetMailTemplate(name);
      emit({ reset: ok, name }, () => `Reset mail template "${name}" to default.`);
    });

  mailTplCmd
    .command("test <name>")
    .description("Send a test email using a specific template")
    .option("--email <email>", "Recipient email (defaults to admin email)")
    .action(async (name: string, opts) => {
      const ok = await makeClient().testMailTemplate({ name, email: opts.email });
      emit({ sent: ok, name }, () => `Sent test email for template "${name}".`);
    });

  // ==================== user ====================
  const userCmd = program.command("user").description("Manage Xboard users, quotas, bans, and mass operations");

  userCmd
    .command("list")
    .description("Search and paginate users")
    .option("--page <page>", "Page number", "1")
    .option("--page-size <size>", "Page size", "15")
    .option("--email <email>", "Filter by email substring or exact match")
    .option("--plan-id <id>", "Filter by plan_id")
    .option("--banned <0|1>", "Filter by banned status")
    .option("--filter <json>", "Advanced filter JSON array, e.g. '[{\"id\":\"email\",\"value\":\"eq:a@b.com\"}]'")
    .action(async (opts) => {
      const filter: AdminFilterCondition[] = opts.filter
        ? parseJsonInput<AdminFilterCondition[]>(opts.filter)
        : [];
      if (opts.email) {
        filter.push({ id: "email", value: opts.email });
      }
      if (opts.planId) {
        filter.push({ id: "plan_id", value: `eq:${opts.planId}` });
      }
      if (opts.banned !== undefined) {
        filter.push({ id: "banned", value: `eq:${opts.banned}` });
      }
      const res = await makeClient().listUsers({
        current: Number(opts.page),
        pageSize: Number(opts.pageSize),
        filter: filter.length > 0 ? filter : undefined
      });
      emit(res, () =>
        `${renderTable(res.data, [
          { header: "ID", get: (u) => u.id },
          { header: "EMAIL", get: (u) => u.email },
          { header: "PLAN", get: (u) => u.plan?.name ?? u.plan_id ?? "-" },
          { header: "USED / QUOTA", get: (u) => `${formatBytes((u.u ?? 0) + (u.d ?? 0))} / ${formatBytes(u.transfer_enable)}` },
          { header: "BALANCE", get: (u) => u.balance },
          { header: "BANNED", get: (u) => Boolean(u.banned) },
          { header: "ADMIN", get: (u) => Boolean(u.is_admin) },
          { header: "EXPIRES", get: (u) => formatTimestamp(u.expired_at) }
        ])}\n(Total: ${res.total}, Page: ${res.current_page ?? opts.page}/${res.last_page ?? "-"})`
      );
    });

  userCmd
    .command("get <id>")
    .description("Get full user record by ID")
    .action(async (id: string) => {
      const user = await makeClient().getUserById(Number(id));
      emit(user, () => JSON.stringify(user, null, 2));
    });

  userCmd
    .command("update <id>")
    .description("Update user attributes (merges flags with optional --data JSON)")
    .option("--email <email>", "New email")
    .option("--password <password>", "New password (min 8 chars)")
    .option("--plan-id <id>", "Assign plan ID")
    .option("--transfer-bytes <bytes>", "Traffic quota in bytes")
    .option("--expired-at <unix>", "Expiration unix timestamp (0 or empty for permanent)")
    .option("--balance <amount>", "Wallet balance in major currency unit (e.g. 10.5)")
    .option("--commission-balance <amount>", "Commission balance in major currency unit")
    .option("--banned <0|1>", "Ban or unban user (1 or 0)")
    .option("--is-admin <0|1>", "Grant/revoke admin role (1 or 0)")
    .option("--is-staff <0|1>", "Grant/revoke staff role (1 or 0)")
    .option("--speed-limit <mbps>", "Speed limit in Mbps")
    .option("--device-limit <count>", "Device limit")
    .option("--remarks <text>", "Admin remarks")
    .option("--invite-user-email <email>", "Inviter email (note: Xboard clears invite_user_id if omitted)")
    .option("-d, --data <json>", "Additional fields as JSON or @file.json")
    .action(async (id: string, opts) => {
      const client = makeClient();
      const extra = opts.data ? parseJsonInput<Record<string, unknown>>(opts.data) : {};
      // Preserve existing email/is_admin/is_staff/invite_user_email if not passed, because Xboard UserUpdate touches invite_user_email
      const current = await client.getUserById(Number(id));
      const inviteEmail =
        opts.inviteUserEmail !== undefined
          ? opts.inviteUserEmail
          : current.invite_user?.email;

      const ok = await client.updateUser({
        id: Number(id),
        email: opts.email ?? current.email,
        is_admin: opts.isAdmin !== undefined ? Boolean(Number(opts.isAdmin)) : Boolean(current.is_admin),
        is_staff: opts.isStaff !== undefined ? Boolean(Number(opts.isStaff)) : Boolean(current.is_staff),
        password: opts.password,
        plan_id: opts.planId !== undefined ? Number(opts.planId) : current.plan_id,
        transfer_enable:
          opts.transferBytes !== undefined ? Number(opts.transferBytes) : current.transfer_enable,
        expired_at:
          opts.expiredAt !== undefined
            ? Number(opts.expiredAt) > 0
              ? Number(opts.expiredAt)
              : null
            : current.expired_at,
        balance: opts.balance !== undefined ? Number(opts.balance) : undefined,
        commission_balance:
          opts.commissionBalance !== undefined ? Number(opts.commissionBalance) : undefined,
        banned: opts.banned !== undefined ? Boolean(Number(opts.banned)) : Boolean(current.banned),
        speed_limit: opts.speedLimit !== undefined ? Number(opts.speedLimit) : current.speed_limit,
        device_limit: opts.deviceLimit !== undefined ? Number(opts.deviceLimit) : current.device_limit,
        remarks: opts.remarks !== undefined ? opts.remarks : current.remarks,
        invite_user_email: inviteEmail,
        ...extra
      });
      emit({ updated: ok, id: Number(id) }, () => `Updated user #${id}.`);
    });

  userCmd
    .command("generate")
    .description("Generate single or batch user accounts (/user/generate)")
    .requiredOption("--email-suffix <domain>", "Email domain suffix (without @, e.g. example.com)")
    .option("--email-prefix <prefix>", "Fixed email prefix (omit for random accounts)")
    .option("--count <n>", "Number of accounts to batch generate (max 500)")
    .option("--password <password>", "Initial password (defaults to email)")
    .option("--plan-id <id>", "Initial plan ID")
    .option("--expired-at <unix>", "Expiration unix timestamp")
    .action(async (opts) => {
      const res = await makeClient().generateUsers({
        email_suffix: opts.emailSuffix,
        email_prefix: opts.emailPrefix,
        generate_count: opts.count ? Number(opts.count) : undefined,
        password: opts.password,
        plan_id: opts.planId ? Number(opts.planId) : undefined,
        expired_at: opts.expiredAt ? Number(opts.expiredAt) : undefined
      });
      emit(res, () => JSON.stringify(res, null, 2));
    });

  userCmd
    .command("ban")
    .description("Ban selected or filtered users and revoke their sessions")
    .requiredOption("--ids <csv>", "Comma-separated user IDs to ban (e.g. 12,15)")
    .action(async (opts) => {
      const userIds = parseCsvIds(opts.ids);
      const ok = await makeClient().banUsers({ scope: "selected", user_ids: userIds });
      emit({ banned: ok, user_ids: userIds }, () => `Banned user IDs: ${userIds.join(", ")}`);
    });

  userCmd
    .command("reset-secret <id>")
    .description("Reset user's UUID and subscription token")
    .action(async (id: string) => {
      const ok = await makeClient().resetUserSecret(Number(id));
      emit({ reset: ok, id: Number(id) }, () => `Reset UUID and subscription token for user #${id}.`);
    });

  userCmd
    .command("set-inviter <id>")
    .description("Set or clear a user's inviter (prevents circular references)")
    .option("--inviter-id <userId>", "Inviter user ID (omit to clear)")
    .action(async (id: string, opts) => {
      const ok = await makeClient().setInviteUser({
        id: Number(id),
        invite_user_id: opts.inviterId ? Number(opts.inviterId) : null
      });
      emit({ updated: ok, id: Number(id) }, () => `Updated inviter for user #${id}.`);
    });

  userCmd
    .command("delete <id>")
    .description("Permanently delete a user and all associated orders, tickets, and stats")
    .action(async (id: string) => {
      const ok = await makeClient().deleteUser(Number(id));
      emit({ deleted: ok, id: Number(id) }, () => `Deleted user #${id}.`);
    });

  userCmd
    .command("send-mail")
    .description("Dispatch mass notification email to selected, filtered, or all users")
    .requiredOption("--subject <subject>", "Email subject")
    .requiredOption("--content <content>", "Email text content")
    .option("--scope <selected|filtered|all>", "Recipient scope", "selected")
    .option("--ids <csv>", "Comma-separated user IDs when scope=selected")
    .option("--filter <json>", "Filter JSON array when scope=filtered")
    .action(async (opts) => {
      const ok = await makeClient().sendUserMassMail({
        subject: opts.subject,
        content: opts.content,
        scope: opts.scope as BulkUserScope,
        user_ids: opts.ids ? parseCsvIds(opts.ids) : undefined,
        filter: opts.filter ? parseJsonInput<AdminFilterCondition[]>(opts.filter) : undefined
      });
      emit({ queued: ok }, () => "Mass email job dispatched.");
    });

  userCmd
    .command("export-csv")
    .description("Export users to CSV")
    .option("--scope <selected|filtered|all>", "Export scope", "all")
    .option("--ids <csv>", "Comma-separated user IDs when scope=selected")
    .option("-o, --output <file>", "Output CSV file path")
    .action(async (opts) => {
      const csv = await makeClient().dumpUsersCsv({
        scope: opts.scope as BulkUserScope,
        user_ids: opts.ids ? parseCsvIds(opts.ids) : undefined
      });
      if (opts.output) {
        fs.writeFileSync(opts.output, csv, "utf8");
        emit({ saved: true, output: opts.output }, () => `Exported users CSV to ${opts.output}`);
      } else {
        out(csv);
      }
    });

  // ==================== plan ====================
  const planCmd = program.command("plan").description("Manage subscription plans");

  planCmd
    .command("list")
    .description("List all plans with active user counts")
    .action(async () => {
      const plans = await makeClient().listPlans();
      emit(plans, () =>
        renderTable(plans, [
          { header: "ID", get: (p) => p.id },
          { header: "NAME", get: (p) => p.name },
          { header: "GROUP", get: (p) => p.group?.name ?? p.group_id ?? "-" },
          { header: "TRAFFIC (GB)", get: (p) => p.transfer_enable },
          { header: "SHOW", get: (p) => Boolean(p.show) },
          { header: "SELL", get: (p) => Boolean(p.sell) },
          { header: "USERS (ACTIVE/ALL)", get: (p) => `${p.active_users_count ?? 0}/${p.users_count ?? 0}` }
        ])
      );
    });

  planCmd
    .command("save")
    .description("Create or update a plan")
    .option("--id <id>", "Plan ID to update (omit to create)")
    .requiredOption("--name <name>", "Plan name")
    .requiredOption("--transfer-gb <gb>", "Traffic quota in GB (integer >= 1)")
    .option("--group-id <id>", "Server group ID")
    .option("--prices <json>", "Prices JSON object, e.g. '{\"monthly\":19.9,\"yearly\":199}'")
    .option("--content <text>", "Plan description")
    .option("--speed-limit <mbps>", "Speed limit in Mbps")
    .option("--device-limit <count>", "Device limit")
    .option("--capacity-limit <count>", "Subscriber capacity limit")
    .option("--force-update", "Sync group/traffic/limits to existing subscribed users", false)
    .action(async (opts) => {
      const ok = await makeClient().savePlan({
        id: opts.id ? Number(opts.id) : undefined,
        name: opts.name,
        transfer_enable: Number(opts.transferGb),
        group_id: opts.groupId ? Number(opts.groupId) : undefined,
        prices: opts.prices ? parseJsonInput<Record<string, number>>(opts.prices) : undefined,
        content: opts.content,
        speed_limit: opts.speedLimit ? Number(opts.speedLimit) : undefined,
        device_limit: opts.deviceLimit ? Number(opts.deviceLimit) : undefined,
        capacity_limit: opts.capacityLimit ? Number(opts.capacityLimit) : undefined,
        force_update: Boolean(opts.forceUpdate)
      });
      emit({ saved: ok }, () => `Saved plan "${opts.name}".`);
    });

  planCmd
    .command("update-flags <id>")
    .description("Toggle plan visibility, renewal, or sale status")
    .option("--show <0|1>", "Show plan (0 or 1)")
    .option("--renew <0|1>", "Allow renewal (0 or 1)")
    .option("--sell <0|1>", "Allow new purchases (0 or 1)")
    .action(async (id: string, opts) => {
      const ok = await makeClient().updatePlanFlags({
        id: Number(id),
        show: opts.show !== undefined ? (Number(opts.show) as 0 | 1) : undefined,
        renew: opts.renew !== undefined ? (Number(opts.renew) as 0 | 1) : undefined,
        sell: opts.sell !== undefined ? (Number(opts.sell) as 0 | 1) : undefined
      });
      emit({ updated: ok, id: Number(id) }, () => `Updated flags for plan #${id}.`);
    });

  planCmd
    .command("delete <id>")
    .description("Delete a plan (must have no orders or users)")
    .action(async (id: string) => {
      const ok = await makeClient().deletePlan(Number(id));
      emit({ deleted: ok, id: Number(id) }, () => `Deleted plan #${id}.`);
    });

  planCmd
    .command("sort <idsCsv>")
    .description("Sort plans by comma-separated plan IDs")
    .action(async (idsCsv: string) => {
      const ids = parseCsvIds(idsCsv);
      const ok = await makeClient().sortPlans(ids);
      emit({ sorted: ok, ids }, () => `Updated plan sort order.`);
    });

  // ==================== node / server-group / server-route / machine ====================
  const nodeCmd = program.command("node").description("Manage proxy server nodes (/server/manage/*)");

  nodeCmd
    .command("list")
    .description("List all proxy nodes across protocols")
    .action(async () => {
      const nodes = await makeClient().listNodes();
      emit(nodes, () =>
        renderTable(nodes, [
          { header: "ID", get: (n) => n.id },
          { header: "TYPE", get: (n) => n.type },
          { header: "NAME", get: (n) => n.name },
          { header: "HOST:PORT", get: (n) => `${n.host}:${n.port}` },
          { header: "RATE", get: (n) => `${n.rate}x` },
          { header: "SHOW", get: (n) => Boolean(n.show) },
          { header: "ONLINE", get: (n) => `${n.online ?? 0} (${n.is_online ? "up" : "down"})` }
        ])
      );
    });

  nodeCmd
    .command("save")
    .description("Create or update a proxy node using JSON payload (--data '<json>' or --data @node.json)")
    .requiredOption("-d, --data <json>", "Node definition JSON or @file.json")
    .action(async (opts) => {
      const payload = parseJsonInput<Parameters<XboardAdminClient["saveNode"]>[0]>(opts.data);
      const ok = await makeClient().saveNode(payload);
      emit({ saved: ok }, () => `Saved node "${payload.name}" (${payload.type}).`);
    });

  nodeCmd
    .command("update <id>")
    .description("Quick-update node visibility, enabled flag, or machine binding")
    .option("--show <0|1>", "Visibility (0 or 1)")
    .option("--enabled <0|1>", "Enabled status (0 or 1)")
    .option("--machine-id <id>", "Bind machine ID (0 to unbind)")
    .action(async (id: string, opts) => {
      const ok = await makeClient().updateNode({
        id: Number(id),
        show: opts.show !== undefined ? (Number(opts.show) as 0 | 1) : undefined,
        enabled: opts.enabled !== undefined ? Boolean(Number(opts.enabled)) : undefined,
        machine_id: opts.machineId !== undefined ? (Number(opts.machineId) || null) : undefined
      });
      emit({ updated: ok, id: Number(id) }, () => `Updated node #${id}.`);
    });

  nodeCmd
    .command("copy <id>")
    .description("Duplicate an existing node")
    .action(async (id: string) => {
      const ok = await makeClient().copyNode(Number(id));
      emit({ copied: ok, id: Number(id) }, () => `Copied node #${id}.`);
    });

  nodeCmd
    .command("delete <id>")
    .description("Delete a proxy node by ID")
    .action(async (id: string) => {
      const ok = await makeClient().deleteNode(Number(id));
      emit({ deleted: ok, id: Number(id) }, () => `Deleted node #${id}.`);
    });

  nodeCmd
    .command("batch-delete <idsCsv>")
    .description("Batch delete multiple nodes by comma-separated IDs")
    .action(async (idsCsv: string) => {
      const ids = parseCsvIds(idsCsv);
      const ok = await makeClient().batchDeleteNodes(ids);
      emit({ deleted: ok, ids }, () => `Batch deleted nodes: ${ids.join(", ")}`);
    });

  nodeCmd
    .command("batch-update <idsCsv>")
    .description("Batch update show/enabled/machine_id for multiple nodes")
    .option("--show <0|1>", "Visibility (0 or 1)")
    .option("--enabled <0|1>", "Enabled status (0 or 1)")
    .option("--machine-id <id>", "Machine ID (0 to detach)")
    .action(async (idsCsv: string, opts) => {
      const ids = parseCsvIds(idsCsv);
      const ok = await makeClient().batchUpdateNodes({
        ids,
        show: opts.show !== undefined ? (Number(opts.show) as 0 | 1) : undefined,
        enabled: opts.enabled !== undefined ? Boolean(Number(opts.enabled)) : undefined,
        machine_id: opts.machineId !== undefined ? (Number(opts.machineId) || null) : undefined
      });
      emit({ updated: ok, ids }, () => `Batch updated nodes: ${ids.join(", ")}`);
    });

  nodeCmd
    .command("reset-traffic <id>")
    .description("Reset accumulated traffic counters on a node")
    .action(async (id: string) => {
      const ok = await makeClient().resetNodeTraffic(Number(id));
      emit({ reset: ok, id: Number(id) }, () => `Reset traffic counters on node #${id}.`);
    });

  nodeCmd
    .command("batch-reset-traffic <idsCsv>")
    .description("Reset accumulated traffic counters on multiple nodes")
    .action(async (idsCsv: string) => {
      const ids = parseCsvIds(idsCsv);
      const ok = await makeClient().batchResetNodeTraffic(ids);
      emit({ reset: ok, ids }, () => `Reset traffic on nodes: ${ids.join(", ")}`);
    });

  nodeCmd
    .command("generate-ech-key")
    .description("Generate an X25519 Encrypted Client Hello (ECH) key & config pair")
    .option("--public-name <domain>", "ECH public domain name", "ech.example.com")
    .action(async (opts) => {
      const pair = await makeClient().generateEchKey(opts.publicName);
      emit(pair, () => `${pair.key}\n${pair.config}`);
    });

  const groupCmd = program.command("server-group").description("Manage server permission groups");
  groupCmd
    .command("list")
    .description("List server permission groups")
    .action(async () => {
      const groups = await makeClient().listServerGroups();
      emit(groups, () =>
        renderTable(groups, [
          { header: "ID", get: (g) => g.id },
          { header: "NAME", get: (g) => g.name },
          { header: "SERVERS", get: (g) => g.server_count ?? 0 },
          { header: "USERS", get: (g) => g.users_count ?? 0 }
        ])
      );
    });

  groupCmd
    .command("save")
    .description("Create or rename a server permission group")
    .option("--id <id>", "Group ID to rename")
    .requiredOption("--name <name>", "Group name")
    .action(async (opts) => {
      const ok = await makeClient().saveServerGroup({
        id: opts.id ? Number(opts.id) : undefined,
        name: opts.name
      });
      emit({ saved: ok }, () => `Saved server group "${opts.name}".`);
    });

  groupCmd
    .command("delete <id>")
    .description("Delete an unused server permission group")
    .action(async (id: string) => {
      const ok = await makeClient().deleteServerGroup(Number(id));
      emit({ deleted: ok, id: Number(id) }, () => `Deleted server group #${id}.`);
    });

  const routeCmd = program.command("server-route").description("Manage server routing/blocking rules");
  routeCmd
    .command("list")
    .description("List server routing rules")
    .action(async () => {
      const routes = await makeClient().listServerRoutes();
      emit(routes, () =>
        renderTable(routes, [
          { header: "ID", get: (r) => r.id },
          { header: "REMARKS", get: (r) => r.remarks },
          { header: "ACTION", get: (r) => r.action },
          { header: "ACTION_VALUE", get: (r) => r.action_value ?? "-" },
          { header: "MATCHES", get: (r) => (r.match ?? []).join(", ") }
        ])
      );
    });

  routeCmd
    .command("save")
    .description("Create or update a server route rule")
    .option("--id <id>", "Route ID to update")
    .requiredOption("--remarks <remarks>", "Rule remarks")
    .requiredOption("--action <block|direct|dns|proxy>", "Route action")
    .requiredOption("--match <patternsCsv>", "Comma-separated match patterns")
    .option("--action-value <val>", "Optional action value (DNS/proxy target)")
    .action(async (opts) => {
      const ok = await makeClient().saveServerRoute({
        id: opts.id ? Number(opts.id) : undefined,
        remarks: opts.remarks,
        action: opts.action,
        match: opts.match.split(",").map((s: string) => s.trim()).filter(Boolean),
        action_value: opts.actionValue
      });
      emit({ saved: ok }, () => `Saved server route "${opts.remarks}".`);
    });

  routeCmd
    .command("delete <id>")
    .description("Delete a server route rule")
    .action(async (id: string) => {
      const ok = await makeClient().deleteServerRoute(Number(id));
      emit({ deleted: ok, id: Number(id) }, () => `Deleted server route #${id}.`);
    });

  const machineCmd = program.command("machine").description("Manage physical/host machines (/server/machine/*)");
  machineCmd
    .command("list")
    .description("List registered server machines")
    .action(async () => {
      const list = await makeClient().listMachines();
      emit(list, () =>
        renderTable(list, [
          { header: "ID", get: (m) => m.id },
          { header: "NAME", get: (m) => m.name },
          { header: "ACTIVE", get: (m) => Boolean(m.is_active) },
          { header: "NODES", get: (m) => m.servers_count ?? 0 },
          { header: "LAST_SEEN", get: (m) => formatTimestamp(m.last_seen_at) }
        ])
      );
    });

  machineCmd
    .command("save")
    .description("Create or update a host machine")
    .option("--id <id>", "Machine ID to update")
    .requiredOption("--name <name>", "Machine display name")
    .option("--notes <notes>", "Machine notes")
    .option("--active <0|1>", "Active status (1 or 0)")
    .action(async (opts) => {
      const res = await makeClient().saveMachine({
        id: opts.id ? Number(opts.id) : undefined,
        name: opts.name,
        notes: opts.notes,
        is_active: opts.active !== undefined ? Boolean(Number(opts.active)) : undefined
      });
      emit(res, () =>
        typeof res === "object" && res !== null
          ? renderKeyValue(Object.entries(res))
          : `Updated machine "${opts.name}".`
      );
    });

  machineCmd
    .command("delete <id>")
    .description("Delete a machine and detach its nodes")
    .action(async (id: string) => {
      const ok = await makeClient().deleteMachine(Number(id));
      emit({ deleted: ok, id: Number(id) }, () => `Deleted machine #${id}.`);
    });

  machineCmd
    .command("token <id>")
    .description("Fetch machine authentication token")
    .action(async (id: string) => {
      const res = await makeClient().getMachineToken(Number(id));
      emit(res, () => res.token);
    });

  machineCmd
    .command("reset-token <id>")
    .description("Rotate machine authentication token")
    .action(async (id: string) => {
      const res = await makeClient().resetMachineToken(Number(id));
      emit(res, () => `New token: ${res.token}`);
    });

  machineCmd
    .command("install-cmd <id>")
    .description("Generate one-line machine agent install command")
    .action(async (id: string) => {
      const res = await makeClient().getMachineInstallCommand(Number(id));
      emit(res, () => res.command);
    });

  machineCmd
    .command("nodes <machineId>")
    .description("List nodes attached to a machine")
    .action(async (machineId: string) => {
      const nodes = await makeClient().listMachineNodes(Number(machineId));
      emit(nodes, () => JSON.stringify(nodes, null, 2));
    });

  machineCmd
    .command("history <machineId>")
    .description("Fetch CPU/Memory/Disk/Network load history of a machine")
    .option("--limit <n>", "Max samples (10-1440)", "60")
    .option("--range-hours <h>", "Time window in hours (1-24)")
    .action(async (machineId: string, opts) => {
      const history = await makeClient().getMachineLoadHistory({
        machine_id: Number(machineId),
        limit: Number(opts.limit),
        range_hours: opts.rangeHours ? Number(opts.rangeHours) : undefined
      });
      emit(history, () => JSON.stringify(history, null, 2));
    });

  // ==================== order ====================
  const orderCmd = program.command("order").description("Manage user orders and commissions");

  orderCmd
    .command("list")
    .description("List and filter platform orders")
    .option("--page <page>", "Page number", "1")
    .option("--page-size <size>", "Page size", "15")
    .option("--trade-no <no>", "Filter by trade_no")
    .option("--status <0|1|2|3|4>", "Filter by status")
    .option("--user-id <id>", "Filter by user_id")
    .option("--commission-only", "Only list commission-bearing orders", false)
    .action(async (opts) => {
      const filter: AdminFilterCondition[] = [];
      if (opts.tradeNo) {
        filter.push({ id: "trade_no", value: opts.tradeNo });
      }
      if (opts.status !== undefined) {
        filter.push({ id: "status", value: `eq:${opts.status}` });
      }
      if (opts.userId) {
        filter.push({ id: "user_id", value: `eq:${opts.userId}` });
      }
      const res = await makeClient().listOrders({
        current: Number(opts.page),
        pageSize: Number(opts.pageSize),
        is_commission: Boolean(opts.commissionOnly) || undefined,
        filter: filter.length > 0 ? filter : undefined
      });
      emit(res, () =>
        renderTable(res.data, [
          { header: "ID", get: (o) => o.id },
          { header: "TRADE_NO", get: (o) => o.trade_no },
          { header: "USER_ID", get: (o) => o.user_id },
          { header: "PLAN", get: (o) => o.plan?.name ?? o.plan_id },
          { header: "PERIOD", get: (o) => o.period },
          { header: "AMOUNT", get: (o) => formatCents(o.total_amount) },
          { header: "STATUS", get: (o) => o.status },
          { header: "CREATED", get: (o) => formatTimestamp(o.created_at) }
        ])
      );
    });

  orderCmd
    .command("get <id>")
    .description("Fetch order details by numeric order ID")
    .action(async (id: string) => {
      const order = await makeClient().getOrderDetail(Number(id));
      emit(order, () => JSON.stringify(order, null, 2));
    });

  orderCmd
    .command("assign")
    .description("Manually assign an order to a user by email")
    .requiredOption("--email <email>", "User email")
    .requiredOption("--plan-id <id>", "Plan ID")
    .requiredOption("--period <period>", "Billing period (monthly, yearly, onetime, etc.)")
    .requiredOption("--amount-cents <cents>", "Order total amount in cents")
    .action(async (opts) => {
      const tradeNo = await makeClient().assignOrder({
        email: opts.email,
        plan_id: Number(opts.planId),
        period: opts.period,
        total_amount: Number(opts.amountCents)
      });
      emit({ trade_no: tradeNo }, () => `Assigned order! Trade No: ${tradeNo}`);
    });

  orderCmd
    .command("mark-paid <tradeNo>")
    .description("Manually mark a pending order as paid")
    .action(async (tradeNo: string) => {
      const ok = await makeClient().markOrderPaid(tradeNo);
      emit({ paid: ok, trade_no: tradeNo }, () => `Marked order ${tradeNo} as paid.`);
    });

  orderCmd
    .command("cancel <tradeNo>")
    .description("Cancel a pending order")
    .action(async (tradeNo: string) => {
      const ok = await makeClient().cancelOrder(tradeNo);
      emit({ cancelled: ok, trade_no: tradeNo }, () => `Cancelled order ${tradeNo}.`);
    });

  orderCmd
    .command("update-commission <tradeNo>")
    .description("Approve or reject commission on an order (0=pending, 1=approved, 3=invalid)")
    .requiredOption("--status <0|1|3>", "Commission status: 0, 1, or 3")
    .action(async (tradeNo: string, opts) => {
      const ok = await makeClient().updateOrder({
        trade_no: tradeNo,
        commission_status: Number(opts.status) as 0 | 1 | 3
      });
      emit({ updated: ok, trade_no: tradeNo }, () =>
        `Updated commission status on order ${tradeNo}.`
      );
    });

  // ==================== ticket ====================
  const ticketCmd = program.command("ticket").description("Triage, reply to, and close user tickets");

  ticketCmd
    .command("list")
    .description("List support tickets")
    .option("--page <page>", "Page number", "1")
    .option("--page-size <size>", "Page size", "15")
    .option("--status <0|1>", "Filter by status (0=open, 1=closed)")
    .option("--email <email>", "Filter by user email")
    .action(async (opts) => {
      const res = await makeClient().listTickets({
        current: Number(opts.page),
        pageSize: Number(opts.pageSize),
        status: opts.status !== undefined ? (Number(opts.status) as 0 | 1) : undefined,
        email: opts.email
      });
      emit(res, () =>
        renderTable(res.data, [
          { header: "ID", get: (t) => t.id },
          { header: "USER", get: (t) => t.user?.email ?? t.user_id },
          { header: "SUBJECT", get: (t) => t.subject },
          { header: "LEVEL", get: (t) => t.level },
          { header: "STATUS", get: (t) => (t.status === 0 ? "Open" : "Closed") },
          { header: "UPDATED", get: (t) => formatTimestamp(t.updated_at) }
        ])
      );
    });

  ticketCmd
    .command("get <id>")
    .description("View full ticket conversation and user info")
    .action(async (id: string) => {
      const ticket = await makeClient().getTicketDetail(Number(id));
      emit(ticket, () => JSON.stringify(ticket, null, 2));
    });

  ticketCmd
    .command("reply <id>")
    .description("Reply to a ticket as administrator")
    .requiredOption("-m, --message <message>", "Reply message")
    .action(async (id: string, opts) => {
      const ok = await makeClient().replyTicket({ id: Number(id), message: opts.message });
      emit({ replied: ok, id: Number(id) }, () => `Replied to ticket #${id}.`);
    });

  ticketCmd
    .command("close <id>")
    .description("Close a ticket")
    .action(async (id: string) => {
      const ok = await makeClient().closeTicket(Number(id));
      emit({ closed: ok, id: Number(id) }, () => `Closed ticket #${id}.`);
    });

  // ==================== notice ====================
  const noticeCmd = program.command("notice").description("Manage site announcements");

  noticeCmd
    .command("list")
    .description("List all announcements")
    .action(async () => {
      const list = await makeClient().listNotices();
      emit(list, () =>
        renderTable(list, [
          { header: "ID", get: (n) => n.id },
          { header: "TITLE", get: (n) => n.title },
          { header: "SHOW", get: (n) => Boolean(n.show) },
          { header: "UPDATED", get: (n) => formatTimestamp(n.updated_at) }
        ])
      );
    });

  noticeCmd
    .command("save")
    .description("Create or update an announcement")
    .option("--id <id>", "Notice ID to update")
    .requiredOption("--title <title>", "Announcement title")
    .requiredOption("--content <markdown>", "Announcement content")
    .option("--img-url <url>", "Cover image URL")
    .option("--tags <csv>", "Comma-separated tags")
    .option("--show <0|1>", "Show immediately (1 or 0)")
    .option("--popup <0|1>", "Popup flag (1 or 0)")
    .action(async (opts) => {
      const ok = await makeClient().saveNotice({
        id: opts.id ? Number(opts.id) : undefined,
        title: opts.title,
        content: opts.content,
        img_url: opts.imgUrl,
        tags: opts.tags ? opts.tags.split(",").map((s: string) => s.trim()) : undefined,
        show: opts.show !== undefined ? (Number(opts.show) ? 1 : 0) : undefined,
        popup: opts.popup !== undefined ? (Number(opts.popup) ? 1 : 0) : undefined
      });
      emit({ saved: ok }, () => `Saved announcement "${opts.title}".`);
    });

  noticeCmd
    .command("toggle-show <id>")
    .description("Toggle announcement visibility")
    .action(async (id: string) => {
      const ok = await makeClient().toggleNoticeShow(Number(id));
      emit({ toggled: ok, id: Number(id) }, () => `Toggled visibility for notice #${id}.`);
    });

  noticeCmd
    .command("delete <id>")
    .description("Delete an announcement")
    .action(async (id: string) => {
      const ok = await makeClient().deleteNotice(Number(id));
      emit({ deleted: ok, id: Number(id) }, () => `Deleted notice #${id}.`);
    });

  // ==================== coupon ====================
  const couponCmd = program.command("coupon").description("Manage discount coupons");

  couponCmd
    .command("list")
    .description("List coupons")
    .option("--page <page>", "Page number", "1")
    .option("--page-size <size>", "Page size", "15")
    .action(async (opts) => {
      const res = await makeClient().listCoupons({
        current: Number(opts.page),
        pageSize: Number(opts.pageSize)
      });
      emit(res, () =>
        renderTable(res.data, [
          { header: "ID", get: (c) => c.id },
          { header: "NAME", get: (c) => c.name },
          { header: "CODE", get: (c) => c.code },
          { header: "TYPE", get: (c) => (c.type === 1 ? "Fixed" : "Percent") },
          { header: "VALUE", get: (c) => (c.type === 1 ? formatCents(c.value) : `${c.value}%`) },
          { header: "SHOW", get: (c) => Boolean(c.show) },
          { header: "ENDS_AT", get: (c) => formatTimestamp(c.ended_at) }
        ])
      );
    });

  couponCmd
    .command("generate")
    .description("Create or batch-generate coupons")
    .option("--id <id>", "Coupon ID to update")
    .requiredOption("--name <name>", "Coupon name")
    .requiredOption("--type <1|2>", "1 = Fixed amount (cents), 2 = Percentage")
    .requiredOption("--value <num>", "Discount value (cents or percent)")
    .requiredOption("--started-at <unix>", "Start unix timestamp")
    .requiredOption("--ended-at <unix>", "End unix timestamp")
    .option("--code <code>", "Custom coupon code (random if omitted)")
    .option("--count <n>", "Batch generate count (returns CSV)")
    .option("--limit-use <n>", "Max total uses")
    .option("--limit-per-user <n>", "Max uses per user")
    .option("--plan-ids <csv>", "Restrict to comma-separated plan IDs")
    .action(async (opts) => {
      const res = await makeClient().generateCoupon({
        id: opts.id ? Number(opts.id) : undefined,
        name: opts.name,
        type: Number(opts.type) as 1 | 2,
        value: Number(opts.value),
        started_at: Number(opts.startedAt),
        ended_at: Number(opts.endedAt),
        code: opts.code,
        generate_count: opts.count ? Number(opts.count) : undefined,
        limit_use: opts.limitUse ? Number(opts.limitUse) : undefined,
        limit_use_with_user: opts.limitPerUser ? Number(opts.limitPerUser) : undefined,
        limit_plan_ids: opts.planIds ? parseCsvIds(opts.planIds) : undefined
      });
      emit(res, () => (typeof res === "string" ? res : `Saved coupon "${opts.name}".`));
    });

  couponCmd
    .command("toggle-show <id>")
    .description("Toggle coupon active visibility")
    .action(async (id: string) => {
      const ok = await makeClient().toggleCouponShow(Number(id));
      emit({ toggled: ok, id: Number(id) }, () => `Toggled coupon #${id}.`);
    });

  couponCmd
    .command("delete <id>")
    .description("Delete a coupon")
    .action(async (id: string) => {
      const ok = await makeClient().deleteCoupon(Number(id));
      emit({ deleted: ok, id: Number(id) }, () => `Deleted coupon #${id}.`);
    });

  // ==================== gift-card ====================
  const giftCmd = program.command("gift-card").description("Manage gift card templates, codes, and usage");

  giftCmd
    .command("templates")
    .description("List gift card templates")
    .option("--page <page>", "Page number", "1")
    .option("--per-page <size>", "Page size", "15")
    .action(async (opts) => {
      const res = await makeClient().listGiftCardTemplates({
        page: Number(opts.page),
        per_page: Number(opts.perPage)
      });
      emit(res, () => JSON.stringify(res, null, 2));
    });

  giftCmd
    .command("create-template")
    .description("Create a gift card template from JSON (--data '<json>' or @file.json)")
    .requiredOption("-d, --data <json>", "Template JSON")
    .action(async (opts) => {
      const payload = parseJsonInput<Parameters<XboardAdminClient["createGiftCardTemplate"]>[0]>(opts.data);
      const res = await makeClient().createGiftCardTemplate(payload);
      emit(res, () => `Created gift card template #${res.id} (${res.name}).`);
    });

  giftCmd
    .command("delete-template <id>")
    .description("Delete an unused gift card template")
    .action(async (id: string) => {
      const ok = await makeClient().deleteGiftCardTemplate(Number(id));
      emit({ deleted: ok, id: Number(id) }, () => `Deleted gift card template #${id}.`);
    });

  giftCmd
    .command("generate-codes")
    .description("Batch generate gift card redemption codes")
    .requiredOption("--template-id <id>", "Template ID")
    .requiredOption("--count <n>", "Number of codes (1-10000)")
    .option("--prefix <prefix>", "Uppercase alphanumeric prefix", "GC")
    .option("--expires-hours <hours>", "Expiration hours from now")
    .option("--max-usage <n>", "Max usage per code", "1")
    .action(async (opts) => {
      const res = await makeClient().generateGiftCardCodes({
        template_id: Number(opts.templateId),
        count: Number(opts.count),
        prefix: opts.prefix,
        expires_hours: opts.expiresHours ? Number(opts.expiresHours) : undefined,
        max_usage: Number(opts.maxUsage)
      });
      emit(res, () => JSON.stringify(res, null, 2));
    });

  giftCmd
    .command("codes")
    .description("List generated gift card codes")
    .option("--template-id <id>", "Filter by template_id")
    .option("--batch-id <batch>", "Filter by batch_id")
    .option("--page <page>", "Page number", "1")
    .action(async (opts) => {
      const res = await makeClient().listGiftCardCodes({
        template_id: opts.templateId ? Number(opts.templateId) : undefined,
        batch_id: opts.batchId,
        page: Number(opts.page)
      });
      emit(res, () => JSON.stringify(res, null, 2));
    });

  giftCmd
    .command("toggle-code <id>")
    .description("Enable or disable a gift card code")
    .requiredOption("--action <enable|disable>", "enable or disable")
    .action(async (id: string, opts) => {
      const res = await makeClient().toggleGiftCardCode({
        id: Number(id),
        action: opts.action
      });
      emit(res, () => JSON.stringify(res, null, 2));
    });

  giftCmd
    .command("stats")
    .description("Fetch gift card usage statistics")
    .option("--start-date <YYYY-MM-DD>", "Start date")
    .option("--end-date <YYYY-MM-DD>", "End date")
    .action(async (opts) => {
      const res = await makeClient().getGiftCardStatistics({
        start_date: opts.startDate,
        end_date: opts.endDate
      });
      emit(res, () => JSON.stringify(res, null, 2));
    });

  // ==================== knowledge ====================
  const kbCmd = program.command("knowledge").description("Manage knowledge base articles");

  kbCmd
    .command("list")
    .description("List all knowledge base articles")
    .action(async () => {
      const list = await makeClient().listKnowledge();
      emit(list, () =>
        renderTable(list, [
          { header: "ID", get: (a) => String(a.id ?? "-") },
          { header: "CATEGORY", get: (a) => String(a.category ?? "-") },
          { header: "TITLE", get: (a) => String(a.title ?? "-") },
          { header: "SHOW", get: (a) => Boolean(a.show) },
          { header: "UPDATED", get: (a) => formatTimestamp(a.updated_at as number) }
        ])
      );
    });

  kbCmd
    .command("get <id>")
    .description("Get full knowledge base article")
    .action(async (id: string) => {
      const item = await makeClient().getKnowledgeDetail(Number(id));
      emit(item, () => JSON.stringify(item, null, 2));
    });

  kbCmd
    .command("categories")
    .description("List distinct knowledge base categories")
    .action(async () => {
      const cats = await makeClient().getKnowledgeCategories();
      emit(cats, () => cats.join("\n"));
    });

  kbCmd
    .command("save")
    .description("Create or update a knowledge base article")
    .option("--id <id>", "Article ID to update")
    .requiredOption("--category <cat>", "Category name")
    .requiredOption("--language <lang>", "Language code (e.g. zh-CN, en-US)")
    .requiredOption("--title <title>", "Article title")
    .option("--body <markdown>", "Article body")
    .option("--body-file <path>", "Read article body from file")
    .option("--show <0|1>", "Show flag")
    .action(async (opts) => {
      const body = opts.bodyFile ? fs.readFileSync(opts.bodyFile, "utf8") : opts.body;
      if (!body) {
        throw new Error("Provide either --body or --body-file.");
      }
      const ok = await makeClient().saveKnowledge({
        id: opts.id ? Number(opts.id) : undefined,
        category: opts.category,
        language: opts.language,
        title: opts.title,
        body,
        show: opts.show !== undefined ? Boolean(Number(opts.show)) : undefined
      });
      emit({ saved: ok }, () => `Saved knowledge article "${opts.title}".`);
    });

  kbCmd
    .command("toggle-show <id>")
    .description("Toggle article visibility")
    .action(async (id: string) => {
      const ok = await makeClient().toggleKnowledgeShow(Number(id));
      emit({ toggled: ok, id: Number(id) }, () => `Toggled knowledge article #${id}.`);
    });

  kbCmd
    .command("delete <id>")
    .description("Delete a knowledge base article")
    .action(async (id: string) => {
      const ok = await makeClient().deleteKnowledge(Number(id));
      emit({ deleted: ok, id: Number(id) }, () => `Deleted knowledge article #${id}.`);
    });

  // ==================== payment ====================
  const payCmd = program.command("payment").description("Manage payment gateways");

  payCmd
    .command("list")
    .description("List configured payment gateways")
    .action(async () => {
      const list = await makeClient().listPayments();
      emit(list, () =>
        renderTable(list, [
          { header: "ID", get: (p) => p.id },
          { header: "NAME", get: (p) => p.name },
          { header: "DRIVER", get: (p) => p.payment },
          { header: "ENABLED", get: (p) => Boolean(p.enable) },
          { header: "NOTIFY_URL", get: (p) => p.notify_url ?? "-" }
        ])
      );
    });

  payCmd
    .command("methods")
    .description("List available payment plugin drivers")
    .action(async () => {
      const methods = await makeClient().getPaymentMethods();
      emit(methods, () => methods.join("\n"));
    });

  payCmd
    .command("form <driver>")
    .description("Inspect required configuration schema for a payment driver")
    .option("--id <id>", "Existing payment ID")
    .action(async (driver: string, opts) => {
      const form = await makeClient().getPaymentForm({
        payment: driver,
        id: opts.id ? Number(opts.id) : undefined
      });
      emit(form, () => JSON.stringify(form, null, 2));
    });

  payCmd
    .command("save")
    .description("Create or update a payment gateway (--data '<json>' or @file.json)")
    .requiredOption("-d, --data <json>", "Payment config JSON")
    .action(async (opts) => {
      const payload = parseJsonInput<Parameters<XboardAdminClient["savePayment"]>[0]>(opts.data);
      const ok = await makeClient().savePayment(payload);
      emit({ saved: ok }, () => `Saved payment gateway "${payload.name}".`);
    });

  payCmd
    .command("toggle-enable <id>")
    .description("Enable or disable a payment gateway")
    .action(async (id: string) => {
      const ok = await makeClient().togglePaymentEnable(Number(id));
      emit({ toggled: ok, id: Number(id) }, () => `Toggled payment gateway #${id}.`);
    });

  payCmd
    .command("delete <id>")
    .description("Delete a payment gateway")
    .action(async (id: string) => {
      const ok = await makeClient().deletePayment(Number(id));
      emit({ deleted: ok, id: Number(id) }, () => `Deleted payment gateway #${id}.`);
    });

  // ==================== theme & plugin ====================
  const themeCmd = program.command("theme").description("Manage frontend themes");

  themeCmd
    .command("list")
    .description("List installed themes and active theme")
    .action(async () => {
      const res = await makeClient().getThemes();
      emit(res, () => JSON.stringify(res, null, 2));
    });

  themeCmd
    .command("config <name>")
    .description("Get theme configuration")
    .action(async (name: string) => {
      const cfg = await makeClient().getThemeConfig(name);
      emit(cfg, () => JSON.stringify(cfg, null, 2));
    });

  themeCmd
    .command("save-config <name>")
    .description("Save theme configuration")
    .requiredOption("-d, --data <json>", "Config JSON or @file.json")
    .action(async (name: string, opts) => {
      const config = parseJsonInput<Record<string, unknown>>(opts.data);
      const res = await makeClient().saveThemeConfig({ name, config });
      emit(res, () => `Saved config for theme "${name}".`);
    });

  themeCmd
    .command("upload <zipFile>")
    .description("Upload a theme ZIP package")
    .action(async (zipFile: string) => {
      const ok = await makeClient().uploadThemeZip(zipFile);
      emit({ uploaded: ok }, () => `Uploaded theme package ${zipFile}.`);
    });

  themeCmd
    .command("delete <name>")
    .description("Delete an inactive theme")
    .action(async (name: string) => {
      const ok = await makeClient().deleteTheme(name);
      emit({ deleted: ok, name }, () => `Deleted theme "${name}".`);
    });

  const pluginCmd = program.command("plugin").description("Manage Xboard plugins");

  pluginCmd
    .command("list")
    .description("List available and installed plugins")
    .option("--type <type>", "Filter by plugin type (feature, payment)")
    .action(async (opts) => {
      const list = await makeClient().listPlugins(opts.type);
      emit(list, () =>
        renderTable(list, [
          { header: "CODE", get: (p) => p.code },
          { header: "NAME", get: (p) => p.name },
          { header: "VERSION", get: (p) => p.version },
          { header: "TYPE", get: (p) => p.type },
          { header: "INSTALLED", get: (p) => p.is_installed },
          { header: "ENABLED", get: (p) => p.is_enabled }
        ])
      );
    });

  for (const action of ["install", "uninstall", "enable", "disable", "upgrade", "delete"] as const) {
    pluginCmd
      .command(`${action} <code>`)
      .description(`${action[0].toUpperCase()}${action.slice(1)} plugin by code`)
      .action(async (code: string) => {
        const client = makeClient();
        const methodMap = {
          install: () => client.installPlugin(code),
          uninstall: () => client.uninstallPlugin(code),
          enable: () => client.enablePlugin(code),
          disable: () => client.disablePlugin(code),
          upgrade: () => client.upgradePlugin(code),
          delete: () => client.deletePlugin(code)
        };
        const res = await methodMap[action]();
        emit(res, () => `${action} succeeded for plugin "${code}".`);
      });
  }

  pluginCmd
    .command("config <code>")
    .description("Get plugin configuration")
    .action(async (code: string) => {
      const cfg = await makeClient().getPluginConfig(code);
      emit(cfg, () => JSON.stringify(cfg, null, 2));
    });

  pluginCmd
    .command("set-config <code>")
    .description("Update plugin configuration")
    .requiredOption("-d, --data <json>", "Plugin config JSON or @file.json")
    .action(async (code: string, opts) => {
      const config = parseJsonInput<Record<string, unknown>>(opts.data);
      const res = await makeClient().updatePluginConfig({ code, config });
      emit(res, () => `Updated configuration for plugin "${code}".`);
    });

  pluginCmd
    .command("upload <zipFile>")
    .description("Upload a plugin ZIP package")
    .action(async (zipFile: string) => {
      const res = await makeClient().uploadPluginZip(zipFile);
      emit(res, () => `Uploaded plugin package ${zipFile}.`);
    });

  // ==================== traffic-reset ====================
  const resetCmd = program
    .command("traffic-reset")
    .description("Inspect traffic reset logs and manually reset user traffic");

  resetCmd
    .command("logs")
    .description("List traffic reset history logs")
    .option("--user-id <id>", "Filter by user ID")
    .option("--user-email <email>", "Filter by user email")
    .option("--page <page>", "Page number", "1")
    .option("--per-page <size>", "Page size", "20")
    .action(async (opts) => {
      const res = await makeClient().listTrafficResetLogs({
        user_id: opts.userId ? Number(opts.userId) : undefined,
        user_email: opts.userEmail,
        page: Number(opts.page),
        per_page: Number(opts.perPage)
      });
      emit(res, () => JSON.stringify(res, null, 2));
    });

  resetCmd
    .command("stats")
    .description("Fetch traffic reset counts over recent days")
    .option("--days <days>", "Lookback window in days (1-365)", "30")
    .action(async (opts) => {
      const stats = await makeClient().getTrafficResetStats(Number(opts.days));
      emit(stats, () => renderKeyValue(Object.entries(stats)));
    });

  resetCmd
    .command("user-history <userId>")
    .description("Fetch traffic reset history for a specific user")
    .option("--limit <n>", "Max records (1-50)", "10")
    .action(async (userId: string, opts) => {
      const res = await makeClient().getUserTrafficResetHistory(
        Number(userId),
        Number(opts.limit)
      );
      emit(res, () => JSON.stringify(res, null, 2));
    });

  resetCmd
    .command("reset-user <userId>")
    .description("Manually reset a user's upload/download traffic counters")
    .option("--reason <reason>", "Optional audit reason")
    .action(async (userId: string, opts) => {
      const res = await makeClient().resetUserTraffic({
        user_id: Number(userId),
        reason: opts.reason
      });
      emit(res, () => `Traffic reset completed for user #${userId}.`);
    });

  // ==================== mcp (Built-in stdio / HTTP MCP Server) ====================
  const runAdminMcpAction = async (opts: {
    transport?: string;
    port?: string;
    host?: string;
    readOnly?: boolean;
  }) => {
    const g = getGlobals();
    const mcpOpts = {
      baseUrl: g.url,
      securePath: g.securePath,
      token: g.token,
      email: g.authEmail,
      password: g.authPassword,
      profile: g.profile,
      configPath: g.config,
      readOnly: Boolean(opts.readOnly),
      env,
      fetch: ctx.fetch
    };
    if (opts.transport === "http") {
      const port = Number(opts.port ?? 3002);
      const host = opts.host ?? "127.0.0.1";
      await startAdminMcpHttp({ ...mcpOpts, port, host });
      process.stderr.write(`xboard-admin mcp listening on http://${host}:${port}/mcp\n`);
      await new Promise(() => {});
      return;
    }
    await startAdminMcpStdio(mcpOpts);
  };

  const mcpCmd = program
    .command("mcp")
    .description("Start built-in Admin-plane MCP Server over stdio (default) or print client config")
    .option("--read-only", "Expose only read-only SRE observability tools", false)
    .option("--transport <stdio|http>", "MCP transport protocol", "stdio")
    .option("--port <port>", "HTTP port when --transport http", "3002")
    .option("--host <host>", "HTTP bind host when --transport http", "127.0.0.1")
    .action(runAdminMcpAction);

  mcpCmd
    .command("serve")
    .description("Run Admin-plane MCP Server (default over stdio)")
    .option("--read-only", "Expose only read-only SRE observability tools", false)
    .option("--transport <stdio|http>", "MCP transport protocol", "stdio")
    .option("--port <port>", "HTTP port when --transport http", "3002")
    .option("--host <host>", "HTTP bind host when --transport http", "127.0.0.1")
    .action((opts) =>
      runAdminMcpAction({
        ...mcpCmd.opts(),
        ...opts,
        readOnly: Boolean(opts.readOnly || mcpCmd.opts().readOnly)
      })
    );

  mcpCmd
    .command("config")
    .description("Print zero-Node stdio MCP client JSON config for Claude Desktop / Cursor / Antigravity")
    .option("--read-only", "Include --read-only flag in generated args", false)
    .option("--portable", "Use bare command name 'xboard-admin' instead of absolute binary path", false)
    .action((opts) => {
      const g = getGlobals();
      const args = ["mcp"];
      if (g.profile) {
        args.push("--profile", g.profile);
      }
      if (opts.readOnly || mcpCmd.opts().readOnly) {
        args.push("--read-only");
      }
      const snippet = {
        mcpServers: {
          "xboard-admin": {
            command: opts.portable ? "xboard-admin" : resolveSelfExecutable("xboard-admin"),
            args
          }
        }
      };
      out(JSON.stringify(snippet, null, 2));
    });

  return program;
}

export type { ServerProtocolType };
