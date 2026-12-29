import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  FetchLike,
  UserRuntimeOverrides,
  createUserProfileStore,
  formatBytes,
  formatCents,
  formatMcpError,
  formatMcpResult,
  formatTimestamp,
  resolveUserConfig
} from "@xboard/core";
import { XboardUserClient } from "@xboard/user-sdk";

export interface CreateUserMcpServerOptions extends UserRuntimeOverrides {
  readOnly?: boolean;
  env?: NodeJS.ProcessEnv;
  fetch?: FetchLike;
}

export function createUserMcpServer(options: CreateUserMcpServerOptions = {}): McpServer {
  const env = options.env ?? process.env;
  const readOnly =
    options.readOnly ??
    (env.XBOARD_USER_READ_ONLY === "1" || env.XBOARD_USER_READ_ONLY === "true");

  const server = new McpServer({
    name: "xboard-user-mcp",
    version: "0.1.0"
  });

  let cachedClient: XboardUserClient | undefined;
  let cachedSignature: string | undefined;

  const getClient = (): XboardUserClient => {
    const resolved = resolveUserConfig(
      {
        baseUrl: options.baseUrl,
        token: options.token,
        subscriptionToken: options.subscriptionToken,
        email: options.email,
        password: options.password,
        profile: options.profile,
        configPath: options.configPath
      },
      env
    );
    const sig = JSON.stringify({
      u: resolved.baseUrl,
      t: resolved.token,
      s: resolved.subscriptionToken,
      e: resolved.credentials?.email
    });
    if (!cachedClient || cachedSignature !== sig) {
      cachedClient = new XboardUserClient({
        baseUrl: resolved.baseUrl,
        token: resolved.token,
        subscriptionToken: resolved.subscriptionToken,
        credentials: resolved.credentials,
        fetch: options.fetch
      });
      cachedSignature = sig;
    }
    return cachedClient;
  };

  // ==================== Read-Only Tools ====================

  server.tool(
    "xboard_user_guest_config",
    "Fetch public Xboard site configuration (registration rules, email verification, invite requirement, captcha settings).",
    {},
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async () => {
      try {
        return formatMcpResult(await getClient().getGuestConfig());
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_account_overview",
    "Get authenticated user's profile, balance, commission balance, active subscription quota, traffic usage, and pending counts.",
    {},
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async () => {
      try {
        const client = getClient();
        const [info, sub, stat] = await Promise.all([
          client.getUserInfo(),
          client.getSubscribe(),
          client.getUserStat()
        ]);
        const usedBytes = (sub.u ?? 0) + (sub.d ?? 0);
        const remainingBytes = Math.max(0, (sub.transfer_enable ?? 0) - usedBytes);
        return formatMcpResult({
          user: info,
          subscription: {
            ...sub,
            used_human: formatBytes(usedBytes),
            total_human: formatBytes(sub.transfer_enable),
            remaining_human: formatBytes(remainingBytes),
            expired_at_human: formatTimestamp(sub.expired_at)
          },
          counts: {
            pending_orders: stat[0],
            open_tickets: stat[1],
            invited_users: stat[2]
          },
          balances_human: {
            wallet: formatCents(info.balance),
            commission: formatCents(info.commission_balance)
          }
        });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_get_subscription",
    "Get user's subscription details including subscribe_url, plan info, upload/download traffic, device/speed limits, and reset day.",
    {},
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async () => {
      try {
        return formatMcpResult(await getClient().getSubscribe());
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_download_subscription_config",
    "Download rendered proxy client subscription config (e.g. clashmeta, clash, sing-box, surge, stash, surfboard, v2ray).",
    {
      flag: z
        .string()
        .optional()
        .describe("Client format flag, e.g. 'clashmeta', 'sing-box', 'surge', 'v2ray'"),
      types: z
        .string()
        .optional()
        .describe("Optional protocol filter, e.g. 'vless,hysteria,trojan' or 'all'"),
      filter: z
        .string()
        .optional()
        .describe("Optional keyword filter (max 20 chars), separated by | or ,")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async (args) => {
      try {
        const content = await getClient().downloadSubscription(args);
        return formatMcpResult(content);
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_list_servers",
    "List available proxy servers/nodes for the current user's subscription, including online status, protocol type, rate, and tags.",
    {},
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async () => {
      try {
        return formatMcpResult(await getClient().listServers());
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_list_plans",
    "List available subscription plans or fetch a specific plan by ID.",
    {
      id: z.number().int().positive().optional().describe("Optional specific plan ID")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ id }) => {
      try {
        const client = getClient();
        return formatMcpResult(id ? await client.getPlan(id) : await client.listPlans());
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_check_coupon",
    "Validate a coupon code and inspect its discount type and value.",
    {
      code: z.string().min(1).describe("Coupon code"),
      plan_id: z.number().int().positive().optional().describe("Optional target plan ID"),
      period: z
        .string()
        .optional()
        .describe("Optional billing period (e.g. monthly, quarterly, yearly, onetime)")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async (args) => {
      try {
        return formatMcpResult(await getClient().checkCoupon(args));
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_list_orders",
    "List user's subscription orders, optionally filtered by status (0=pending, 1=processing, 2=cancelled, 3=completed).",
    {
      status: z
        .union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)])
        .optional()
        .describe("Optional order status code")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ status }) => {
      try {
        return formatMcpResult(await getClient().listOrders(status));
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_get_order",
    "Get detailed order information and current payment status by trade_no.",
    {
      trade_no: z.string().min(1).describe("Order trade number")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ trade_no }) => {
      try {
        return formatMcpResult(await getClient().getOrderDetail(trade_no));
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_list_payment_methods",
    "List available payment methods for order checkout.",
    {},
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async () => {
      try {
        return formatMcpResult(await getClient().getPaymentMethods());
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_list_notices",
    "Fetch site announcements and notices.",
    {
      page: z.number().int().min(1).optional().describe("Page number (default 1)")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ page }) => {
      try {
        return formatMcpResult(await getClient().listNotices(page ?? 1));
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_list_tickets",
    "List user's support tickets or retrieve full message thread of a ticket by ID.",
    {
      id: z.number().int().positive().optional().describe("Optional ticket ID for full message thread")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ id }) => {
      try {
        const client = getClient();
        return formatMcpResult(id ? await client.getTicketDetail(id) : await client.listTickets());
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_get_invites",
    "Fetch user's referral invite codes, commission rate, and commission balance stats.",
    {
      include_commission_logs: z
        .boolean()
        .optional()
        .describe("Also fetch recent commission log records")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ include_commission_logs }) => {
      try {
        const client = getClient();
        const summary = await client.getInviteSummary();
        const logs = include_commission_logs ? await client.listCommissionDetails() : undefined;
        return formatMcpResult({ summary, commission_logs: logs });
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_check_gift_card",
    "Preview gift card eligibility and reward details without redeeming it.",
    {
      code: z.string().min(1).describe("Gift card redemption code")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ code }) => {
      try {
        return formatMcpResult(await getClient().checkGiftCard(code));
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_gift_card_history",
    "List user's gift card redemption history or inspect a single redemption record.",
    {
      id: z.number().int().positive().optional().describe("Optional specific usage record ID"),
      page: z.number().int().min(1).optional().describe("Page number"),
      per_page: z.number().int().min(1).max(100).optional().describe("Items per page")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ id, page, per_page }) => {
      try {
        const client = getClient();
        if (id) {
          return formatMcpResult(await client.getGiftCardDetail(id));
        }
        return formatMcpResult(await client.listGiftCardHistory({ page, per_page }));
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_search_knowledge",
    "Search or read knowledge base articles & client setup guides.",
    {
      id: z.number().int().positive().optional().describe("Specific article ID to read full body"),
      language: z.string().optional().describe("Language code (default zh-CN, e.g. en-US)"),
      keyword: z.string().optional().describe("Search keyword")
    },
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async ({ id, language, keyword }) => {
      try {
        const client = getClient();
        if (id) {
          return formatMcpResult(await client.getKnowledgeDetail(id));
        }
        return formatMcpResult(await client.listKnowledge({ language, keyword }));
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_traffic_logs",
    "Fetch current month daily upload/download traffic usage records.",
    {},
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async () => {
      try {
        return formatMcpResult(await getClient().getTrafficLog());
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  server.tool(
    "xboard_user_list_sessions",
    "List active login sessions/devices for the current user.",
    {},
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async () => {
      try {
        return formatMcpResult(await getClient().getActiveSessions());
      } catch (err) {
        return formatMcpError(err);
      }
    }
  );

  // ==================== Mutating Tools (disabled in --read-only mode) ====================

  if (!readOnly) {
    server.tool(
      "xboard_user_login",
      "Authenticate with email and password and store user session token in the user profile config.",
      {
        email: z.string().email().describe("User email address"),
        password: z.string().min(8).describe("User password"),
        base_url: z.string().url().optional().describe("Optional Xboard base URL override"),
        save_profile: z
          .boolean()
          .optional()
          .describe("Persist credentials to ~/.config/xboard/user.json (default true)")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      async ({ email, password, base_url, save_profile }) => {
        try {
          const store = createUserProfileStore(options.configPath, env);
          const { name, profile } = store.getProfile(options.profile);
          const url = base_url || options.baseUrl || env.XBOARD_USER_URL || env.XBOARD_URL || profile?.baseUrl;
          if (!url) {
            throw new Error("base_url is required when no URL is configured yet.");
          }
          const client = new XboardUserClient({ baseUrl: url, fetch: options.fetch });
          const auth = await client.login({ email, password });
          if (save_profile !== false) {
            store.setProfile(name, {
              baseUrl: client.http.baseUrl,
              token: auth.auth_data,
              subscriptionToken: auth.token,
              email,
              updatedAt: new Date().toISOString()
            });
          }
          return formatMcpResult({
            logged_in: true,
            email,
            profile: name,
            base_url: client.http.baseUrl
          });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_user_update_reminders",
      "Update user's email reminder preferences for expiration and traffic threshold.",
      {
        remind_expire: z.boolean().optional().describe("Enable expiration email reminder"),
        remind_traffic: z.boolean().optional().describe("Enable traffic alert email reminder")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      async (args) => {
        try {
          return formatMcpResult({
            updated: await getClient().updateUserSettings(args)
          });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_user_reset_security",
      "Reset user's UUID and subscription token (invalidates existing subscription URLs!).",
      {},
      { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      async () => {
        try {
          const newUrl = await getClient().resetSecurity();
          return formatMcpResult({ subscribe_url: newUrl });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_user_revoke_session",
      "Revoke an active login session by session_id.",
      {
        session_id: z.union([z.string(), z.number()]).describe("Session ID from list_sessions")
      },
      { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
      async ({ session_id }) => {
        try {
          return formatMcpResult({
            revoked: await getClient().removeActiveSession(session_id)
          });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_user_transfer_commission",
      "Transfer referral commission balance into user's account wallet balance (amount in cents).",
      {
        transfer_amount_cents: z
          .number()
          .int()
          .min(1)
          .describe("Amount to transfer in cents (e.g. 1000 = 10.00)")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      async ({ transfer_amount_cents }) => {
        try {
          return formatMcpResult({
            transferred: await getClient().transferCommission(transfer_amount_cents)
          });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_user_create_order",
      "Create a new subscription order for a plan and period, returning the trade_no.",
      {
        plan_id: z.number().int().positive().describe("Plan ID"),
        period: z
          .string()
          .describe(
            "Billing period: monthly, quarterly, half_yearly, yearly, two_yearly, three_yearly, onetime, or reset_traffic"
          ),
        coupon_code: z.string().optional().describe("Optional discount coupon code")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      async (args) => {
        try {
          const tradeNo = await getClient().createOrder(args);
          return formatMcpResult({ trade_no: tradeNo });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_user_checkout_order",
      "Initiate payment checkout for a pending order.",
      {
        trade_no: z.string().min(1).describe("Order trade number"),
        method: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Payment method ID (optional when total_amount is 0)"),
        token: z.string().optional().describe("Optional Stripe token if required")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      async (args) => {
        try {
          return formatMcpResult(await getClient().checkoutOrder(args));
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_user_cancel_order",
      "Cancel a pending unpaid order by trade_no.",
      {
        trade_no: z.string().min(1).describe("Order trade number")
      },
      { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
      async ({ trade_no }) => {
        try {
          return formatMcpResult({
            cancelled: await getClient().cancelOrder(trade_no)
          });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_user_create_ticket",
      "Open a new customer support ticket.",
      {
        subject: z.string().min(1).describe("Ticket subject"),
        level: z
          .union([z.literal(0), z.literal(1), z.literal(2)])
          .describe("Priority level: 0=low, 1=medium, 2=high"),
        message: z.string().min(1).describe("Initial ticket message")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      async (args) => {
        try {
          return formatMcpResult({
            created: await getClient().createTicket(args)
          });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_user_reply_ticket",
      "Reply to an existing open support ticket.",
      {
        id: z.number().int().positive().describe("Ticket ID"),
        message: z.string().min(1).describe("Reply content")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      async (args) => {
        try {
          return formatMcpResult({
            replied: await getClient().replyTicket(args)
          });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_user_close_ticket",
      "Close a support ticket by ID.",
      {
        id: z.number().int().positive().describe("Ticket ID")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      async ({ id }) => {
        try {
          return formatMcpResult({
            closed: await getClient().closeTicket(id)
          });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_user_create_invite_code",
      "Generate a new referral invitation code for the current user.",
      {},
      { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      async () => {
        try {
          return formatMcpResult({
            created: await getClient().createInviteCode()
          });
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );

    server.tool(
      "xboard_user_redeem_gift_card",
      "Redeem a gift card code to receive balance, traffic, or plan rewards.",
      {
        code: z.string().min(1).describe("Gift card code")
      },
      { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      async ({ code }) => {
        try {
          return formatMcpResult(await getClient().redeemGiftCard(code));
        } catch (err) {
          return formatMcpError(err);
        }
      }
    );
  }

  // ==================== MCP Resources ====================

  server.resource(
    "user-account",
    "xboard://user/account",
    { description: "Current Xboard user account profile and balances", mimeType: "application/json" },
    async (uri) => {
      const info = await getClient().getUserInfo();
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(info, null, 2)
          }
        ]
      };
    }
  );

  server.resource(
    "user-subscription",
    "xboard://user/subscription",
    { description: "Current Xboard user subscription quota and subscribe_url", mimeType: "application/json" },
    async (uri) => {
      const sub = await getClient().getSubscribe();
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(sub, null, 2)
          }
        ]
      };
    }
  );

  server.resource(
    "user-servers",
    "xboard://user/servers",
    { description: "Available proxy nodes for the authenticated user", mimeType: "application/json" },
    async (uri) => {
      const servers = await getClient().listServers();
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(servers, null, 2)
          }
        ]
      };
    }
  );

  // ==================== MCP Prompts ====================

  server.prompt(
    "xboard_user_diagnose_subscription",
    "Diagnose user's subscription validity, remaining traffic, online nodes, and unpaid orders.",
    {},
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: "Please call xboard_user_account_overview and xboard_user_list_servers to check my subscription expiration, remaining traffic quota, whether nodes are online, and if any pending order is blocking purchases, then summarize my status clearly."
          }
        }
      ]
    })
  );

  server.prompt(
    "xboard_user_recommend_plan",
    "Compare available Xboard plans and recommend the best option for a target traffic budget.",
    {
      monthly_traffic_gb: z.string().optional().describe("Desired monthly traffic in GB")
    },
    ({ monthly_traffic_gb }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Call xboard_user_list_plans and compare all available plans (traffic quota, speed/device limits, and billing cycle prices)${
              monthly_traffic_gb ? ` for an estimated monthly usage of ${monthly_traffic_gb} GB` : ""
            }. Recommend the most cost-effective plan and billing cycle.`
          }
        }
      ]
    })
  );

  return server;
}
