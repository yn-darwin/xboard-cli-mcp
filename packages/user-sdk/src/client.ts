import {
  AccountCredentials,
  FetchLike,
  XboardConfigError,
  XboardHttpClient,
  normalizeOrderPeriod
} from "@xboard/core";
import type {
  AuthData,
  CheckoutResult,
  CommissionDetailItem,
  GiftCardCheckResult,
  GiftCardRedeemResult,
  GuestConfig,
  InviteSummary,
  KnowledgeArticle,
  PaymentMethodItem,
  TrafficLogItem,
  UserCommConfig,
  UserInfo,
  UserNode,
  UserNotice,
  UserOrder,
  UserPlan,
  UserSession,
  UserSubscription,
  UserTicket
} from "./types.js";

export interface XboardUserClientOptions {
  baseUrl: string;
  token?: string;
  subscriptionToken?: string;
  credentials?: AccountCredentials;
  timeoutMs?: number;
  fetch?: FetchLike;
}

export class XboardUserClient {
  public readonly http: XboardHttpClient;
  private subscriptionToken?: string;
  private credentials?: AccountCredentials;

  constructor(options: XboardUserClientOptions) {
    this.http = new XboardHttpClient({
      baseUrl: options.baseUrl,
      token: options.token,
      timeoutMs: options.timeoutMs,
      userAgent: "xboard-user-sdk/0.1.0",
      fetch: options.fetch
    });
    this.subscriptionToken = options.subscriptionToken;
    this.credentials = options.credentials;

    if (this.credentials) {
      const creds = this.credentials;
      this.http.setAuthenticator(async () => {
        const auth = await this.login(creds);
        return auth.auth_data;
      });
    }
  }

  public setToken(token?: string): void {
    this.http.setToken(token);
  }

  public setSubscriptionToken(subToken?: string): void {
    this.subscriptionToken = subToken;
  }

  // ==================== Guest ====================

  public async getGuestConfig(): Promise<GuestConfig> {
    return this.http.request<GuestConfig>({
      method: "GET",
      path: "/api/v1/guest/comm/config"
    });
  }

  public async getGuestPlans(): Promise<UserPlan[]> {
    return this.http.request<UserPlan[]>({
      method: "GET",
      path: "/api/v1/guest/plan/fetch"
    });
  }

  // ==================== Passport / Auth ====================

  public async login(params: { email: string; password: string }): Promise<AuthData> {
    const auth = await this.http.request<AuthData>({
      method: "POST",
      path: "/api/v1/passport/auth/login",
      body: params
    });
    if (auth?.auth_data) {
      this.http.setToken(auth.auth_data);
    }
    if (auth?.token) {
      this.subscriptionToken = auth.token;
    }
    return auth;
  }

  public async register(params: {
    email: string;
    password: string;
    invite_code?: string;
    email_code?: string;
    recaptcha_data?: string;
    turnstile_data?: string;
  }): Promise<AuthData> {
    const auth = await this.http.request<AuthData>({
      method: "POST",
      path: "/api/v1/passport/auth/register",
      body: params
    });
    if (auth?.auth_data) {
      this.http.setToken(auth.auth_data);
    }
    if (auth?.token) {
      this.subscriptionToken = auth.token;
    }
    return auth;
  }

