import fs from "node:fs";
import path from "node:path";
import { Command } from "commander";
import {
  FetchLike,
  createUserProfileStore,
  formatBytes,
  formatCents,
  formatTimestamp,
  maskSecret,
  normalizeBaseUrl,
  normalizeBearerToken,
  promptPassword,
  promptText,
  readStdinLine,
  renderKeyValue,
  renderTable,
  resolveUserConfig,
  runDeviceWebAuth
} from "@xboard/core";
import { XboardUserClient } from "@xboard/user-sdk";
import { startUserMcpHttp, startUserMcpStdio } from "xboard-user-mcp";

function resolveSelfExecutable(fallbackName: string): string {
  const execBase = path.basename(process.execPath).replace(/\.exe$/i, "");
  if (execBase !== "node" && execBase !== "bun") {
    return process.execPath;
  }
  return process.argv[1] ? path.resolve(process.argv[1]) : fallbackName;
}

export interface UserCliContextOptions {
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  stdin?: NodeJS.ReadableStream;
  env?: NodeJS.ProcessEnv;
  fetch?: FetchLike;
}

interface GlobalFlags {
  url?: string;
  token?: string;
  subToken?: string;
  authEmail?: string;
  authPassword?: string;
  profile?: string;
  config?: string;
  timeout?: string;
  json?: boolean;
}

const ORDER_STATUS_LABELS: Record<number, string> = {
  0: "Pending (0)",
  1: "Processing (1)",
  2: "Cancelled (2)",
  3: "Completed (3)",
  4: "Discounted/Merged (4)"
};

const TICKET_LEVEL_LABELS: Record<number, string> = {
  0: "Low",
  1: "Medium",
  2: "High"
};

