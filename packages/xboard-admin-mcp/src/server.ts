import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  AdminRuntimeOverrides,
  FetchLike,
  createAdminProfileStore,
  formatMcpError,
  formatMcpResult,
  normalizeSecurePath,
  resolveAdminConfig
} from "@xboard/core";
import {
  AdminFilterCondition,
  AdminSortCondition,
  ServerProtocolType,
  XboardAdminClient
} from "@xboard/admin-sdk";

export interface CreateAdminMcpServerOptions extends AdminRuntimeOverrides {
  readOnly?: boolean;
  env?: NodeJS.ProcessEnv;
  fetch?: FetchLike;
}

const filterConditionSchema = z.object({
  id: z.string().describe("Field name (e.g. 'email', 'plan_id', 'status', 'trade_no', 'total_used')"),
  value: z
    .union([z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number()]))])
    .describe("Filter value or operator expression like 'eq:1', 'gt:100', 'like:gmail'"),
  logic: z.enum(["and", "or"]).optional().describe("Boolean join operator (default 'and')")
});

const sortConditionSchema = z.object({
  id: z.string().describe("Field name to sort by"),
  desc: z.boolean().optional().describe("Descending order when true")
});

export function createAdminMcpServer(options: CreateAdminMcpServerOptions = {}): McpServer {
  const env = options.env ?? process.env;
  const readOnly =
    options.readOnly ??
    (env.XBOARD_ADMIN_READ_ONLY === "1" || env.XBOARD_ADMIN_READ_ONLY === "true");

  const server = new McpServer({
    name: "xboard-admin-mcp",
    version: "0.1.0"
  });

  let cachedClient: XboardAdminClient | undefined;
  let cachedSignature: string | undefined;

  const getClient = (): XboardAdminClient => {
    const resolved = resolveAdminConfig(
      {
        baseUrl: options.baseUrl,
        securePath: options.securePath,
        token: options.token,
        email: options.email,
        password: options.password,
        profile: options.profile,
        configPath: options.configPath
      },
      env,
      true
    );
    const sig = JSON.stringify({
      u: resolved.baseUrl,
      s: resolved.securePath,
      t: resolved.token,
      e: resolved.credentials?.email
    });
    if (!cachedClient || cachedSignature !== sig) {
      cachedClient = new XboardAdminClient({
        baseUrl: resolved.baseUrl,
        securePath: resolved.securePath,
        token: resolved.token,
        credentials: resolved.credentials,
        fetch: options.fetch
      });
      cachedSignature = sig;
    }
    return cachedClient;
  };

  // ==================== Read-Only Observability & Query Tools ====================

  server.tool(
    "xboard_admin_dashboard_stats",
    "Fetch comprehensive Xboard platform KPIs: today/month revenue & growth, active/total/online users, online nodes/devices, pending tickets/commissions, and traffic totals.",
    {},
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async () => {
      try {
        return formatMcpResult(await getClient().getStats());
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_order_stats",
    "Query daily paid revenue, order counts, and commission payout statistics over a date range.",
    {
      start_date: z.string().optional().describe("Start date YYYY-MM-DD"),
      end_date: z.string().optional().describe("End date YYYY-MM-DD"),
      type: z
        .enum(["paid_total", "paid_count", "commission_total", "commission_count"])
        .optional()
        .describe("Optional single metric filter")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async (args) => {
      try {
        return formatMcpResult(await getClient().getOrderStats(args));
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_traffic_ranking",
    "Get top 10 traffic consumers (nodes or users) with period-over-period change percentage.",
    {
      type: z.enum(["node", "user"]).describe("Rank by 'node' or 'user'"),
      start_time: z.number().int().optional().describe("Optional start unix timestamp"),
      end_time: z.number().int().optional().describe("Optional end unix timestamp")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async (args) => {
      try {
        return formatMcpResult(await getClient().getTrafficRank(args));
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_system_health",
    "Inspect Xboard scheduler health, Horizon queue throughput, queue workload, and recent failed jobs.",
    {
      include_failed_jobs: z.boolean().optional().describe("Include recent Horizon failed jobs list")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ include_failed_jobs }) => {
      try {
        const client = getClient();
        const [status, queueStats, workload, failedJobs] = await Promise.all([
          client.getSystemStatus(),
          client.getQueueStats(),
          client.getQueueWorkload(),
          include_failed_jobs ? client.getHorizonFailedJobs({ current: 1, page_size: 20 }) : undefined
        ]);
        return formatMcpResult({ status, queueStats, workload, failedJobs });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_audit_logs",
    "Query administrator operation audit logs (/system/getAuditLog).",
    {
      current: z.number().int().min(1).optional().describe("Page number"),
      page_size: z.number().int().min(10).max(100).optional().describe("Page size (min 10)"),
      action: z.string().optional().describe("HTTP method filter, e.g. POST"),
      admin_id: z.number().int().positive().optional().describe("Filter by admin user ID"),
      keyword: z.string().optional().describe("Search URI or request payload keyword")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async (args) => {
      try {
        return formatMcpResult(await getClient().getAuditLogs(args));
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_get_config",
    "Fetch Xboard system configuration settings (all groups or one specific group).",
    {
      key: z
        .enum([
          "site",
          "safe",
          "subscribe",
          "invite",
          "server",
          "frontend",
          "email",
          "telegram",
          "app",
          "subscribe_template"
        ])
        .optional()
        .describe("Optional configuration group name")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ key }) => {
      try {
        return formatMcpResult(await getClient().getConfig(key));
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_list_mail_templates",
    "List customizable mail templates or inspect a specific mail template by name.",
    {
      name: z
        .string()
        .optional()
        .describe("Optional template name (verify, notify, remindExpire, remindTraffic, mailLogin)")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ name }) => {
      try {
        const client = getClient();
        return formatMcpResult(
          name ? await client.getMailTemplate(name) : await client.listMailTemplates()
        );
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_list_users",
    "Search, filter, sort, and paginate Xboard users.",
    {
      current: z.number().int().min(1).optional().describe("Page number (default 1)"),
      pageSize: z.number().int().min(1).max(200).optional().describe("Page size (default 15)"),
      email: z.string().optional().describe("Shortcut filter by email substring"),
      plan_id: z.number().int().optional().describe("Shortcut filter by exact plan_id"),
      banned: z.boolean().optional().describe("Shortcut filter by banned flag"),
      filter: z.array(filterConditionSchema).optional().describe("Advanced filter conditions"),
      sort: z.array(sortConditionSchema).optional().describe("Sort conditions")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ current, pageSize, email, plan_id, banned, filter, sort }) => {
      try {
        const mergedFilter: AdminFilterCondition[] = [...(filter ?? [])];
        if (email) mergedFilter.push({ id: "email", value: email });
        if (plan_id !== undefined) mergedFilter.push({ id: "plan_id", value: `eq:${plan_id}` });
        if (banned !== undefined) mergedFilter.push({ id: "banned", value: `eq:${banned ? 1 : 0}` });

        return formatMcpResult(
          await getClient().listUsers({
            current: current ?? 1,
            pageSize: pageSize ?? 15,
            filter: mergedFilter.length > 0 ? mergedFilter : undefined,
            sort: sort as AdminSortCondition[] | undefined
          })
        );
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_get_user",
    "Retrieve full user record, inviter relationship, and optional traffic history by user ID.",
    {
      id: z.number().int().positive().describe("User ID"),
      include_traffic_stats: z.boolean().optional().describe("Also fetch user's daily traffic records")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ id, include_traffic_stats }) => {
      try {
        const client = getClient();
        const user = await client.getUserById(id);
        const traffic = include_traffic_stats
          ? await client.getUserTrafficStats({ user_id: id, pageSize: 15 })
          : undefined;
        return formatMcpResult({ user, traffic });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_list_plans",
    "List all subscription plans with active and total subscriber counts.",
    {},
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async () => {
      try {
        return formatMcpResult(await getClient().listPlans());
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_list_nodes",
    "List all proxy server nodes with protocol settings, online status, active user/connection counts, and permission groups.",
    {},
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async () => {
      try {
        return formatMcpResult(await getClient().listNodes());
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_list_server_topology",
    "Fetch server permission groups, routing rules, and registered physical/host machines.",
    {
      machine_id_for_history: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Optional machine ID to also fetch CPU/memory/network load history")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ machine_id_for_history }) => {
      try {
        const client = getClient();
        const [groups, routes, machines, machineHistory] = await Promise.all([
          client.listServerGroups(),
          client.listServerRoutes(),
          client.listMachines(),
          machine_id_for_history
            ? client.getMachineLoadHistory({ machine_id: machine_id_for_history, limit: 60 })
            : undefined
        ]);
        return formatMcpResult({ groups, routes, machines, machineHistory });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_list_orders",
    "Query and filter platform orders or fetch a specific order by numeric ID.",
    {
      id: z.number().int().positive().optional().describe("Fetch single order detail by numeric order ID"),
      current: z.number().int().min(1).optional().describe("Page number"),
      pageSize: z.number().int().min(1).max(200).optional().describe("Page size"),
      trade_no: z.string().optional().describe("Shortcut filter by trade_no"),
      status: z.number().int().optional().describe("Shortcut filter by order status (0=pending, 2=cancelled, 3=completed)"),
      user_id: z.number().int().optional().describe("Shortcut filter by user_id"),
      is_commission: z.boolean().optional().describe("Only orders with referral commission"),
      filter: z.array(filterConditionSchema).optional().describe("Advanced filter conditions")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ id, current, pageSize, trade_no, status, user_id, is_commission, filter }) => {
      try {
        const client = getClient();
        if (id) {
          return formatMcpResult(await client.getOrderDetail(id));
        }
        const mergedFilter: AdminFilterCondition[] = [...(filter ?? [])];
        if (trade_no) mergedFilter.push({ id: "trade_no", value: trade_no });
        if (status !== undefined) mergedFilter.push({ id: "status", value: `eq:${status}` });
        if (user_id !== undefined) mergedFilter.push({ id: "user_id", value: `eq:${user_id}` });

        return formatMcpResult(
          await client.listOrders({
            current: current ?? 1,
            pageSize: pageSize ?? 15,
            is_commission,
            filter: mergedFilter.length > 0 ? mergedFilter : undefined
          })
        );
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_list_tickets",
    "List customer support tickets or fetch full conversation thread for a ticket ID.",
    {
      id: z.number().int().positive().optional().describe("Ticket ID to fetch full message thread"),
      current: z.number().int().min(1).optional().describe("Page number"),
      pageSize: z.number().int().min(1).max(100).optional().describe("Page size"),
      status: z.union([z.literal(0), z.literal(1)]).optional().describe("0 = open, 1 = closed"),
      email: z.string().optional().describe("Filter by user email")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ id, current, pageSize, status, email }) => {
      try {
        const client = getClient();
        if (id) {
          return formatMcpResult(await client.getTicketDetail(id));
        }
        return formatMcpResult(
          await client.listTickets({ current: current ?? 1, pageSize: pageSize ?? 15, status, email })
        );
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_list_notices",
    "List all site announcements.",
    {},
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async () => {
      try {
        return formatMcpResult(await getClient().listNotices());
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_list_coupons",
    "List discount coupons with pagination.",
    {
      current: z.number().int().min(1).optional().describe("Page number"),
      pageSize: z.number().int().min(1).max(100).optional().describe("Page size")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async (args) => {
      try {
        return formatMcpResult(await getClient().listCoupons(args));
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_gift_card_overview",
    "Query gift card templates, codes, usage records, or aggregate statistics.",
    {
      view: z
        .enum(["templates", "codes", "usages", "statistics", "types"])
        .describe("Which gift card resource to query"),
      template_id: z.number().int().positive().optional().describe("Filter by template_id"),
      batch_id: z.string().optional().describe("Filter codes by batch_id"),
      page: z.number().int().min(1).optional().describe("Page number"),
      per_page: z.number().int().min(1).max(100).optional().describe("Page size")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ view, template_id, batch_id, page, per_page }) => {
      try {
        const client = getClient();
        switch (view) {
          case "templates":
            return formatMcpResult(await client.listGiftCardTemplates({ page, per_page }));
          case "codes":
            return formatMcpResult(
              await client.listGiftCardCodes({ template_id, batch_id, page, per_page })
            );
          case "usages":
            return formatMcpResult(await client.listGiftCardUsages({ template_id, page, per_page }));
          case "statistics":
            return formatMcpResult(await client.getGiftCardStatistics());
          case "types":
            return formatMcpResult(await client.getGiftCardTypes());
        }
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_list_knowledge",
    "List knowledge base articles, categories, or fetch full body of an article by ID.",
    {
      id: z.number().int().positive().optional().describe("Article ID for full content"),
      include_categories: z.boolean().optional().describe("Also list distinct categories")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ id, include_categories }) => {
      try {
        const client = getClient();
        if (id) {
          return formatMcpResult(await client.getKnowledgeDetail(id));
        }
        const [articles, categories] = await Promise.all([
          client.listKnowledge(),
          include_categories ? client.getKnowledgeCategories() : undefined
        ]);
        return formatMcpResult({ articles, categories });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_list_payments",
    "List configured payment gateways and available payment driver methods.",
    {},
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async () => {
      try {
        const client = getClient();
        const [gateways, availableDrivers] = await Promise.all([
          client.listPayments(),
          client.getPaymentMethods()
        ]);
        return formatMcpResult({ gateways, availableDrivers });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_list_plugins_and_themes",
    "Inspect installed plugins and frontend themes.",
    {
      plugin_type: z.string().optional().describe("Optional plugin type filter (feature, payment)")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ plugin_type }) => {
      try {
        const client = getClient();
        const [plugins, themes] = await Promise.all([
          client.listPlugins(plugin_type),
          client.getThemes()
        ]);
        return formatMcpResult({ plugins, themes });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_admin_traffic_reset_logs",
    "Query traffic reset history logs and summary statistics.",
    {
      user_id: z.number().int().positive().optional().describe("Optional user_id filter"),
      user_email: z.string().optional().describe("Optional user email filter"),
      days: z.number().int().min(1).max(365).optional().describe("Stats window in days (default 30)"),
      page: z.number().int().min(1).optional().describe("Page number")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ user_id, user_email, days, page }) => {
      try {
        const client = getClient();
        const [logs, stats] = await Promise.all([
          client.listTrafficResetLogs({ user_id, user_email, page }),
          client.getTrafficResetStats(days ?? 30)
        ]);
        return formatMcpResult({ stats, logs });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  // ==================== Mutating & Administrative Tools (disabled in --read-only) ====================

  if (!readOnly) {
    server.tool(
      "xboard_admin_login",
      "Authenticate as an Xboard administrator (verifies is_admin) and persist admin profile config.",
      {
        email: z.string().email().describe("Admin email"),
        password: z.string().min(8).describe("Admin password"),
        base_url: z.string().url().optional().describe("Optional Xboard base URL"),
        secure_path: z.string().min(1).optional().describe("Admin secure_path prefix"),
        save_profile: z.boolean().optional().describe("Save credentials to ~/.config/xboard/admin.json")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      async ({ email, password, base_url, secure_path, save_profile }) => {
        try {
          const store = createAdminProfileStore(options.configPath, env);
          const { name, profile } = store.getProfile(options.profile);
          const url = base_url || options.baseUrl || env.XBOARD_ADMIN_URL || env.XBOARD_URL || profile?.baseUrl;
          const secPath =
            secure_path || options.securePath || env.XBOARD_ADMIN_SECURE_PATH || profile?.securePath;
          if (!url || !secPath) {
            throw new Error("Both base_url and secure_path are required when no admin profile exists.");
          }
          const client = new XboardAdminClient({
            baseUrl: url,
            securePath: secPath,
            fetch: options.fetch
          });
          const auth = await client.login({ email, password });
          if (save_profile !== false) {
            store.setProfile(name, {
              baseUrl: client.http.baseUrl,
              securePath: normalizeSecurePath(secPath),
              token: auth.auth_data,
              email,
              updatedAt: new Date().toISOString()
            });
          }
          return formatMcpResult({
            authenticated: true,
            is_admin: Boolean(auth.is_admin),
            profile: name,
            base_url: client.http.baseUrl,
            secure_path: normalizeSecurePath(secPath)
          });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_save_config",
      "Update Xboard system configuration key-value settings (/config/save).",
      {
        settings: z
          .record(z.unknown())
          .describe("Dictionary of Xboard config settings to save (e.g. { app_name, stop_register })")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      async ({ settings }) => {
        try {
          return formatMcpResult({ saved: await getClient().saveConfig(settings) });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_update_user",
      "Update a user's plan, traffic quota, expiration, balance, roles, or ban status (safely preserves omitted fields).",
      {
        id: z.number().int().positive().describe("User ID"),
        email: z.string().email().optional().describe("New email"),
        password: z.string().min(8).optional().describe("New password"),
        plan_id: z.number().int().nullable().optional().describe("Plan ID"),
        transfer_enable: z.number().int().min(0).optional().describe("Traffic quota in bytes"),
        expired_at: z.number().int().nullable().optional().describe("Expiration unix timestamp (null for permanent)"),
        banned: z.boolean().optional().describe("Ban status"),
        is_admin: z.boolean().optional().describe("Admin flag"),
        is_staff: z.boolean().optional().describe("Staff flag"),
        balance: z.number().optional().describe("Wallet balance in major currency unit (e.g. 10.50)"),
        commission_balance: z.number().optional().describe("Commission balance in major currency unit"),
        speed_limit: z.number().int().nullable().optional().describe("Speed limit in Mbps"),
        device_limit: z.number().int().nullable().optional().describe("Device count limit"),
        remarks: z.string().nullable().optional().describe("Admin remarks")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      async (args) => {
        try {
          const client = getClient();
          const current = await client.getUserById(args.id);
          const ok = await client.updateUser({
            id: args.id,
            email: args.email ?? current.email,
            is_admin: args.is_admin ?? Boolean(current.is_admin),
            is_staff: args.is_staff ?? Boolean(current.is_staff),
            plan_id: args.plan_id !== undefined ? args.plan_id : current.plan_id,
            transfer_enable: args.transfer_enable ?? current.transfer_enable,
            expired_at: args.expired_at !== undefined ? args.expired_at : current.expired_at,
            banned: args.banned ?? Boolean(current.banned),
            speed_limit: args.speed_limit !== undefined ? args.speed_limit : current.speed_limit,
            device_limit: args.device_limit !== undefined ? args.device_limit : current.device_limit,
            remarks: args.remarks !== undefined ? args.remarks : current.remarks,
            invite_user_email: current.invite_user?.email,
            password: args.password,
            balance: args.balance,
            commission_balance: args.commission_balance
          });
          return formatMcpResult({ updated: ok, id: args.id });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_generate_users",
      "Generate single or batch user accounts.",
      {
        email_suffix: z.string().min(1).describe("Domain suffix without @, e.g. example.com"),
        email_prefix: z.string().optional().describe("Optional fixed prefix"),
        generate_count: z.number().int().min(1).max(500).optional().describe("Batch count (1-500)"),
        password: z.string().optional().describe("Optional password (defaults to email)"),
        plan_id: z.number().int().positive().optional().describe("Optional plan ID"),
        expired_at: z.number().int().optional().describe("Optional expiration unix timestamp")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      async (args) => {
        try {
          return formatMcpResult(await getClient().generateUsers(args));
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_ban_users",
      "Ban specific users by ID list and revoke all their active login tokens.",
      {
        user_ids: z.array(z.number().int().positive()).min(1).describe("User IDs to ban")
      },
      { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
      async ({ user_ids }) => {
        try {
          return formatMcpResult({
            banned: await getClient().banUsers({ scope: "selected", user_ids })
          });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_reset_user_secret",
      "Reset a user's UUID and subscription token.",
      {
        id: z.number().int().positive().describe("User ID")
      },
      { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      async ({ id }) => {
        try {
          return formatMcpResult({ reset: await getClient().resetUserSecret(id) });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_reset_user_traffic",
      "Manually reset a user's used upload/download traffic to zero.",
      {
        user_id: z.number().int().positive().describe("User ID"),
        reason: z.string().optional().describe("Audit reason for manual traffic reset")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      async (args) => {
        try {
          return formatMcpResult(await getClient().resetUserTraffic(args));
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_delete_user",
      "Permanently delete a user and all their orders, invite codes, stats, and tickets.",
      {
        id: z.number().int().positive().describe("User ID to permanently delete")
      },
      { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
      async ({ id }) => {
        try {
          return formatMcpResult({ deleted: await getClient().deleteUser(id) });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_save_plan",
      "Create or update a subscription plan.",
      {
        id: z.number().int().positive().optional().describe("Plan ID when updating"),
        name: z.string().min(1).describe("Plan name"),
        transfer_enable: z.number().int().min(1).describe("Traffic quota in GB"),
        group_id: z.number().int().nullable().optional().describe("Server permission group ID"),
        prices: z
          .record(z.number().nullable())
          .optional()
          .describe("Period prices map (monthly, quarterly, half_yearly, yearly, onetime, reset_traffic)"),
        content: z.string().nullable().optional().describe("Plan description"),
        speed_limit: z.number().int().min(0).nullable().optional().describe("Speed limit in Mbps"),
        device_limit: z.number().int().min(0).nullable().optional().describe("Device limit"),
        capacity_limit: z.number().int().min(0).nullable().optional().describe("Max subscribers"),
        force_update: z.boolean().optional().describe("Sync updated limits to existing users")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      async (args) => {
        try {
          return formatMcpResult({ saved: await getClient().savePlan(args) });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_update_plan_flags",
      "Toggle a plan's show, sell, or renew flags, or delete an unused plan.",
      {
        id: z.number().int().positive().describe("Plan ID"),
        action: z.enum(["update_flags", "delete"]).describe("Action to perform"),
        show: z.boolean().optional().describe("Visible to users"),
        sell: z.boolean().optional().describe("Available for purchase"),
        renew: z.boolean().optional().describe("Available for renewal")
      },
      { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
      async ({ id, action, show, sell, renew }) => {
        try {
          const client = getClient();
          if (action === "delete") {
            return formatMcpResult({ deleted: await client.deletePlan(id) });
          }
          return formatMcpResult({
            updated: await client.updatePlanFlags({ id, show, sell, renew })
          });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_save_node",
      "Create or update a proxy server node (/server/manage/save).",
      {
        id: z.number().int().positive().optional().describe("Node ID when updating"),
        type: z
          .enum([
            "hysteria",
            "vless",
            "trojan",
            "vmess",
            "tuic",
            "shadowsocks",
            "anytls",
            "socks",
            "naive",
            "http",
            "mieru"
          ])
          .describe("Server protocol type"),
        name: z.string().min(1).describe("Display name"),
        host: z.string().min(1).describe("Server hostname or IP"),
        port: z.union([z.string(), z.number()]).describe("Client connection port or range"),
        server_port: z.number().int().positive().describe("Backend listening port"),
        rate: z.number().min(0).describe("Traffic billing multiplier, e.g. 1.0"),
        group_ids: z.array(z.number().int()).optional().describe("Server permission group IDs"),
        route_ids: z.array(z.number().int()).optional().describe("Server route IDs"),
        parent_id: z.number().int().nullable().optional().describe("Parent node ID"),
        machine_id: z.number().int().nullable().optional().describe("Host machine ID"),
        show: z.boolean().optional().describe("Visible to subscribers"),
        enabled: z.boolean().optional().describe("Node enabled flag"),
        tags: z.array(z.string()).optional().describe("Node display tags"),
        protocol_settings: z.record(z.unknown()).optional().describe("Protocol-specific settings object")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      async (args) => {
        try {
          return formatMcpResult({
            saved: await getClient().saveNode({
              ...args,
              type: args.type as ServerProtocolType,
              show: args.show !== undefined ? (args.show ? 1 : 0) : undefined
            })
          });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_manage_node",
      "Perform operational actions on proxy nodes: toggle show/enabled, copy, reset traffic, delete, or generate ECH key.",
      {
        action: z
          .enum(["update", "copy", "reset_traffic", "delete", "generate_ech_key"])
          .describe("Node management action"),
        id: z.number().int().positive().optional().describe("Target node ID"),
        show: z.union([z.literal(0), z.literal(1)]).optional().describe("Show flag for update"),
        enabled: z.boolean().optional().describe("Enabled flag for update"),
        machine_id: z.number().int().nullable().optional().describe("Machine ID for update"),
        ech_public_name: z.string().optional().describe("Domain name when action=generate_ech_key")
      },
      { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      async ({ action, id, show, enabled, machine_id, ech_public_name }) => {
        try {
          const client = getClient();
          if (action === "generate_ech_key") {
            return formatMcpResult(await client.generateEchKey(ech_public_name));
          }
          if (!id) {
            throw new Error("Node id is required for this action.");
          }
          switch (action) {
            case "update":
              return formatMcpResult({
                updated: await client.updateNode({ id, show, enabled, machine_id })
              });
            case "copy":
              return formatMcpResult({ copied: await client.copyNode(id) });
            case "reset_traffic":
              return formatMcpResult({ reset: await client.resetNodeTraffic(id) });
            case "delete":
              return formatMcpResult({ deleted: await client.deleteNode(id) });
          }
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_manage_server_group",
      "Create, rename, or delete a server permission group.",
      {
        action: z.enum(["save", "delete"]).describe("save or delete"),
        id: z.number().int().positive().optional().describe("Group ID (required for rename/delete)"),
        name: z.string().optional().describe("Group name (required for save)")
      },
      { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
      async ({ action, id, name }) => {
        try {
          const client = getClient();
          if (action === "delete") {
            if (!id) throw new Error("id is required to delete a server group.");
            return formatMcpResult({ deleted: await client.deleteServerGroup(id) });
          }
          if (!name) throw new Error("name is required to save a server group.");
          return formatMcpResult({ saved: await client.saveServerGroup({ id, name }) });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_manage_order",
      "Assign a manual order to a user, mark a pending order as paid, cancel a pending order, or update commission status.",
      {
        action: z
          .enum(["assign", "mark_paid", "cancel", "update_commission"])
          .describe("Order administrative action"),
        trade_no: z.string().optional().describe("Order trade_no (for mark_paid, cancel, update_commission)"),
        email: z.string().email().optional().describe("User email (for assign)"),
        plan_id: z.number().int().positive().optional().describe("Plan ID (for assign)"),
        period: z.string().optional().describe("Billing period (for assign, e.g. monthly, yearly)"),
        total_amount_cents: z.number().int().min(0).optional().describe("Amount in cents (for assign)"),
        commission_status: z
          .union([z.literal(0), z.literal(1), z.literal(3)])
          .optional()
          .describe("Commission status (0=pending, 1=approved, 3=rejected)")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      async (args) => {
        try {
          const client = getClient();
          switch (args.action) {
            case "assign": {
              if (!args.email || !args.plan_id || !args.period || args.total_amount_cents === undefined) {
                throw new Error("email, plan_id, period, and total_amount_cents are required for assign.");
              }
              const tradeNo = await client.assignOrder({
                email: args.email,
                plan_id: args.plan_id,
                period: args.period,
                total_amount: args.total_amount_cents
              });
              return formatMcpResult({ trade_no: tradeNo });
            }
            case "mark_paid":
              if (!args.trade_no) throw new Error("trade_no is required.");
              return formatMcpResult({ paid: await client.markOrderPaid(args.trade_no) });
            case "cancel":
              if (!args.trade_no) throw new Error("trade_no is required.");
              return formatMcpResult({ cancelled: await client.cancelOrder(args.trade_no) });
            case "update_commission":
              if (!args.trade_no || args.commission_status === undefined) {
                throw new Error("trade_no and commission_status are required.");
              }
              return formatMcpResult({
                updated: await client.updateOrder({
                  trade_no: args.trade_no,
                  commission_status: args.commission_status
                })
              });
          }
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_manage_ticket",
      "Reply to a user support ticket as administrator or close a ticket.",
      {
        action: z.enum(["reply", "close"]).describe("reply or close"),
        id: z.number().int().positive().describe("Ticket ID"),
        message: z.string().optional().describe("Reply message when action=reply")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      async ({ action, id, message }) => {
        try {
          const client = getClient();
          if (action === "close") {
            return formatMcpResult({ closed: await client.closeTicket(id) });
          }
          if (!message) throw new Error("message is required when replying to a ticket.");
          return formatMcpResult({ replied: await client.replyTicket({ id, message }) });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_manage_notice",
      "Create, update, toggle visibility, or delete a site announcement.",
      {
        action: z.enum(["save", "toggle_show", "delete"]).describe("Notice action"),
        id: z.number().int().positive().optional().describe("Notice ID"),
        title: z.string().optional().describe("Notice title (required for save)"),
        content: z.string().optional().describe("Notice markdown content (required for save)"),
        img_url: z.string().url().optional().describe("Optional cover image URL"),
        tags: z.array(z.string()).optional().describe("Optional tags"),
        show: z.boolean().optional().describe("Show flag")
      },
      { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      async ({ action, id, title, content, img_url, tags, show }) => {
        try {
          const client = getClient();
          if (action === "toggle_show") {
            if (!id) throw new Error("id is required.");
            return formatMcpResult({ toggled: await client.toggleNoticeShow(id) });
          }
          if (action === "delete") {
            if (!id) throw new Error("id is required.");
            return formatMcpResult({ deleted: await client.deleteNotice(id) });
          }
          if (!title || !content) throw new Error("title and content are required for save.");
          return formatMcpResult({
            saved: await client.saveNotice({ id, title, content, img_url, tags, show })
          });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_manage_coupon",
      "Generate/update a discount coupon, toggle its visibility, or delete it.",
      {
        action: z.enum(["generate", "toggle_show", "delete"]).describe("Coupon action"),
        id: z.number().int().positive().optional().describe("Coupon ID"),
        name: z.string().optional().describe("Coupon name (for generate)"),
        type: z.union([z.literal(1), z.literal(2)]).optional().describe("1=fixed cents, 2=percent"),
        value: z.number().int().optional().describe("Discount value (cents or percent)"),
        started_at: z.number().int().optional().describe("Start unix timestamp"),
        ended_at: z.number().int().optional().describe("End unix timestamp"),
        code: z.string().optional().describe("Optional custom code"),
        generate_count: z.number().int().min(1).max(500).optional().describe("Batch generation count"),
        limit_use: z.number().int().optional().describe("Total usage limit"),
        limit_use_with_user: z.number().int().optional().describe("Per-user usage limit"),
        limit_plan_ids: z.array(z.number().int()).optional().describe("Allowed plan IDs")
      },
      { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      async (args) => {
        try {
          const client = getClient();
          if (args.action === "toggle_show") {
            if (!args.id) throw new Error("id is required.");
            return formatMcpResult({ toggled: await client.toggleCouponShow(args.id) });
          }
          if (args.action === "delete") {
            if (!args.id) throw new Error("id is required.");
            return formatMcpResult({ deleted: await client.deleteCoupon(args.id) });
          }
          if (!args.name || !args.type || args.value === undefined || !args.started_at || !args.ended_at) {
            throw new Error("name, type, value, started_at, and ended_at are required to generate a coupon.");
          }
          return formatMcpResult({
            result: await client.generateCoupon({
              id: args.id,
              name: args.name,
              type: args.type,
              value: args.value,
              started_at: args.started_at,
              ended_at: args.ended_at,
              code: args.code,
              generate_count: args.generate_count,
              limit_use: args.limit_use,
              limit_use_with_user: args.limit_use_with_user,
              limit_plan_ids: args.limit_plan_ids
            })
          });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_manage_knowledge",
      "Create, update, toggle visibility, or delete a knowledge base article.",
      {
        action: z.enum(["save", "toggle_show", "delete"]).describe("Knowledge action"),
        id: z.number().int().positive().optional().describe("Article ID"),
        category: z.string().optional().describe("Category name"),
        language: z.string().optional().describe("Language code (e.g. zh-CN)"),
        title: z.string().optional().describe("Article title"),
        body: z.string().optional().describe("Article markdown content"),
        show: z.boolean().optional().describe("Visible flag")
      },
      { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      async (args) => {
        try {
          const client = getClient();
          if (args.action === "toggle_show") {
            if (!args.id) throw new Error("id is required.");
            return formatMcpResult({ toggled: await client.toggleKnowledgeShow(args.id) });
          }
          if (args.action === "delete") {
            if (!args.id) throw new Error("id is required.");
            return formatMcpResult({ deleted: await client.deleteKnowledge(args.id) });
          }
          if (!args.category || !args.language || !args.title || !args.body) {
            throw new Error("category, language, title, and body are required for save.");
          }
          return formatMcpResult({
            saved: await client.saveKnowledge({
              id: args.id,
              category: args.category,
              language: args.language,
              title: args.title,
              body: args.body,
              show: args.show
            })
          });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_admin_manage_plugin",
      "Install, uninstall, enable, disable, upgrade, or update configuration of an Xboard plugin.",
      {
        action: z
          .enum(["install", "uninstall", "enable", "disable", "upgrade", "update_config"])
          .describe("Plugin lifecycle action"),
        code: z.string().min(1).describe("Plugin identifier code"),
        config: z.record(z.unknown()).optional().describe("Config dictionary when action=update_config")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      async ({ action, code, config }) => {
        try {
          const client = getClient();
          switch (action) {
            case "install":
              return formatMcpResult(await client.installPlugin(code));
            case "uninstall":
              return formatMcpResult(await client.uninstallPlugin(code));
            case "enable":
              return formatMcpResult(await client.enablePlugin(code));
            case "disable":
              return formatMcpResult(await client.disablePlugin(code));
            case "upgrade":
              return formatMcpResult(await client.upgradePlugin(code));
            case "update_config":
              if (!config) throw new Error("config object is required for update_config.");
              return formatMcpResult(await client.updatePluginConfig({ code, config }));
          }
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );
  }

  // ==================== MCP Resources ====================

  server.resource(
    "admin-dashboard",
    "xboard://admin/dashboard",
    { description: "Real-time Xboard administrative dashboard statistics", mimeType: "application/json" },
    async (uri) => {
      const stats = await getClient().getStats();
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(stats, null, 2)
          }
        ]
      };
    }
  );

  server.resource(
    "admin-system-status",
    "xboard://admin/system-status",
    { description: "Xboard scheduler and Horizon queue health", mimeType: "application/json" },
    async (uri) => {
      const client = getClient();
      const [status, queue] = await Promise.all([
        client.getSystemStatus(),
        client.getQueueStats()
      ]);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify({ status, queue }, null, 2)
          }
        ]
      };
    }
  );

  server.resource(
    "admin-nodes",
    "xboard://admin/nodes",
    { description: "Full inventory of Xboard proxy server nodes", mimeType: "application/json" },
    async (uri) => {
      const nodes = await getClient().listNodes();
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(nodes, null, 2)
          }
        ]
      };
    }
  );

  // ==================== MCP Prompts ====================

  server.prompt(
    "xboard_admin_daily_ops_report",
    "Generate a comprehensive daily operations & SRE health report for the Xboard platform.",
    {},
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: "Call xboard_admin_dashboard_stats, xboard_admin_system_health (with include_failed_jobs=true), xboard_admin_list_nodes, and xboard_admin_traffic_ranking (type='node'). Summarize revenue, active user growth, offline or degraded nodes, Horizon/scheduler health, and pending tickets requiring attention."
          }
        }
      ]
    })
  );

  server.prompt(
    "xboard_admin_triage_pending_tickets",
    "Review all open support tickets and draft helpful responses.",
    {},
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: "Call xboard_admin_list_tickets with status=0 to retrieve open tickets, inspect each ticket's full conversation and user subscription details, prioritize by urgency level, and draft clear replies for my confirmation."
          }
        }
      ]
    })
  );

  server.prompt(
    "xboard_admin_investigate_user",
    "Investigate a specific user's subscription, orders, traffic consumption, and tickets by email.",
    {
      email: z.string().describe("Target user email address")
    },
    ({ email }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Find user "${email}" via xboard_admin_list_users, then inspect their full profile and traffic history via xboard_admin_get_user (include_traffic_stats=true), recent orders via xboard_admin_list_orders, and tickets via xboard_admin_list_tickets. Provide a complete diagnostic summary.`
          }
        }
      ]
    })
  );

  return server;
}