  public async forgetPassword(params: {
    email: string;
    password: string;
    email_code: string;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: "/api/v1/passport/auth/forget",
      body: params
    });
  }

  public async sendEmailVerify(params: {
    email: string;
    recaptcha_data?: string;
    turnstile_data?: string;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: "/api/v1/passport/comm/sendEmailVerify",
      body: params
    });
  }

  public async loginWithMailLink(params: {
    email: string;
    redirect?: string;
  }): Promise<unknown> {
    return this.http.request({
      method: "POST",
      path: "/api/v1/passport/auth/loginWithMailLink",
      body: params
    });
  }

  public async token2Login(params: {
    token?: string;
    verify?: string;
    redirect?: string;
  }): Promise<unknown> {
    return this.http.request({
      method: "GET",
      path: "/api/v1/passport/auth/token2Login",
      query: params
    });
  }

  public async recordInvitePv(inviteCode: string): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: "/api/v1/passport/comm/pv",
      body: { invite_code: inviteCode }
    });
  }

  // ==================== Account & Security ====================

  public async getUserInfo(): Promise<UserInfo> {
    return this.http.request<UserInfo>({
      method: "GET",
      path: "/api/v1/user/info",
      requiresAuth: true
    });
  }

  /**
   * Returns [pendingOrdersCount, pendingTicketsCount, invitedUsersCount]
   */
  public async getUserStat(): Promise<[number, number, number]> {
    return this.http.request<[number, number, number]>({
      method: "GET",
      path: "/api/v1/user/getStat",
      requiresAuth: true
    });
  }

  public async getSubscribe(): Promise<UserSubscription> {
    const sub = await this.http.request<UserSubscription>({
      method: "GET",
      path: "/api/v1/user/getSubscribe",
      requiresAuth: true
    });
    if (sub?.token) {
      this.subscriptionToken = sub.token;
    }
    return sub;
  }

  public async checkLogin(): Promise<{ is_login: boolean; is_admin?: boolean }> {
    return this.http.request<{ is_login: boolean; is_admin?: boolean }>({
      method: "GET",
      path: "/api/v1/user/checkLogin",
      requiresAuth: true
    });
  }

  public async updateUserSettings(params: {
    remind_expire?: boolean | 0 | 1;
    remind_traffic?: boolean | 0 | 1;
  }): Promise<boolean> {
    const body: Record<string, 0 | 1> = {};
    if (params.remind_expire !== undefined) {
      body.remind_expire = params.remind_expire ? 1 : 0;
    }
    if (params.remind_traffic !== undefined) {
      body.remind_traffic = params.remind_traffic ? 1 : 0;
    }
    return this.http.request<boolean>({
      method: "POST",
      path: "/api/v1/user/update",
      body,
      requiresAuth: true
    });
  }

  public async changePassword(params: {
    old_password: string;
    new_password: string;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: "/api/v1/user/changePassword",
      body: params,
      requiresAuth: true
    });
  }

  /**
   * Resets user's UUID and subscription token, returning the new subscribe_url.
   */
  public async resetSecurity(): Promise<string> {
    return this.http.request<string>({
      method: "GET",
      path: "/api/v1/user/resetSecurity",
      requiresAuth: true
    });
  }

  /**
   * Transfers commission balance to account wallet balance (amount in cents, integer >= 1).
   */
  public async transferCommission(transferAmountCents: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: "/api/v1/user/transfer",
      body: { transfer_amount: Math.trunc(transferAmountCents) },
      requiresAuth: true
    });
  }

  public async getQuickLoginUrl(redirect?: string): Promise<string> {
    return this.http.request<string>({
      method: "POST",
      path: "/api/v1/user/getQuickLoginUrl",
      body: redirect ? { redirect } : {},
      requiresAuth: true
    });
  }

  public async getActiveSessions(): Promise<UserSession[]> {
    return this.http.request<UserSession[]>({
      method: "GET",
      path: "/api/v1/user/getActiveSession",
      requiresAuth: true
    });
  }

  public async removeActiveSession(sessionId: string | number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: "/api/v1/user/removeActiveSession",
      body: { session_id: String(sessionId) },
      requiresAuth: true
    });
  }

  public async getCommConfig(): Promise<UserCommConfig> {
    return this.http.request<UserCommConfig>({
      method: "GET",
      path: "/api/v1/user/comm/config",
      requiresAuth: true
    });
  }

  public async getStripePublicKey(paymentId: number): Promise<string> {
    return this.http.request<string>({
      method: "POST",
      path: "/api/v1/user/comm/getStripePublicKey",
      body: { id: paymentId },
      requiresAuth: true
    });
  }

  public async getTelegramBotInfo(): Promise<{ username: string }> {
    return this.http.request<{ username: string }>({
      method: "GET",
      path: "/api/v1/user/telegram/getBotInfo",
      requiresAuth: true
    });
  }

  // ==================== Client Subscription ====================

  public async resolveSubscriptionToken(explicitToken?: string): Promise<string> {
    if (explicitToken?.trim()) {
      return explicitToken.trim();
    }
    if (this.subscriptionToken?.trim()) {
      return this.subscriptionToken.trim();
    }
    if (this.http.getToken() || this.credentials) {
      const sub = await this.getSubscribe();
      if (sub?.token) {
        return sub.token;
      }
    }
    throw new XboardConfigError(
      "Subscription token is not available. Log in first or provide a subscription token."
    );
  }

  /**
   * Downloads raw client subscription payload (Clash, Sing-box, Surge, V2Ray/Base64, etc.).
   */
  public async downloadSubscription(
    params: {
      token?: string;
      flag?: string;
      types?: string;
      filter?: string;
    } = {}
  ): Promise<string> {
    const token = await this.resolveSubscriptionToken(params.token);
    const headers: Record<string, string> = {};
    if (params.flag) {
      headers["User-Agent"] = params.flag;
    }
    return this.http.request<string>({
      method: "GET",
      path: "/api/v1/client/subscribe",
      query: {
        token,
        flag: params.flag,
        types: params.types,
        filter: params.filter
      },
      headers,
      responseType: "text"
    });
  }

  public async getClientAppConfig(token?: string): Promise<string> {
    const resolved = await this.resolveSubscriptionToken(token);
    return this.http.request<string>({
      method: "GET",
      path: "/api/v1/client/app/getConfig",
      query: { token: resolved },
      responseType: "text"
    });
  }

  public async getClientAppVersion(token?: string): Promise<Record<string, unknown>> {
    const resolved = await this.resolveSubscriptionToken(token);
    return this.http.request<Record<string, unknown>>({
      method: "GET",
      path: "/api/v1/client/app/getVersion",
      query: { token: resolved }
    });
  }

  // ==================== Plans & Coupons ====================

  public async listPlans(): Promise<UserPlan[]> {
    return this.http.request<UserPlan[]>({
      method: "GET",
      path: "/api/v1/user/plan/fetch",
      requiresAuth: true
    });
  }

  public async getPlan(id: number): Promise<UserPlan> {
    return this.http.request<UserPlan>({
      method: "GET",
      path: "/api/v1/user/plan/fetch",
      query: { id },
      requiresAuth: true
    });
  }

  public async checkCoupon(params: {
    code: string;
    plan_id?: number;
    period?: string;
  }): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "POST",
      path: "/api/v1/user/coupon/check",
      body: {
        code: params.code,
        plan_id: params.plan_id,
        period: params.period ? normalizeOrderPeriod(params.period) : undefined
      },
      requiresAuth: true
    });
  }

  // ==================== Orders ====================

  public async listOrders(status?: 0 | 1 | 2 | 3): Promise<UserOrder[]> {
    return this.http.request<UserOrder[]>({
      method: "GET",
      path: "/api/v1/user/order/fetch",
      query: status !== undefined ? { status } : undefined,
      requiresAuth: true
    });
  }

  public async getOrderDetail(tradeNo: string): Promise<UserOrder> {
    return this.http.request<UserOrder>({
      method: "GET",
      path: "/api/v1/user/order/detail",
      query: { trade_no: tradeNo },
      requiresAuth: true
    });
  }

  /**
   * Creates an order and returns the `trade_no`.
   */
  public async createOrder(params: {
    plan_id: number;
    period: string;
    coupon_code?: string;
  }): Promise<string> {
    return this.http.request<string>({
      method: "POST",
      path: "/api/v1/user/order/save",
      body: {
        plan_id: params.plan_id,
        period: normalizeOrderPeriod(params.period),
        coupon_code: params.coupon_code
      },
      requiresAuth: true
    });
  }

  public async checkoutOrder(params: {
    trade_no: string;
    method?: number;
    token?: string;
  }): Promise<CheckoutResult> {
    return this.http.request<CheckoutResult>({
      method: "POST",
      path: "/api/v1/user/order/checkout",
      body: params,
      requiresAuth: true
    });
  }

  public async checkOrderStatus(tradeNo: string): Promise<number> {
    return this.http.request<number>({
      method: "GET",
      path: "/api/v1/user/order/check",
      query: { trade_no: tradeNo },
      requiresAuth: true
    });
  }

  public async cancelOrder(tradeNo: string): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: "/api/v1/user/order/cancel",
      body: { trade_no: tradeNo },
      requiresAuth: true
    });
  }

  public async getPaymentMethods(): Promise<PaymentMethodItem[]> {
    return this.http.request<PaymentMethodItem[]>({
      method: "GET",
      path: "/api/v1/user/order/getPaymentMethod",
      requiresAuth: true
    });
  }

  // ==================== Servers / Nodes ====================

  public async listServers(): Promise<UserNode[]> {
    return this.http.request<UserNode[]>({
      method: "GET",
      path: "/api/v1/user/server/fetch",
      requiresAuth: true
    });
  }

  // ==================== Notices ====================

  public async listNotices(current = 1): Promise<{ data: UserNotice[]; total: number }> {
    return this.http.request<{ data: UserNotice[]; total: number }>({
      method: "GET",
      path: "/api/v1/user/notice/fetch",
      query: { current },
      requiresAuth: true
    });
  }

  // ==================== Tickets ====================

  public async listTickets(): Promise<UserTicket[]> {
    return this.http.request<UserTicket[]>({
      method: "GET",
      path: "/api/v1/user/ticket/fetch",
      requiresAuth: true
    });
  }

  public async getTicketDetail(id: number): Promise<UserTicket> {
    return this.http.request<UserTicket>({
      method: "GET",
      path: "/api/v1/user/ticket/fetch",
      query: { id },
      requiresAuth: true
    });
  }

  public async createTicket(params: {
    subject: string;
    level: 0 | 1 | 2;
    message: string;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: "/api/v1/user/ticket/save",
      body: params,
      requiresAuth: true
    });
  }

  public async replyTicket(params: { id: number; message: string }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: "/api/v1/user/ticket/reply",
      body: params,
      requiresAuth: true
    });
  }

  public async closeTicket(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: "/api/v1/user/ticket/close",
      body: { id },
      requiresAuth: true
    });
  }

  public async withdrawCommission(params: {
    withdraw_method: string;
    withdraw_account: string;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: "/api/v1/user/ticket/withdraw",
      body: params,
      requiresAuth: true
    });
  }

  // ==================== Invites ====================

  public async getInviteSummary(): Promise<InviteSummary> {
    return this.http.request<InviteSummary>({
      method: "GET",
      path: "/api/v1/user/invite/fetch",
      requiresAuth: true
    });
  }

  public async createInviteCode(): Promise<boolean> {
    return this.http.request<boolean>({
      method: "GET",
      path: "/api/v1/user/invite/save",
      requiresAuth: true
    });
  }

  public async listCommissionDetails(params?: {
    current?: number;
    page_size?: number;
  }): Promise<{ data: CommissionDetailItem[]; total: number }> {
    return this.http.request<{ data: CommissionDetailItem[]; total: number }>({
      method: "GET",
      path: "/api/v1/user/invite/details",
      query: params,
      requiresAuth: true
    });
  }

  // ==================== Gift Cards ====================

  public async checkGiftCard(code: string): Promise<GiftCardCheckResult> {
    return this.http.request<GiftCardCheckResult>({
      method: "POST",
      path: "/api/v1/user/gift-card/check",
      body: { code },
      requiresAuth: true
    });
  }

  public async redeemGiftCard(code: string): Promise<GiftCardRedeemResult> {
    return this.http.request<GiftCardRedeemResult>({
      method: "POST",
      path: "/api/v1/user/gift-card/redeem",
      body: { code },
      requiresAuth: true
    });
  }

  public async listGiftCardHistory(params?: {
    page?: number;
    per_page?: number;
  }): Promise<{
    data: Array<Record<string, unknown>>;
    pagination: { current_page: number; last_page: number; per_page: number; total: number };
  }> {
    return this.http.request({
      method: "GET",
      path: "/api/v1/user/gift-card/history",
      query: params,
      requiresAuth: true
    });
  }

  public async getGiftCardDetail(id: number): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "GET",
      path: "/api/v1/user/gift-card/detail",
      query: { id },
      requiresAuth: true
    });
  }

  public async getGiftCardTypes(): Promise<{ types: Record<string, string> }> {
    return this.http.request<{ types: Record<string, string> }>({
      method: "GET",
      path: "/api/v1/user/gift-card/types",
      requiresAuth: true
    });
  }

  // ==================== Knowledge Base ====================

  public async listKnowledge(params?: {
    language?: string;
    keyword?: string;
  }): Promise<Record<string, KnowledgeArticle[]>> {
    return this.http.request<Record<string, KnowledgeArticle[]>>({
      method: "GET",
      path: "/api/v1/user/knowledge/fetch",
      query: {
        language: params?.language ?? "zh-CN",
        keyword: params?.keyword
      },
      requiresAuth: true
    });
  }

  public async getKnowledgeDetail(id: number): Promise<KnowledgeArticle> {
    return this.http.request<KnowledgeArticle>({
      method: "GET",
      path: "/api/v1/user/knowledge/fetch",
      query: { id },
      requiresAuth: true
    });
  }

  // ==================== Traffic Stats ====================

  public async getTrafficLog(): Promise<TrafficLogItem[]> {
    return this.http.request<TrafficLogItem[]>({
      method: "GET",
      path: "/api/v1/user/stat/getTrafficLog",
      requiresAuth: true
    });
  }
}