export function createUserCliProgram(ctx: UserCliContextOptions = {}): Command {
  const out = ctx.stdout ?? ((s: string) => process.stdout.write(`${s}\n`));
  const env = ctx.env ?? process.env;

  const program = new Command();
  program
    .name("xboard-user")
    .description("Standalone User-plane CLI for Xboard (cedar2025/Xboard)")
    .version("0.1.0")
    .option("--url <url>", "Xboard panel base URL (overrides XBOARD_USER_URL / profile)")
    .option("--token <token>", "User Bearer token (overrides XBOARD_USER_TOKEN / profile)")
    .option("--sub-token <token>", "Subscription token (overrides XBOARD_USER_SUB_TOKEN / profile)")
    .option("--auth-email <email>", "User login email for stateless auth (or XBOARD_USER_EMAIL)")
    .option("--auth-password <password>", "User login password for stateless auth (or XBOARD_USER_PASSWORD)")
    .option("-p, --profile <name>", "Configuration profile name")
    .option("--config <path>", "Custom user config file path")
    .option("--timeout <ms>", "Request timeout in milliseconds", "30000")
    .option("--json", "Output raw JSON for scripting and automation", false);

  const getGlobals = (): GlobalFlags => program.opts<GlobalFlags>();

  const makeClient = (overrideUrl?: string): XboardUserClient => {
    const g = getGlobals();
    const resolved = resolveUserConfig(
      {
        baseUrl: overrideUrl ?? g.url,
        token: g.token,
        subscriptionToken: g.subToken,
        email: g.authEmail,
        password: g.authPassword,
        profile: g.profile,
        configPath: g.config
      },
      env
    );
    return new XboardUserClient({
      baseUrl: resolved.baseUrl,
      token: resolved.token,
      subscriptionToken: resolved.subscriptionToken,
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
    .description("Manage isolated User-plane configuration profiles (~/.config/xboard/user.json)");

  profileCmd
    .command("list")
    .description("List saved user profiles")
    .action(() => {
      const store = createUserProfileStore(getGlobals().config, env);
      const state = store.load();
      const rows = Object.entries(state.profiles).map(([name, prof]) => ({
        name,
        active: name === state.activeProfile ? "*" : "",
        baseUrl: prof.baseUrl,
        email: prof.email ?? "-",
        token: maskSecret(prof.token),
        updatedAt: prof.updatedAt ?? "-"
      }));
      emit({ activeProfile: state.activeProfile, configPath: store.filePath, profiles: state.profiles }, () =>
        renderTable(rows, [
          { header: "ACTIVE", get: (r) => r.active },
          { header: "PROFILE", get: (r) => r.name },
          { header: "URL", get: (r) => r.baseUrl },
          { header: "EMAIL", get: (r) => r.email },
          { header: "TOKEN", get: (r) => r.token }
        ])
      );
    });

  profileCmd
    .command("show")
    .description("Show resolved active user configuration")
    .action(() => {
      const g = getGlobals();
      const resolved = resolveUserConfig(
        {
          baseUrl: g.url,
          token: g.token,
          subscriptionToken: g.subToken,
          profile: g.profile,
          configPath: g.config
        },
        env
      );
      const safeView = {
        ...resolved,
        token: maskSecret(resolved.token),
        subscriptionToken: maskSecret(resolved.subscriptionToken)
      };
      emit(safeView, () =>
        renderKeyValue([
          ["Profile", safeView.profileName],
          ["Config File", safeView.configPath],
          ["Base URL", safeView.baseUrl],
          ["Email", safeView.email ?? "-"],
          ["Auth Token", safeView.token],
          ["Subscribe Token", safeView.subscriptionToken]
        ])
      );
    });

  profileCmd
    .command("set")
    .description("Create or update a user profile directly")
    .requiredOption("--base-url <url>", "Xboard base URL")
    .option("--name <profile>", "Profile name", "default")
    .option("--auth-token <token>", "User Sanctum Bearer token")
    .option("--subscribe-token <token>", "User subscription token")
    .option("--email <email>", "Account email label")
    .action((opts) => {
      const store = createUserProfileStore(getGlobals().config, env);
      const existing = store.getProfile(opts.name).profile;
      const profile = {
        baseUrl: normalizeBaseUrl(opts.baseUrl),
        token: opts.authToken ? normalizeBearerToken(opts.authToken) : existing?.token,
        subscriptionToken: opts.subscribeToken ?? existing?.subscriptionToken,
        email: opts.email ?? existing?.email,
        updatedAt: new Date().toISOString()
      };
      store.setProfile(opts.name, profile, true);
      emit({ ok: true, profile: opts.name, configPath: store.filePath }, () =>
        `Saved user profile "${opts.name}" in ${store.filePath}`
      );
    });

  profileCmd
    .command("use <name>")
    .description("Switch active user profile")
    .action((name: string) => {
      const store = createUserProfileStore(getGlobals().config, env);
      store.useProfile(name);
      emit({ ok: true, activeProfile: name }, () => `Switched active user profile to "${name}"`);
    });

  profileCmd
    .command("remove <name>")
    .description("Remove a saved user profile")
    .action((name: string) => {
      const store = createUserProfileStore(getGlobals().config, env);
      const removed = store.removeProfile(name);
      emit({ ok: removed, profile: name }, () =>
        removed ? `Removed user profile "${name}"` : `Profile "${name}" not found`
      );
    });

  // ==================== guest ====================
  const guestCmd = program.command("guest").description("Public unauthenticated Xboard endpoints");

  guestCmd
    .command("config")
    .description("Fetch public site configuration (/api/v1/guest/comm/config)")
    .action(async () => {
      const data = await makeClient().getGuestConfig();
      emit(data, () =>
        renderKeyValue([
          ["App URL", data.app_url ?? "-"],
          ["Description", data.app_description ?? "-"],
          ["Email Verify", data.is_email_verify ? "Required" : "No"],
          ["Invite Force", data.is_invite_force ? "Required" : "No"],
          ["Captcha", data.is_captcha ? `Enabled (${data.captcha_type ?? "default"})` : "Disabled"],
          ["TOS URL", data.tos_url ?? "-"]
        ])
      );
    });

  guestCmd
    .command("plans")
    .description("List public available plans (/api/v1/guest/plan/fetch)")
    .action(async () => {
      const plans = await makeClient().getGuestPlans();
      emit(plans, () =>
        renderTable(plans, [
          { header: "ID", get: (p) => p.id },
          { header: "NAME", get: (p) => p.name },
          { header: "TRAFFIC (GB)", get: (p) => p.transfer_enable },
          { header: "SPEED (Mbps)", get: (p) => p.speed_limit ?? "Unlimited" },
          { header: "DEVICES", get: (p) => p.device_limit ?? "Unlimited" }
        ])
      );
    });

  // ==================== auth ====================
  const authCmd = program.command("auth").description("User authentication & registration");

  authCmd
    .command("login")
    .description(
      "Authorize CLI via Browser Device Login Link (default), interactive TTY (--tty), --password-stdin, or flags"
    )
    .option("--web", "Use local browser login link & device code authorization (default when no password flags given)")
    .option("--no-open", "Print the login link without auto-opening system browser")
    .option("--tty", "Prompt for URL, email, and hidden password in terminal instead of browser link", false)
    .option("-e, --email <email>", "User email")
    .option("-w, --password <password>", "User password")
    .option("--password-stdin", "Read user password from stdin", false)
    .option("--no-save", "Do not save token to disk")
    .action(async (opts) => {
      const g = getGlobals();
      const errOut = ctx.stderr ?? ((s: string) => process.stderr.write(`${s}\n`));
      const store = createUserProfileStore(g.config, env);
      const { name, profile } = store.getProfile(g.profile);

      const explicitUrl = g.url || env.XBOARD_USER_URL?.trim() || env.XBOARD_URL?.trim();
      const hasDirectSecret = Boolean(
        opts.password || g.authPassword || env.XBOARD_USER_PASSWORD || opts.passwordStdin
      );
      const useWebFlow = Boolean(opts.web) || (!opts.tty && !hasDirectSecret && ctx.stdin === undefined);

      if (useWebFlow) {
        const verified = await runDeviceWebAuth({
          plane: "user",
          defaultBaseUrl: explicitUrl || profile?.baseUrl || "",
          defaultEmail: opts.email || g.authEmail || env.XBOARD_USER_EMAIL || profile?.email || "",
          openBrowser: opts.open !== false && Boolean(process.stdout.isTTY),
          onReady: ({ authorizeUrl, userCode, expiresInSec }) => {
            errOut(
              [
                "",
                "=== Xboard User Device Authorization ===",
                `Device Code : ${userCode}`,
                `Login Link  : ${authorizeUrl}`,
                `Expires In  : ${expiresInSec}s`,
                "Open the Login Link in your browser to complete authorization...",
                ""
              ].join("\n")
            );
          },
          onVerify: async (sub) => {
            const client = new XboardUserClient({
              baseUrl: normalizeBaseUrl(sub.baseUrl),
              timeoutMs: g.timeout ? Number(g.timeout) : 30_000,
              fetch: ctx.fetch
            });

            let finalToken: string;
            let subToken: string | undefined;
            if (sub.mode === "token" && sub.token) {
              client.setToken(sub.token);
              await client.checkLogin();
              finalToken = client.http.getToken()!;
              const subInfo = await client.getSubscribe().catch(() => undefined);
              subToken = subInfo?.token;
            } else {
              const auth = await client.login({
                email: sub.email!,
                password: sub.password!
              });
              finalToken = auth.auth_data;
              subToken = auth.token;
            }

            if (opts.save !== false) {
              store.setProfile(name, {
                baseUrl: client.http.baseUrl,
                token: finalToken,
                subscriptionToken: subToken,
                email: sub.email || profile?.email,
                updatedAt: new Date().toISOString()
              });
            }

            return {
              email: sub.email,
              baseUrl: client.http.baseUrl,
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
              ["Status", "User device authorized"],
              ["Profile", name],
              ["Email", verified.email ?? "-"],
              ["Base URL", verified.baseUrl],
              ["Auth Token", verified.maskedToken],
              ["Config Saved", opts.save !== false ? store.filePath : "no (--no-save)"]
            ])
        );
        return;
      }

      let rawUrl = explicitUrl || profile?.baseUrl;
      if (!rawUrl) {
        rawUrl = await promptText("Xboard Panel URL (e.g. https://panel.example.com)", {
          input: ctx.stdin
        });
      }

      const email =
        opts.email ||
        g.authEmail ||
        env.XBOARD_USER_EMAIL?.trim() ||
        (await promptText("Email", { defaultValue: profile?.email, input: ctx.stdin }));

      let password: string | undefined = opts.password || g.authPassword || env.XBOARD_USER_PASSWORD;
      if (opts.passwordStdin) {
        password = await readStdinLine(ctx.stdin);
      } else if (!password) {
        password = await promptPassword("Password", { input: ctx.stdin });
      }

      const client = new XboardUserClient({
        baseUrl: normalizeBaseUrl(rawUrl),
        timeoutMs: g.timeout ? Number(g.timeout) : 30_000,
        fetch: ctx.fetch
      });

      const auth = await client.login({ email, password });
      let savedPath: string | undefined;
      if (opts.save !== false) {
        store.setProfile(
          name,
          {
            baseUrl: client.http.baseUrl,
            token: auth.auth_data,
            subscriptionToken: auth.token,
            email,
            updatedAt: new Date().toISOString()
          },
          profile ? false : true
        );
        savedPath = store.filePath;
      }
      emit({ ...auth, email, savedTo: savedPath }, () =>
        renderKeyValue([
          ["Status", "Logged in"],
          ["Email", email],
          ["Base URL", client.http.baseUrl],
          ["Auth Token", maskSecret(auth.auth_data)],
          ["Sub Token", maskSecret(auth.token)],
          ["Config Saved", savedPath ?? "no (--no-save)"]
        ])
      );
    });

  authCmd
    .command("register")
    .description("Register a new user account")
    .requiredOption("-e, --email <email>", "User email")
    .requiredOption("-w, --password <password>", "User password (min 8 chars)")
    .option("--invite-code <code>", "Invitation code")
    .option("--email-code <code>", "6-digit email verification code")
    .option("--no-save", "Do not save token to disk")
    .action(async (opts) => {
      const g = getGlobals();
      const client = makeClient();
      const auth = await client.register({
        email: opts.email,
        password: opts.password,
        invite_code: opts.inviteCode,
        email_code: opts.emailCode
      });
      if (opts.save !== false) {
        const store = createUserProfileStore(g.config, env);
        const { name } = store.getProfile(g.profile);
        store.setProfile(name, {
          baseUrl: client.http.baseUrl,
          token: auth.auth_data,
          subscriptionToken: auth.token,
          email: opts.email,
          updatedAt: new Date().toISOString()
        });
      }
      emit(auth, () => `Registered and logged in as ${opts.email}`);
    });

  authCmd
    .command("send-email-code")
    .description("Send 6-digit email verification code")
    .requiredOption("-e, --email <email>", "Target email address")
    .action(async (opts) => {
      const ok = await makeClient().sendEmailVerify({ email: opts.email });
      emit({ sent: ok, email: opts.email }, () => `Verification code sent to ${opts.email}`);
    });

  authCmd
    .command("forget-password")
    .description("Reset forgotten password with email verification code")
    .requiredOption("-e, --email <email>", "Account email")
    .requiredOption("-c, --email-code <code>", "6-digit email verification code")
    .requiredOption("-w, --password <password>", "New password (min 8 chars)")
    .action(async (opts) => {
      const ok = await makeClient().forgetPassword({
        email: opts.email,
        email_code: opts.emailCode,
        password: opts.password
      });
      emit({ reset: ok }, () => "Password has been reset successfully.");
    });

  authCmd
    .command("mail-link")
    .description("Request magic login email link")
    .requiredOption("-e, --email <email>", "Account email")
    .option("--redirect <path>", "Redirect target after login")
    .action(async (opts) => {
      const res = await makeClient().loginWithMailLink({
        email: opts.email,
        redirect: opts.redirect
      });
      emit({ sent: res }, () => `Login link sent to ${opts.email}`);
    });

  authCmd
    .command("status")
    .description("Verify current user token status (/api/v1/user/checkLogin)")
    .action(async () => {
      const status = await makeClient().checkLogin();
      emit(status, () =>
        renderKeyValue([
          ["Logged In", status.is_login],
          ["Is Admin Flag", Boolean(status.is_admin)]
        ])
      );
    });

  authCmd
    .command("logout")
    .description("Clear stored token from the active user profile")
    .action(() => {
      const g = getGlobals();
      const store = createUserProfileStore(g.config, env);
      const { name, profile } = store.getProfile(g.profile);
      if (profile) {
        store.setProfile(name, {
          baseUrl: profile.baseUrl,
          updatedAt: new Date().toISOString()
        });
      }
      emit({ ok: true, profile: name }, () => `Cleared stored credentials for profile "${name}"`);
    });

  // ==================== account ====================
  const accountCmd = program.command("account").description("Manage user profile, security, sessions & balance");

  accountCmd
    .command("info")
    .description("Get current user account details (/api/v1/user/info)")
    .action(async () => {
      const info = await makeClient().getUserInfo();
      emit(info, () =>
        renderKeyValue([
          ["Email", info.email],
          ["UUID", info.uuid],
          ["Plan ID", info.plan_id ?? "None"],
          ["Traffic Quota", formatBytes(info.transfer_enable)],
          ["Balance", formatCents(info.balance)],
          ["Commission Balance", formatCents(info.commission_balance)],
          ["Expires At", formatTimestamp(info.expired_at)],
          ["Banned", Boolean(info.banned)],
          ["Remind Expire", Boolean(info.remind_expire)],
          ["Remind Traffic", Boolean(info.remind_traffic)],
          ["Telegram ID", info.telegram_id ?? "Unbound"]
        ])
      );
    });

  accountCmd
    .command("stat")
    .description("Get pending orders, open tickets, and invited users count (/api/v1/user/getStat)")
    .action(async () => {
      const [pendingOrders, openTickets, invitedUsers] = await makeClient().getUserStat();
      const payload = { pendingOrders, openTickets, invitedUsers };
      emit(payload, () =>
        renderKeyValue([
          ["Pending Orders", pendingOrders],
          ["Open Tickets", openTickets],
          ["Invited Users", invitedUsers]
        ])
      );
    });

  accountCmd
    .command("update")
    .description("Update expiration and traffic reminder preferences")
    .option("--remind-expire <0|1>", "Enable expiration email reminder (0 or 1)")
    .option("--remind-traffic <0|1>", "Enable traffic threshold reminder (0 or 1)")
    .action(async (opts) => {
      const ok = await makeClient().updateUserSettings({
        remind_expire: opts.remindExpire !== undefined ? (Number(opts.remindExpire) ? 1 : 0) : undefined,
        remind_traffic: opts.remindTraffic !== undefined ? (Number(opts.remindTraffic) ? 1 : 0) : undefined
      });
      emit({ updated: ok }, () => "Account reminder settings updated.");
    });

  accountCmd
    .command("change-password")
    .description("Change account password")
    .requiredOption("--old-password <password>", "Current password")
    .requiredOption("--new-password <password>", "New password (min 8 chars)")
    .action(async (opts) => {
      const ok = await makeClient().changePassword({
        old_password: opts.oldPassword,
        new_password: opts.newPassword
      });
      emit({ changed: ok }, () => "Password updated successfully.");
    });

  accountCmd
    .command("reset-security")
    .description("Reset UUID and subscription token (/api/v1/user/resetSecurity)")
    .action(async () => {
      const newSubUrl = await makeClient().resetSecurity();
      emit({ subscribe_url: newSubUrl }, () => `Security credentials reset. New Subscribe URL:\n${newSubUrl}`);
    });

  accountCmd
    .command("transfer")
    .description("Transfer commission balance into wallet balance")
    .requiredOption("--amount-cents <cents>", "Amount in cents (integer >= 1, e.g. 1000 = 10.00)")
    .action(async (opts) => {
      const cents = Number(opts.amountCents);
      const ok = await makeClient().transferCommission(cents);
      emit({ transferred: ok, amount_cents: cents }, () =>
        `Transferred ${formatCents(cents)} from commission balance to wallet balance.`
      );
    });

  accountCmd
    .command("quick-login-url")
    .description("Generate a one-time quick login URL")
    .option("--redirect <path>", "Target page after quick login")
    .action(async (opts) => {
      const url = await makeClient().getQuickLoginUrl(opts.redirect);
      emit({ url }, () => url);
    });

  accountCmd
    .command("sessions")
    .description("List active Sanctum login sessions")
    .action(async () => {
      const sessions = await makeClient().getActiveSessions();
      emit(sessions, () =>
        renderTable(sessions, [
          { header: "ID", get: (s) => s.id },
          { header: "DEVICE/NAME", get: (s) => s.name },
          { header: "LAST USED", get: (s) => s.last_used_at ?? "-" },
          { header: "EXPIRES AT", get: (s) => s.expires_at ?? "-" }
        ])
      );
    });

  accountCmd
    .command("revoke-session <sessionId>")
    .description("Revoke an active session by ID")
    .action(async (sessionId: string) => {
      const ok = await makeClient().removeActiveSession(sessionId);
      emit({ revoked: ok, session_id: sessionId }, () => `Revoked session ${sessionId}.`);
    });

  accountCmd
    .command("comm-config")
    .description("Get currency, Telegram & commission rules (/api/v1/user/comm/config)")
    .action(async () => {
      const cfg = await makeClient().getCommConfig();
      emit(cfg, () =>
        renderKeyValue([
          ["Currency", `${cfg.currency} (${cfg.currency_symbol})`],
          ["Telegram Enabled", Boolean(cfg.is_telegram)],
          ["Telegram Group", cfg.telegram_discuss_link ?? "-"],
          ["Withdraw Closed", Boolean(cfg.withdraw_close)],
          ["Withdraw Methods", (cfg.withdraw_methods ?? []).join(", ")]
        ])
      );
    });

  accountCmd
    .command("telegram-bot")
    .description("Get official Telegram bot username")
    .action(async () => {
      const bot = await makeClient().getTelegramBotInfo();
      emit(bot, () => `Telegram Bot: @${bot.username}`);
    });

  // ==================== sub (Subscription & Client Config) ====================
  const subCmd = program.command("sub").description("Inspect subscription quota and download proxy client configs");

  subCmd
    .command("info")
    .description("Show current subscription quota, usage, reset day, and subscribe URL")
    .action(async () => {
      const sub = await makeClient().getSubscribe();
      const used = (sub.u ?? 0) + (sub.d ?? 0);
      const remaining = Math.max(0, (sub.transfer_enable ?? 0) - used);
      emit(sub, () =>
        renderKeyValue([
          ["Plan", sub.plan?.name ?? (sub.plan_id ? `#${sub.plan_id}` : "None")],
          ["Upload", formatBytes(sub.u)],
          ["Download", formatBytes(sub.d)],
          ["Used / Total", `${formatBytes(used)} / ${formatBytes(sub.transfer_enable)}`],
          ["Remaining", formatBytes(remaining)],
          ["Expires At", formatTimestamp(sub.expired_at)],
          ["Days Until Reset", sub.reset_day ?? "-"],
          ["Speed Limit", sub.speed_limit ? `${sub.speed_limit} Mbps` : "Unlimited"],
          ["Device Limit", sub.device_limit ?? "Unlimited"],
          ["Subscribe URL", sub.subscribe_url]
        ])
      );
    });

  subCmd
    .command("download")
    .description("Download client subscription profile (clash, sing-box, surge, v2ray, etc.)")
    .option("-f, --flag <client>", "Client flag (e.g. clashmeta, clash, sing-box, surge, stash, surfboard, v2ray)")
    .option("--types <protocols>", "Filter protocol types (e.g. vless,hysteria,trojan,all)")
    .option("--filter <keywords>", "Filter node keywords separated by | or ,")
    .option("-o, --output <file>", "Write downloaded config to file instead of stdout")
    .action(async (opts) => {
      const content = await makeClient().downloadSubscription({
        flag: opts.flag,
        types: opts.types,
        filter: opts.filter
      });
      if (opts.output) {
        fs.writeFileSync(opts.output, content, "utf8");
        emit({ saved: true, output: opts.output, bytes: Buffer.byteLength(content) }, () =>
          `Saved subscription (${Buffer.byteLength(content)} bytes) to ${opts.output}`
        );
      } else if (getGlobals().json) {
        out(JSON.stringify({ flag: opts.flag ?? "general", content }, null, 2));
      } else {
        out(content);
      }
    });

  subCmd
    .command("app-version")
    .description("Fetch client app versions & download URLs")
    .action(async () => {
      const ver = await makeClient().getClientAppVersion();
      emit(ver, () => renderKeyValue(Object.entries(ver)));
    });

  // ==================== plan & coupon ====================
  const planCmd = program.command("plan").description("Browse available subscription plans");

  planCmd
    .command("list")
    .description("List available plans for current user")
    .action(async () => {
      const plans = await makeClient().listPlans();
      emit(plans, () =>
        renderTable(plans, [
          { header: "ID", get: (p) => p.id },
          { header: "NAME", get: (p) => p.name },
          { header: "TRAFFIC (GB)", get: (p) => p.transfer_enable },
          { header: "MONTHLY", get: (p) => (p.month_price ? formatCents(p.month_price) : "-") },
          { header: "YEARLY", get: (p) => (p.year_price ? formatCents(p.year_price) : "-") },
          { header: "ONETIME", get: (p) => (p.onetime_price ? formatCents(p.onetime_price) : "-") }
        ])
      );
    });

  planCmd
    .command("get <id>")
    .description("Get details of a specific plan")
    .action(async (id: string) => {
      const plan = await makeClient().getPlan(Number(id));
      emit(plan, () =>
        renderKeyValue([
          ["ID", plan.id],
          ["Name", plan.name],
          ["Traffic (GB)", plan.transfer_enable],
          ["Speed Limit", plan.speed_limit ?? "Unlimited"],
          ["Device Limit", plan.device_limit ?? "Unlimited"],
          ["Prices", plan.prices ?? {}],
          ["Description", plan.content ?? "-"]
        ])
      );
    });

  const couponCmd = program.command("coupon").description("Validate discount coupons");
  couponCmd
    .command("check <code>")
    .description("Validate a coupon code against an optional plan and period")
    .option("--plan-id <id>", "Plan ID")
    .option("--period <period>", "Subscription period (e.g. monthly, yearly)")
    .action(async (code: string, opts) => {
      const coupon = await makeClient().checkCoupon({
        code,
        plan_id: opts.planId ? Number(opts.planId) : undefined,
        period: opts.period
      });
      emit(coupon, () => renderKeyValue(Object.entries(coupon)));
    });

  // ==================== order ====================
  const orderCmd = program.command("order").description("Create, checkout, inspect, and cancel orders");

  orderCmd
    .command("list")
    .description("List your orders")
    .option("--status <0|1|2|3>", "Filter by status (0=pending,1=processing,2=cancelled,3=completed)")
    .action(async (opts) => {
      const status = opts.status !== undefined ? (Number(opts.status) as 0 | 1 | 2 | 3) : undefined;
      const orders = await makeClient().listOrders(status);
      emit(orders, () =>
        renderTable(orders, [
          { header: "TRADE_NO", get: (o) => o.trade_no },
          { header: "PLAN", get: (o) => o.plan?.name ?? o.plan_id },
          { header: "PERIOD", get: (o) => o.period },
          { header: "AMOUNT", get: (o) => formatCents(o.total_amount) },
          { header: "STATUS", get: (o) => ORDER_STATUS_LABELS[o.status] ?? o.status },
          { header: "CREATED_AT", get: (o) => formatTimestamp(o.created_at) }
        ])
      );
    });

  orderCmd
    .command("get <tradeNo>")
    .description("Get detailed order information")
    .action(async (tradeNo: string) => {
      const order = await makeClient().getOrderDetail(tradeNo);
      emit(order, () =>
        renderKeyValue([
          ["Trade No", order.trade_no],
          ["Plan", order.plan?.name ?? order.plan_id],
          ["Period", order.period],
          ["Total Amount", formatCents(order.total_amount)],
          ["Balance Deducted", formatCents(order.balance_amount)],
          ["Discount Amount", formatCents(order.discount_amount)],
          ["Status", ORDER_STATUS_LABELS[order.status] ?? order.status],
          ["Created At", formatTimestamp(order.created_at)],
          ["Paid At", formatTimestamp(order.paid_at)]
        ])
      );
    });

  orderCmd
    .command("create")
    .description("Create a new subscription order")
    .requiredOption("--plan-id <id>", "Target plan ID")
    .requiredOption(
      "--period <period>",
      "Billing period (monthly, quarterly, half_yearly, yearly, two_yearly, three_yearly, onetime, reset_traffic)"
    )
    .option("--coupon <code>", "Optional coupon code")
    .action(async (opts) => {
      const tradeNo = await makeClient().createOrder({
        plan_id: Number(opts.planId),
        period: opts.period,
        coupon_code: opts.coupon
      });
      emit({ trade_no: tradeNo }, () => `Order created! Trade No: ${tradeNo}`);
    });

  orderCmd
    .command("checkout <tradeNo>")
    .description("Checkout an unpaid order with a payment method ID")
    .option("-m, --method <paymentId>", "Payment method ID (omit for 0-amount/free balance orders)")
    .option("--stripe-token <token>", "Stripe token when required")
    .action(async (tradeNo: string, opts) => {
      const res = await makeClient().checkoutOrder({
        trade_no: tradeNo,
        method: opts.method !== undefined ? Number(opts.method) : undefined,
        token: opts.stripeToken
      });
      emit(res, () =>
        renderKeyValue([
          ["Trade No", tradeNo],
          ["Response Type", res.type],
          ["Payment Payload / URL", res.data]
        ])
      );
    });

  orderCmd
    .command("status <tradeNo>")
    .description("Check payment status code of an order")
    .action(async (tradeNo: string) => {
      const status = await makeClient().checkOrderStatus(tradeNo);
      emit({ trade_no: tradeNo, status, label: ORDER_STATUS_LABELS[status] ?? String(status) }, () =>
        `Order ${tradeNo}: ${ORDER_STATUS_LABELS[status] ?? status}`
      );
    });

  orderCmd
    .command("cancel <tradeNo>")
    .description("Cancel a pending unpaid order")
    .action(async (tradeNo: string) => {
      const ok = await makeClient().cancelOrder(tradeNo);
      emit({ cancelled: ok, trade_no: tradeNo }, () => `Cancelled order ${tradeNo}.`);
    });

  orderCmd
    .command("payment-methods")
    .description("List enabled payment methods")
    .action(async () => {
      const methods = await makeClient().getPaymentMethods();
      emit(methods, () =>
        renderTable(methods, [
          { header: "ID", get: (m) => m.id },
          { header: "NAME", get: (m) => m.name },
          { header: "GATEWAY", get: (m) => m.payment },
          { header: "FIXED FEE", get: (m) => (m.handling_fee_fixed ? formatCents(m.handling_fee_fixed) : "-") },
          { header: "PERCENT FEE", get: (m) => (m.handling_fee_percent ? `${m.handling_fee_percent}%` : "-") }
        ])
      );
    });

  // ==================== server ====================
  const serverCmd = program.command("server").description("View available proxy nodes");
  serverCmd
    .command("list")
    .description("List available nodes for your subscription")
    .action(async () => {
      const servers = await makeClient().listServers();
      emit(servers, () =>
        renderTable(servers, [
          { header: "ID", get: (s) => s.id },
          { header: "NAME", get: (s) => s.name },
          { header: "TYPE", get: (s) => s.type },
          { header: "RATE", get: (s) => `${s.rate}x` },
          { header: "ONLINE", get: (s) => (s.is_online ? "Online" : "Offline") },
          { header: "TAGS", get: (s) => (s.tags ?? []).join(",") || "-" }
        ])
      );
    });

  // ==================== notice ====================
  const noticeCmd = program.command("notice").description("Read site announcements");
  noticeCmd
    .command("list")
    .description("List site announcements")
    .option("--page <page>", "Page number", "1")
    .action(async (opts) => {
      const res = await makeClient().listNotices(Number(opts.page));
      emit(res, () =>
        renderTable(res.data, [
          { header: "ID", get: (n) => n.id },
          { header: "TITLE", get: (n) => n.title },
          { header: "TAGS", get: (n) => (n.tags ?? []).join(",") || "-" },
          { header: "CREATED", get: (n) => formatTimestamp(n.created_at) }
        ])
      );
    });

  // ==================== ticket ====================
  const ticketCmd = program.command("ticket").description("Support tickets & commission withdrawal");

  ticketCmd
    .command("list")
    .description("List support tickets")
    .action(async () => {
      const tickets = await makeClient().listTickets();
      emit(tickets, () =>
        renderTable(tickets, [
          { header: "ID", get: (t) => t.id },
          { header: "SUBJECT", get: (t) => t.subject },
          { header: "LEVEL", get: (t) => TICKET_LEVEL_LABELS[t.level] ?? t.level },
          { header: "STATUS", get: (t) => (t.status === 0 ? "Open" : "Closed") },
          { header: "UPDATED", get: (t) => formatTimestamp(t.updated_at) }
        ])
      );
    });

  ticketCmd
    .command("get <id>")
    .description("Get ticket thread messages")
    .action(async (id: string) => {
      const ticket = await makeClient().getTicketDetail(Number(id));
      emit(ticket, () => {
        const header = renderKeyValue([
          ["Ticket ID", ticket.id],
          ["Subject", ticket.subject],
          ["Level", TICKET_LEVEL_LABELS[ticket.level] ?? ticket.level],
          ["Status", ticket.status === 0 ? "Open" : "Closed"]
        ]);
        const msgs = (ticket.message ?? [])
          .map(
            (m) =>
              `[${formatTimestamp(m.created_at)}] ${m.is_me ? "Me" : "Support"}:\n  ${m.message}`
          )
          .join("\n\n");
        return `${header}\n\n${msgs || "(no messages)"}`;
      });
    });

  ticketCmd
    .command("create")
    .description("Open a new support ticket")
    .requiredOption("-s, --subject <subject>", "Ticket subject")
    .requiredOption("-m, --message <message>", "Initial message")
    .option("-l, --level <0|1|2>", "Urgency level: 0=low, 1=medium, 2=high", "1")
    .action(async (opts) => {
      const ok = await makeClient().createTicket({
        subject: opts.subject,
        level: Number(opts.level) as 0 | 1 | 2,
        message: opts.message
      });
      emit({ created: ok }, () => "Support ticket created.");
    });

  ticketCmd
    .command("reply <id>")
    .description("Reply to an open support ticket")
    .requiredOption("-m, --message <message>", "Reply text")
    .action(async (id: string, opts) => {
      const ok = await makeClient().replyTicket({ id: Number(id), message: opts.message });
      emit({ replied: ok, id: Number(id) }, () => `Replied to ticket #${id}.`);
    });

  ticketCmd
    .command("close <id>")
    .description("Close a support ticket")
    .action(async (id: string) => {
      const ok = await makeClient().closeTicket(Number(id));
      emit({ closed: ok, id: Number(id) }, () => `Closed ticket #${id}.`);
    });

  ticketCmd
    .command("withdraw")
    .description("Open a commission withdrawal ticket")
    .requiredOption("--method <method>", "Withdrawal method (from account comm-config)")
    .requiredOption("--account <account>", "Payout account identifier")
    .action(async (opts) => {
      const ok = await makeClient().withdrawCommission({
        withdraw_method: opts.method,
        withdraw_account: opts.account
      });
      emit({ submitted: ok }, () => "Commission withdrawal ticket submitted.");
    });

  // ==================== invite ====================
  const inviteCmd = program.command("invite").description("Manage referral codes and commissions");

  inviteCmd
    .command("summary")
    .description("View referral codes and commission statistics")
    .action(async () => {
      const summary = await makeClient().getInviteSummary();
      const [registered, earned, pending, rate, available] = summary.stat;
      emit(summary, () => {
        const statsText = renderKeyValue([
          ["Invited Users", registered],
          ["Commission Rate", `${rate}%`],
          ["Available Commission", formatCents(available)],
          ["Pending Commission", formatCents(pending)],
          ["Total Earned", formatCents(earned)]
        ]);
        const codesText = renderTable(summary.codes, [
          { header: "CODE", get: (c) => c.code },
          { header: "PV", get: (c) => c.pv },
          { header: "CREATED", get: (c) => formatTimestamp(c.created_at) }
        ]);
        return `${statsText}\n\nInvite Codes:\n${codesText}`;
      });
    });

  inviteCmd
    .command("create-code")
    .description("Generate a new referral invite code")
    .action(async () => {
      const ok = await makeClient().createInviteCode();
      emit({ created: ok }, () => "Generated a new invite code.");
    });

  inviteCmd
    .command("commissions")
    .description("List referral commission payout records")
    .option("--page <page>", "Page number", "1")
    .option("--page-size <size>", "Records per page (min 10)", "10")
    .action(async (opts) => {
      const res = await makeClient().listCommissionDetails({
        current: Number(opts.page),
        page_size: Number(opts.pageSize)
      });
      emit(res, () =>
        renderTable(res.data, [
          { header: "ID", get: (i) => i.id },
          { header: "TRADE_NO", get: (i) => i.trade_no },
          { header: "ORDER AMOUNT", get: (i) => formatCents(i.order_amount) },
          { header: "COMMISSION", get: (i) => formatCents(i.get_amount) },
          { header: "TIME", get: (i) => formatTimestamp(i.created_at) }
        ])
      );
    });

  // ==================== gift-card ====================
  const giftCmd = program.command("gift-card").description("Check and redeem gift cards");

  giftCmd
    .command("check <code>")
    .description("Preview gift card rewards and eligibility")
    .action(async (code: string) => {
      const res = await makeClient().checkGiftCard(code);
      emit(res, () =>
        renderKeyValue([
          ["Can Redeem", res.can_redeem],
          ["Reason", res.reason ?? "-"],
          ["Reward Preview", res.reward_preview]
        ])
      );
    });

  giftCmd
    .command("redeem <code>")
    .description("Redeem a gift card code")
    .action(async (code: string) => {
      const res = await makeClient().redeemGiftCard(code);
      emit(res, () =>
        renderKeyValue([
          ["Message", res.message],
          ["Template", res.template_name],
          ["Rewards", res.rewards]
        ])
      );
    });

  giftCmd
    .command("history")
    .description("List redeemed gift card history")
    .option("--page <page>", "Page number", "1")
    .option("--per-page <size>", "Page size", "15")
    .action(async (opts) => {
      const res = await makeClient().listGiftCardHistory({
        page: Number(opts.page),
        per_page: Number(opts.perPage)
      });
      emit(res, () =>
        renderTable(res.data, [
          { header: "ID", get: (r) => String(r.id ?? "-") },
          { header: "CODE", get: (r) => String(r.code ?? "-") },
          { header: "TEMPLATE", get: (r) => String(r.template_name ?? "-") },
          { header: "TIME", get: (r) => formatTimestamp(r.created_at as number) }
        ])
      );
    });

  giftCmd
    .command("detail <id>")
    .description("Get details of a gift card redemption record")
    .action(async (id: string) => {
      const res = await makeClient().getGiftCardDetail(Number(id));
      emit(res, () => renderKeyValue(Object.entries(res)));
    });

  giftCmd
    .command("types")
    .description("List gift card types")
    .action(async () => {
      const res = await makeClient().getGiftCardTypes();
      emit(res, () => renderKeyValue(Object.entries(res.types ?? {})));
    });

  // ==================== knowledge ====================
  const kbCmd = program.command("knowledge").description("Browse knowledge base tutorials & docs");

  kbCmd
    .command("list")
    .description("List knowledge base articles grouped by category")
    .option("--lang <language>", "Language code", "zh-CN")
    .option("--keyword <keyword>", "Search keyword")
    .action(async (opts) => {
      const grouped = await makeClient().listKnowledge({
        language: opts.lang,
        keyword: opts.keyword
      });
      const flat = Object.entries(grouped).flatMap(([cat, items]) =>
        items.map((item) => ({ ...item, category: cat }))
      );
      emit(grouped, () =>
        renderTable(flat, [
          { header: "ID", get: (a) => a.id },
          { header: "CATEGORY", get: (a) => a.category },
          { header: "TITLE", get: (a) => a.title },
          { header: "UPDATED", get: (a) => formatTimestamp(a.updated_at) }
        ])
      );
    });

  kbCmd
    .command("get <id>")
    .description("Read a knowledge base article by ID")
    .action(async (id: string) => {
      const article = await makeClient().getKnowledgeDetail(Number(id));
      emit(article, () => `# ${article.title} [${article.category}]\n\n${article.body ?? ""}`);
    });

  // ==================== traffic ====================
  const trafficCmd = program.command("traffic").description("Inspect monthly traffic usage logs");
  trafficCmd
    .command("logs")
    .description("Fetch current month daily traffic usage logs")
    .action(async () => {
      const logs = await makeClient().getTrafficLog();
      emit(logs, () =>
        renderTable(logs, [
          { header: "TIME", get: (l) => formatTimestamp(l.record_at) },
          { header: "UPLOAD", get: (l) => formatBytes(l.u) },
          { header: "DOWNLOAD", get: (l) => formatBytes(l.d) },
          { header: "TOTAL", get: (l) => formatBytes((l.u ?? 0) + (l.d ?? 0)) },
          { header: "RATE", get: (l) => (l.server_rate ? `${l.server_rate}x` : "-") }
        ])
      );
    });

  // ==================== mcp (Built-in stdio / HTTP MCP Server) ====================
  const runUserMcpAction = async (opts: {
    transport?: string;
    port?: string;
    host?: string;
    readOnly?: boolean;
  }) => {
    const g = getGlobals();
    const mcpOpts = {
      baseUrl: g.url,
      token: g.token,
      subscriptionToken: g.subToken,
      email: g.authEmail,
      password: g.authPassword,
      profile: g.profile,
      configPath: g.config,
      readOnly: Boolean(opts.readOnly),
      env,
      fetch: ctx.fetch
    };
    if (opts.transport === "http") {
      const port = Number(opts.port ?? 3001);
      const host = opts.host ?? "127.0.0.1";
      await startUserMcpHttp({ ...mcpOpts, port, host });
      process.stderr.write(`xboard-user mcp listening on http://${host}:${port}/mcp\n`);
      await new Promise(() => {});
      return;
    }
    await startUserMcpStdio(mcpOpts);
  };

  const mcpCmd = program
    .command("mcp")
    .description("Start built-in User-plane MCP Server over stdio (default) or print client config")
    .option("--read-only", "Expose only read-only User-plane query tools", false)
    .option("--transport <stdio|http>", "MCP transport protocol", "stdio")
    .option("--port <port>", "HTTP port when --transport http", "3001")
    .option("--host <host>", "HTTP bind host when --transport http", "127.0.0.1")
    .action(runUserMcpAction);

  mcpCmd
    .command("serve")
    .description("Run User-plane MCP Server (default over stdio)")
    .option("--read-only", "Expose only read-only User-plane query tools", false)
    .option("--transport <stdio|http>", "MCP transport protocol", "stdio")
    .option("--port <port>", "HTTP port when --transport http", "3001")
    .option("--host <host>", "HTTP bind host when --transport http", "127.0.0.1")
    .action((opts) =>
      runUserMcpAction({
        ...mcpCmd.opts(),
        ...opts,
        readOnly: Boolean(opts.readOnly || mcpCmd.opts().readOnly)
      })
    );

  mcpCmd
    .command("config")
    .description("Print zero-Node stdio MCP client JSON config for Claude Desktop / Cursor / Antigravity")
    .option("--read-only", "Include --read-only flag in generated args", false)
    .option("--portable", "Use bare command name 'xboard-user' instead of absolute binary path", false)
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
          "xboard-user": {
            command: opts.portable ? "xboard-user" : resolveSelfExecutable("xboard-user"),
            args
          }
        }
      };
      out(JSON.stringify(snippet, null, 2));
    });

  return program;
}
