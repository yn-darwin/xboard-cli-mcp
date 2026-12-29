import fs from "node:fs";
import path from "node:path";
import {
  AccountCredentials,
  FetchLike,
  XboardConfigError,
  XboardHttpClient,
  XboardPermissionError,
  normalizeOrderPeriod,
  normalizePlanPrices,
  normalizeSecurePath
} from "@xboard/core";
import type {
  AdminAuthData,
  AdminCouponRecord,
  AdminFilterCondition,
  AdminNoticeRecord,
  AdminOrderRecord,
  AdminPaymentRecord,
  AdminPlanRecord,
  AdminPluginRecord,
  AdminServerGroup,
  AdminServerMachine,
  AdminServerNode,
  AdminServerRoute,
  AdminSortCondition,
  AdminTicketRecord,
  AdminUserRecord,
  BulkUserScope,
  PaginatedResponse,
  ServerProtocolType
} from "./types.js";

export interface XboardAdminClientOptions {
  baseUrl: string;
  securePath?: string;
  token?: string;
  credentials?: AccountCredentials;
  timeoutMs?: number;
  fetch?: FetchLike;
}

export class XboardAdminClient {
  public readonly http: XboardHttpClient;
  private securePath: string;

  constructor(options: XboardAdminClientOptions) {
    this.http = new XboardHttpClient({
      baseUrl: options.baseUrl,
      token: options.token,
      timeoutMs: options.timeoutMs,
      userAgent: "xboard-admin-sdk/0.1.0",
      fetch: options.fetch
    });
    this.securePath = options.securePath ? normalizeSecurePath(options.securePath) : "";

    if (options.credentials) {
      const creds = options.credentials;
      this.http.setAuthenticator(async () => {
        const auth = await this.login(creds);
        return auth.auth_data;
      });
    }
  }

  public setToken(token?: string): void {
    this.http.setToken(token);
  }

  public setSecurePath(securePath: string): void {
    this.securePath = normalizeSecurePath(securePath);
  }

  public getSecurePath(): string {
    return this.securePath;
  }

  private adminPath(subPath: string): string {
    if (!this.securePath) {
      throw new XboardConfigError(
        "Admin secure_path is required for V2 Admin endpoints. Configure --secure-path or XBOARD_ADMIN_SECURE_PATH."
      );
    }
    const clean = subPath.startsWith("/") ? subPath : `/${subPath}`;
    return `/api/v2/${this.securePath}${clean}`;
  }

  // ==================== Auth ====================

  /**
   * Authenticates via Passport login and verifies that `is_admin` is truthy.
   */
  public async login(params: { email: string; password: string }): Promise<AdminAuthData> {
    const auth = await this.http.request<AdminAuthData>({
      method: "POST",
      path: "/api/v1/passport/auth/login",
      body: params
    });
    if (!auth?.is_admin) {
      throw new XboardPermissionError(
        `Account "${params.email}" is not an Xboard administrator (is_admin is false).`
      );
    }
    if (auth.auth_data) {
      this.http.setToken(auth.auth_data);
    }
    return auth;
  }

  public async checkSession(): Promise<{ is_login: boolean; is_admin?: boolean }> {
    const res = await this.http.request<{ is_login: boolean; is_admin?: boolean }>({
      method: "GET",
      path: "/api/v1/user/checkLogin",
      requiresAuth: true
    });
    if (!res?.is_admin) {
      throw new XboardPermissionError("Current token does not belong to an administrator account.");
    }
    return res;
  }

  // ==================== Stats & Analytics ====================

  public async getStatsOverview(): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "GET",
      path: this.adminPath("/stat/getOverride"),
      requiresAuth: true
    });
  }

  public async getStats(): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "GET",
      path: this.adminPath("/stat/getStats"),
      requiresAuth: true
    });
  }

  public async getOrderStats(params?: {
    start_date?: string;
    end_date?: string;
    type?: "paid_total" | "paid_count" | "commission_total" | "commission_count";
  }): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "GET",
      path: this.adminPath("/stat/getOrder"),
      query: params,
      requiresAuth: true
    });
  }

  public async getServerLastRank(): Promise<unknown[]> {
    return this.http.request<unknown[]>({
      method: "GET",
      path: this.adminPath("/stat/getServerLastRank"),
      requiresAuth: true
    });
  }

  public async getServerYesterdayRank(): Promise<unknown[]> {
    return this.http.request<unknown[]>({
      method: "GET",
      path: this.adminPath("/stat/getServerYesterdayRank"),
      requiresAuth: true
    });
  }

  public async getUserTrafficStats(params: {
    user_id: number;
    page?: number;
    pageSize?: number;
  }): Promise<{ data: Array<Record<string, unknown>>; total: number }> {
    return this.http.request<{ data: Array<Record<string, unknown>>; total: number }>({
      method: "GET",
      path: this.adminPath("/stat/getStatUser"),
      query: params,
      requiresAuth: true
    });
  }

  public async getStatRecord(type: string): Promise<unknown> {
    return this.http.request({
      method: "GET",
      path: this.adminPath("/stat/getStatRecord"),
      query: { type },
      requiresAuth: true
    });
  }

  public async getTrafficRank(params: {
    type: "node" | "user";
    start_time?: number;
    end_time?: number;
  }): Promise<Array<Record<string, unknown>>> {
    return this.http.request<Array<Record<string, unknown>>>({
      method: "GET",
      path: this.adminPath("/stat/getTrafficRank"),
      query: params,
      requiresAuth: true
    });
  }

  // ==================== System & Horizon ====================

  public async getSystemStatus(): Promise<{
    schedule: boolean;
    horizon: boolean;
    schedule_last_runtime?: number | null;
  }> {
    return this.http.request({
      method: "GET",
      path: this.adminPath("/system/getSystemStatus"),
      requiresAuth: true
    });
  }

  public async getQueueStats(): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "GET",
      path: this.adminPath("/system/getQueueStats"),
      requiresAuth: true
    });
  }

  public async getQueueWorkload(): Promise<Array<Record<string, unknown>>> {
    return this.http.request<Array<Record<string, unknown>>>({
      method: "GET",
      path: this.adminPath("/system/getQueueWorkload"),
      requiresAuth: true
    });
  }

  public async getQueueMasters(): Promise<unknown> {
    return this.http.request({
      method: "GET",
      path: this.adminPath("/system/getQueueMasters"),
      requiresAuth: true
    });
  }

  public async getHorizonFailedJobs(params?: {
    current?: number;
    page_size?: number;
  }): Promise<{ data: unknown[]; total: number; current: number; page_size: number }> {
    return this.http.request({
      method: "GET",
      path: this.adminPath("/system/getHorizonFailedJobs"),
      query: params,
      requiresAuth: true
    });
  }

  public async getAuditLogs(params?: {
    current?: number;
    page_size?: number;
    action?: string;
    admin_id?: number;
    keyword?: string;
  }): Promise<{ data: Array<Record<string, unknown>>; total: number }> {
    return this.http.request({
      method: "POST",
      path: this.adminPath("/system/getAuditLog"),
      body: params ?? {},
      requiresAuth: true
    });
  }

  // ==================== System Config & Mail Templates ====================

  public async getConfig(key?: string): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "GET",
      path: this.adminPath("/config/fetch"),
      query: key ? { key } : undefined,
      requiresAuth: true
    });
  }

  public async saveConfig(settings: Record<string, unknown>): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/config/save"),
      body: settings,
      requiresAuth: true
    });
  }

  public async getEmailTemplates(): Promise<string[]> {
    return this.http.request<string[]>({
      method: "GET",
      path: this.adminPath("/config/getEmailTemplate"),
      requiresAuth: true
    });
  }

  public async getThemeTemplates(): Promise<string[]> {
    return this.http.request<string[]>({
      method: "GET",
      path: this.adminPath("/config/getThemeTemplate"),
      requiresAuth: true
    });
  }

  public async setTelegramWebhook(telegramBotToken?: string): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "POST",
      path: this.adminPath("/config/setTelegramWebhook"),
      body: telegramBotToken ? { telegram_bot_token: telegramBotToken } : {},
      requiresAuth: true
    });
  }

  public async testSendMail(): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "POST",
      path: this.adminPath("/config/testSendMail"),
      requiresAuth: true
    });
  }

  public async listMailTemplates(): Promise<Array<Record<string, unknown>>> {
    return this.http.request<Array<Record<string, unknown>>>({
      method: "GET",
      path: this.adminPath("/mail/template/list"),
      requiresAuth: true
    });
  }

  public async getMailTemplate(name: string): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "GET",
      path: this.adminPath("/mail/template/get"),
      query: { name },
      requiresAuth: true
    });
  }

  public async saveMailTemplate(params: {
    name: string;
    subject: string;
    content: string;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/mail/template/save"),
      body: params,
      requiresAuth: true
    });
  }

  public async resetMailTemplate(name: string): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/mail/template/reset"),
      body: { name },
      requiresAuth: true
    });
  }

  public async testMailTemplate(params: { name: string; email?: string }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/mail/template/test"),
      body: params,
      requiresAuth: true
    });
  }

  // ==================== Users ====================

  public async listUsers(params?: {
    current?: number;
    pageSize?: number;
    filter?: AdminFilterCondition[];
    sort?: AdminSortCondition[];
  }): Promise<PaginatedResponse<AdminUserRecord>> {
    return this.http.request<PaginatedResponse<AdminUserRecord>>({
      method: "POST",
      path: this.adminPath("/user/fetch"),
      body: {
        current: params?.current ?? 1,
        pageSize: params?.pageSize ?? 10,
        filter: params?.filter,
        sort: params?.sort
      },
      requiresAuth: true
    });
  }

  public async getUserById(id: number): Promise<AdminUserRecord> {
    return this.http.request<AdminUserRecord>({
      method: "GET",
      path: this.adminPath("/user/getUserInfoById"),
      query: { id },
      requiresAuth: true
    });
  }

  public async updateUser(params: {
    id: number;
    email?: string;
    password?: string;
    transfer_enable?: number;
    expired_at?: number | null;
    banned?: boolean;
    plan_id?: number | null;
    commission_rate?: number | null;
    discount?: number | null;
    is_admin?: boolean;
    is_staff?: boolean;
    u?: number;
    d?: number;
    /** Balance in major currency unit (e.g. CNY yuan); Xboard multiplies by 100 server-side */
    balance?: number;
    commission_type?: number;
    /** Commission balance in major currency unit; Xboard multiplies by 100 server-side */
    commission_balance?: number;
    remarks?: string | null;
    speed_limit?: number | null;
    device_limit?: number | null;
    invite_user_email?: string | null;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/user/update"),
      body: params,
      requiresAuth: true
    });
  }

  public async generateUsers(params: {
    email_suffix: string;
    email_prefix?: string;
    generate_count?: number;
    password?: string;
    plan_id?: number;
    expired_at?: number;
    download_csv?: boolean;
  }): Promise<unknown> {
    return this.http.request({
      method: "POST",
      path: this.adminPath("/user/generate"),
      body: params,
      responseType: params.download_csv ? "text" : "json",
      requiresAuth: true
    });
  }

  public async banUsers(params: {
    scope?: BulkUserScope;
    user_ids?: number[];
    filter?: AdminFilterCondition[];
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/user/ban"),
      body: params,
      requiresAuth: true
    });
  }

  public async resetUserSecret(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/user/resetSecret"),
      body: { id },
      requiresAuth: true
    });
  }

  public async setInviteUser(params: {
    id: number;
    invite_user_id: number | null;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/user/setInviteUser"),
      body: params,
      requiresAuth: true
    });
  }

  public async deleteUser(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/user/destroy"),
      body: { id },
      requiresAuth: true
    });
  }

  public async sendUserMassMail(params: {
    subject: string;
    content: string;
    scope?: BulkUserScope;
    user_ids?: number[];
    filter?: AdminFilterCondition[];
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/user/sendMail"),
      body: params,
      requiresAuth: true
    });
  }

  public async dumpUsersCsv(params?: {
    scope?: BulkUserScope;
    user_ids?: number[];
    filter?: AdminFilterCondition[];
  }): Promise<string> {
    return this.http.request<string>({
      method: "POST",
      path: this.adminPath("/user/dumpCSV"),
      body: params ?? { scope: "all" },
      responseType: "text",
      requiresAuth: true
    });
  }

  // ==================== Plans ====================

  public async listPlans(): Promise<AdminPlanRecord[]> {
    return this.http.request<AdminPlanRecord[]>({
      method: "GET",
      path: this.adminPath("/plan/fetch"),
      requiresAuth: true
    });
  }

  public async savePlan(params: {
    id?: number;
    name: string;
    transfer_enable: number;
    content?: string | null;
    group_id?: number | null;
    prices?: Record<string, number | null | undefined>;
    speed_limit?: number | null;
    device_limit?: number | null;
    capacity_limit?: number | null;
    reset_traffic_method?: number | null;
    tags?: string[] | null;
    force_update?: boolean;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/plan/save"),
      body: {
        ...params,
        prices: normalizePlanPrices(params.prices)
      },
      requiresAuth: true
    });
  }

  public async updatePlanFlags(params: {
    id: number;
    show?: boolean | 0 | 1;
    renew?: boolean | 0 | 1;
    sell?: boolean | 0 | 1;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/plan/update"),
      body: params,
      requiresAuth: true
    });
  }

  public async deletePlan(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/plan/drop"),
      body: { id },
      requiresAuth: true
    });
  }

  public async sortPlans(ids: number[]): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/plan/sort"),
      body: { ids },
      requiresAuth: true
    });
  }

  // ==================== Server Nodes / Groups / Routes / Machines ====================

  public async listNodes(): Promise<AdminServerNode[]> {
    return this.http.request<AdminServerNode[]>({
      method: "GET",
      path: this.adminPath("/server/manage/getNodes"),
      requiresAuth: true
    });
  }

  public async saveNode(params: {
    id?: number;
    type: ServerProtocolType;
    name: string;
    host: string;
    port: string | number;
    server_port: number;
    rate: number;
    group_ids?: Array<number | string>;
    route_ids?: Array<number | string>;
    parent_id?: number | null;
    machine_id?: number | null;
    show?: number | boolean;
    enabled?: boolean;
    tags?: string[];
    excludes?: string[];
    ips?: string[];
    protocol_settings?: Record<string, unknown>;
    transfer_enable?: number | null;
    rate_time_enable?: boolean;
    rate_time_ranges?: Array<{ start: string; end: string; rate: number }>;
    custom_outbounds?: unknown[];
    custom_routes?: unknown[];
    cert_config?: Record<string, unknown>;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/server/manage/save"),
      body: {
        ...params,
        // Xboard queries Server::whereJsonContains('group_ids', (string) $user->group_id), so group_ids must be string[]
        group_ids: params.group_ids ? params.group_ids.map((g) => String(g)) : undefined
      },
      requiresAuth: true
    });
  }

  public async updateNode(params: {
    id: number;
    show?: 0 | 1;
    enabled?: boolean;
    machine_id?: number | null;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/server/manage/update"),
      body: params,
      requiresAuth: true
    });
  }

  public async deleteNode(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/server/manage/drop"),
      body: { id },
      requiresAuth: true
    });
  }

  public async copyNode(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/server/manage/copy"),
      body: { id },
      requiresAuth: true
    });
  }

  public async sortNodes(orders: Array<{ id: number; order: number }>): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/server/manage/sort"),
      body: orders,
      requiresAuth: true
    });
  }

  public async batchDeleteNodes(ids: number[]): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/server/manage/batchDelete"),
      body: { ids },
      requiresAuth: true
    });
  }

  public async batchUpdateNodes(params: {
    ids: number[];
    show?: 0 | 1;
    enabled?: boolean;
    machine_id?: number | null;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/server/manage/batchUpdate"),
      body: params,
      requiresAuth: true
    });
  }

  public async resetNodeTraffic(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/server/manage/resetTraffic"),
      body: { id },
      requiresAuth: true
    });
  }

  public async batchResetNodeTraffic(ids: number[]): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/server/manage/batchResetTraffic"),
      body: { ids },
      requiresAuth: true
    });
  }

  public async generateEchKey(publicName?: string): Promise<{ key: string; config: string }> {
    return this.http.request<{ key: string; config: string }>({
      method: "GET",
      path: this.adminPath("/server/manage/generateEchKey"),
      query: publicName ? { public_name: publicName } : undefined,
      requiresAuth: true
    });
  }

  public async listServerGroups(): Promise<AdminServerGroup[]> {
    return this.http.request<AdminServerGroup[]>({
      method: "GET",
      path: this.adminPath("/server/group/fetch"),
      requiresAuth: true
    });
  }

  public async saveServerGroup(params: { id?: number; name: string }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/server/group/save"),
      body: params,
      requiresAuth: true
    });
  }

  public async deleteServerGroup(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/server/group/drop"),
      body: { id },
      requiresAuth: true
    });
  }

  public async listServerRoutes(): Promise<AdminServerRoute[]> {
    return this.http.request<AdminServerRoute[]>({
      method: "GET",
      path: this.adminPath("/server/route/fetch"),
      requiresAuth: true
    });
  }

  public async saveServerRoute(params: {
    id?: number;
    remarks: string;
    match: string[];
    action: "block" | "direct" | "dns" | "proxy";
    action_value?: string | null;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/server/route/save"),
      body: params,
      requiresAuth: true
    });
  }

  public async deleteServerRoute(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/server/route/drop"),
      body: { id },
      requiresAuth: true
    });
  }

  public async listMachines(): Promise<AdminServerMachine[]> {
    return this.http.request<AdminServerMachine[]>({
      method: "GET",
      path: this.adminPath("/server/machine/fetch"),
      requiresAuth: true
    });
  }

  public async saveMachine(params: {
    id?: number;
    name: string;
    notes?: string | null;
    is_active?: boolean;
  }): Promise<boolean | { id: number; token: string; install_command: string }> {
    return this.http.request({
      method: "POST",
      path: this.adminPath("/server/machine/save"),
      body: params,
      requiresAuth: true
    });
  }

  public async deleteMachine(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/server/machine/drop"),
      body: { id },
      requiresAuth: true
    });
  }

  public async getMachineToken(id: number): Promise<{ token: string }> {
    return this.http.request<{ token: string }>({
      method: "GET",
      path: this.adminPath("/server/machine/getToken"),
      query: { id },
      requiresAuth: true
    });
  }

  public async resetMachineToken(id: number): Promise<{ token: string }> {
    return this.http.request<{ token: string }>({
      method: "POST",
      path: this.adminPath("/server/machine/resetToken"),
      body: { id },
      requiresAuth: true
    });
  }

  public async getMachineInstallCommand(id: number): Promise<{ command: string }> {
    return this.http.request<{ command: string }>({
      method: "GET",
      path: this.adminPath("/server/machine/installCommand"),
      query: { id },
      requiresAuth: true
    });
  }

  public async listMachineNodes(machineId: number): Promise<Array<Record<string, unknown>>> {
    return this.http.request<Array<Record<string, unknown>>>({
      method: "GET",
      path: this.adminPath("/server/machine/nodes"),
      query: { machine_id: machineId },
      requiresAuth: true
    });
  }

  public async getMachineLoadHistory(params: {
    machine_id: number;
    limit?: number;
    range_hours?: number;
  }): Promise<Array<Record<string, unknown>>> {
    return this.http.request<Array<Record<string, unknown>>>({
      method: "GET",
      path: this.adminPath("/server/machine/history"),
      query: params,
      requiresAuth: true
    });
  }

  // ==================== Orders ====================

  public async listOrders(params?: {
    current?: number;
    pageSize?: number;
    is_commission?: boolean;
    filter?: AdminFilterCondition[];
    sort?: AdminSortCondition[];
  }): Promise<PaginatedResponse<AdminOrderRecord>> {
    return this.http.request<PaginatedResponse<AdminOrderRecord>>({
      method: "POST",
      path: this.adminPath("/order/fetch"),
      body: {
        current: params?.current ?? 1,
        pageSize: params?.pageSize ?? 10,
        is_commission: params?.is_commission,
        filter: params?.filter,
        sort: params?.sort
      },
      requiresAuth: true
    });
  }

  public async getOrderDetail(id: number): Promise<AdminOrderRecord> {
    return this.http.request<AdminOrderRecord>({
      method: "POST",
      path: this.adminPath("/order/detail"),
      body: { id },
      requiresAuth: true
    });
  }

  /**
   * Assigns an order manually to a user and returns the new `trade_no`.
   * Note: `total_amount` is in cents (integer).
   */
  public async assignOrder(params: {
    email: string;
    plan_id: number;
    period: string;
    total_amount: number;
  }): Promise<string> {
    return this.http.request<string>({
      method: "POST",
      path: this.adminPath("/order/assign"),
      body: {
        email: params.email,
        plan_id: params.plan_id,
        period: normalizeOrderPeriod(params.period),
        total_amount: params.total_amount
      },
      requiresAuth: true
    });
  }

  public async markOrderPaid(tradeNo: string): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/order/paid"),
      body: { trade_no: tradeNo },
      requiresAuth: true
    });
  }

  public async cancelOrder(tradeNo: string): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/order/cancel"),
      body: { trade_no: tradeNo },
      requiresAuth: true
    });
  }

  public async updateOrder(params: {
    trade_no: string;
    commission_status: 0 | 1 | 3;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/order/update"),
      body: params,
      requiresAuth: true
    });
  }

  // ==================== Tickets ====================

  public async listTickets(params?: {
    current?: number;
    pageSize?: number;
    status?: 0 | 1;
    reply_status?: number[];
    email?: string;
    filter?: AdminFilterCondition[];
    sort?: AdminSortCondition[];
  }): Promise<{ data: AdminTicketRecord[]; total: number }> {
    return this.http.request<{ data: AdminTicketRecord[]; total: number }>({
      method: "POST",
      path: this.adminPath("/ticket/fetch"),
      body: params ?? { current: 1, pageSize: 10 },
      requiresAuth: true
    });
  }

  public async getTicketDetail(id: number): Promise<AdminTicketRecord> {
    return this.http.request<AdminTicketRecord>({
      method: "GET",
      path: this.adminPath("/ticket/fetch"),
      query: { id },
      requiresAuth: true
    });
  }

  public async replyTicket(params: { id: number; message: string }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/ticket/reply"),
      body: params,
      requiresAuth: true
    });
  }

  public async closeTicket(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/ticket/close"),
      body: { id },
      requiresAuth: true
    });
  }

  // ==================== Notices ====================

  public async listNotices(): Promise<AdminNoticeRecord[]> {
    return this.http.request<AdminNoticeRecord[]>({
      method: "GET",
      path: this.adminPath("/notice/fetch"),
      requiresAuth: true
    });
  }

  public async saveNotice(params: {
    id?: number;
    title: string;
    content: string;
    img_url?: string | null;
    tags?: string[] | null;
    show?: boolean | 0 | 1;
    popup?: boolean | 0 | 1;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/notice/save"),
      body: params,
      requiresAuth: true
    });
  }

  public async toggleNoticeShow(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/notice/show"),
      body: { id },
      requiresAuth: true
    });
  }

  public async deleteNotice(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/notice/drop"),
      body: { id },
      requiresAuth: true
    });
  }

  public async sortNotices(ids: number[]): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/notice/sort"),
      body: { ids },
      requiresAuth: true
    });
  }

  // ==================== Coupons ====================

  public async listCoupons(params?: {
    current?: number;
    pageSize?: number;
    filter?: AdminFilterCondition[];
    sort?: AdminSortCondition[];
  }): Promise<PaginatedResponse<AdminCouponRecord>> {
    return this.http.request<PaginatedResponse<AdminCouponRecord>>({
      method: "POST",
      path: this.adminPath("/coupon/fetch"),
      body: {
        current: params?.current ?? 1,
        pageSize: params?.pageSize ?? 10,
        filter: params?.filter,
        sort: params?.sort
      },
      requiresAuth: true
    });
  }

  /**
   * Creates/updates a coupon, or generates multiple coupons (returns CSV text when `generate_count` is set).
   */
  public async generateCoupon(params: {
    id?: number;
    name: string;
    type: 1 | 2;
    value: number;
    started_at: number;
    ended_at: number;
    code?: string;
    generate_count?: number;
    limit_use?: number | null;
    limit_use_with_user?: number | null;
    limit_plan_ids?: number[] | null;
    limit_period?: string[] | null;
  }): Promise<boolean | string> {
    return this.http.request<boolean | string>({
      method: "POST",
      path: this.adminPath("/coupon/generate"),
      body: params,
      requiresAuth: true
    });
  }

  public async updateCoupon(params: { id: number; show?: boolean }): Promise<unknown> {
    return this.http.request({
      method: "POST",
      path: this.adminPath("/coupon/update"),
      body: params,
      requiresAuth: true
    });
  }

  public async toggleCouponShow(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/coupon/show"),
      body: { id },
      requiresAuth: true
    });
  }

  public async deleteCoupon(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/coupon/drop"),
      body: { id },
      requiresAuth: true
    });
  }

  // ==================== Gift Cards ====================

  public async listGiftCardTemplates(params?: {
    type?: number;
    status?: 0 | 1;
    page?: number;
    per_page?: number;
  }): Promise<PaginatedResponse<Record<string, unknown>>> {
    return this.http.request<PaginatedResponse<Record<string, unknown>>>({
      method: "GET",
      path: this.adminPath("/gift-card/templates"),
      query: params,
      requiresAuth: true
    });
  }

  public async createGiftCardTemplate(params: {
    name: string;
    type: number;
    rewards: Record<string, unknown>;
    description?: string;
    status?: boolean;
    conditions?: Record<string, unknown>;
    limits?: Record<string, unknown>;
    special_config?: Record<string, unknown>;
    icon?: string;
    background_image?: string;
    theme_color?: string;
    sort?: number;
  }): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "POST",
      path: this.adminPath("/gift-card/create-template"),
      body: params,
      requiresAuth: true
    });
  }

  public async updateGiftCardTemplate(
    params: { id: number } & Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "POST",
      path: this.adminPath("/gift-card/update-template"),
      body: params,
      requiresAuth: true
    });
  }

  public async deleteGiftCardTemplate(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/gift-card/delete-template"),
      body: { id },
      requiresAuth: true
    });
  }

  public async generateGiftCardCodes(params: {
    template_id: number;
    count: number;
    prefix?: string;
    expires_hours?: number;
    max_usage?: number;
    download_csv?: boolean;
  }): Promise<unknown> {
    return this.http.request({
      method: "POST",
      path: this.adminPath("/gift-card/generate-codes"),
      body: params,
      responseType: params.download_csv ? "text" : "json",
      requiresAuth: true
    });
  }

  public async listGiftCardCodes(params?: {
    template_id?: number;
    batch_id?: string;
    status?: 0 | 1 | 2 | 3;
    page?: number;
    per_page?: number;
  }): Promise<PaginatedResponse<Record<string, unknown>>> {
    return this.http.request<PaginatedResponse<Record<string, unknown>>>({
      method: "GET",
      path: this.adminPath("/gift-card/codes"),
      query: params,
      requiresAuth: true
    });
  }

  public async toggleGiftCardCode(params: {
    id: number;
    action: "enable" | "disable";
  }): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "POST",
      path: this.adminPath("/gift-card/toggle-code"),
      body: params,
      requiresAuth: true
    });
  }

  public async updateGiftCardCode(params: {
    id: number;
    expires_at?: number | null;
    max_usage?: number;
    status?: 0 | 1 | 2 | 3;
  }): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "POST",
      path: this.adminPath("/gift-card/update-code"),
      body: params,
      requiresAuth: true
    });
  }

  public async deleteGiftCardCode(id: number): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "POST",
      path: this.adminPath("/gift-card/delete-code"),
      body: { id },
      requiresAuth: true
    });
  }

  public async exportGiftCardCodes(batchId: string): Promise<string> {
    return this.http.request<string>({
      method: "GET",
      path: this.adminPath("/gift-card/export-codes"),
      query: { batch_id: batchId },
      responseType: "text",
      requiresAuth: true
    });
  }

  public async listGiftCardUsages(params?: {
    template_id?: number;
    user_id?: number;
    page?: number;
    per_page?: number;
  }): Promise<PaginatedResponse<Record<string, unknown>>> {
    return this.http.request<PaginatedResponse<Record<string, unknown>>>({
      method: "GET",
      path: this.adminPath("/gift-card/usages"),
      query: params,
      requiresAuth: true
    });
  }

  public async getGiftCardStatistics(params?: {
    start_date?: string;
    end_date?: string;
  }): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "GET",
      path: this.adminPath("/gift-card/statistics"),
      query: params,
      requiresAuth: true
    });
  }

  public async getGiftCardTypes(): Promise<Record<string, string>> {
    return this.http.request<Record<string, string>>({
      method: "GET",
      path: this.adminPath("/gift-card/types"),
      requiresAuth: true
    });
  }

  // ==================== Knowledge Base ====================

  public async listKnowledge(): Promise<Array<Record<string, unknown>>> {
    return this.http.request<Array<Record<string, unknown>>>({
      method: "GET",
      path: this.adminPath("/knowledge/fetch"),
      requiresAuth: true
    });
  }

  public async getKnowledgeDetail(id: number): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "GET",
      path: this.adminPath("/knowledge/fetch"),
      query: { id },
      requiresAuth: true
    });
  }

  public async getKnowledgeCategories(): Promise<string[]> {
    return this.http.request<string[]>({
      method: "GET",
      path: this.adminPath("/knowledge/getCategory"),
      requiresAuth: true
    });
  }

  public async saveKnowledge(params: {
    id?: number;
    category: string;
    language: string;
    title: string;
    body: string;
    show?: boolean;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/knowledge/save"),
      body: params,
      requiresAuth: true
    });
  }

  public async toggleKnowledgeShow(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/knowledge/show"),
      body: { id },
      requiresAuth: true
    });
  }

  public async deleteKnowledge(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/knowledge/drop"),
      body: { id },
      requiresAuth: true
    });
  }

  public async sortKnowledge(ids: number[]): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/knowledge/sort"),
      body: { ids },
      requiresAuth: true
    });
  }

  // ==================== Payments ====================

  public async listPayments(): Promise<AdminPaymentRecord[]> {
    return this.http.request<AdminPaymentRecord[]>({
      method: "GET",
      path: this.adminPath("/payment/fetch"),
      requiresAuth: true
    });
  }

  public async getPaymentMethods(): Promise<string[]> {
    return this.http.request<string[]>({
      method: "GET",
      path: this.adminPath("/payment/getPaymentMethods"),
      requiresAuth: true
    });
  }

  public async getPaymentForm(params: {
    payment: string;
    id?: number;
  }): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "POST",
      path: this.adminPath("/payment/getPaymentForm"),
      body: params,
      requiresAuth: true
    });
  }

  public async savePayment(params: {
    id?: number;
    name: string;
    payment: string;
    config: Record<string, unknown>;
    icon?: string | null;
    notify_domain?: string | null;
    handling_fee_fixed?: number | null;
    handling_fee_percent?: number | null;
  }): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/payment/save"),
      body: params,
      requiresAuth: true
    });
  }

  public async togglePaymentEnable(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/payment/show"),
      body: { id },
      requiresAuth: true
    });
  }

  public async deletePayment(id: number): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/payment/drop"),
      body: { id },
      requiresAuth: true
    });
  }

  public async sortPayments(ids: number[]): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/payment/sort"),
      body: { ids },
      requiresAuth: true
    });
  }

  // ==================== Themes ====================

  public async getThemes(): Promise<{ themes: unknown; active: string }> {
    return this.http.request<{ themes: unknown; active: string }>({
      method: "GET",
      path: this.adminPath("/theme/getThemes"),
      requiresAuth: true
    });
  }

  public async getThemeConfig(name: string): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "POST",
      path: this.adminPath("/theme/getThemeConfig"),
      body: { name },
      requiresAuth: true
    });
  }

  public async saveThemeConfig(params: {
    name: string;
    config: Record<string, unknown>;
  }): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "POST",
      path: this.adminPath("/theme/saveThemeConfig"),
      body: params,
      requiresAuth: true
    });
  }

  public async deleteTheme(name: string): Promise<boolean> {
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/theme/delete"),
      body: { name },
      requiresAuth: true
    });
  }

  public async uploadThemeZip(zipFilePath: string): Promise<boolean> {
    const buffer = fs.readFileSync(zipFilePath);
    const filename = path.basename(zipFilePath);
    const formData = new FormData();
    formData.append("file", new Blob([buffer], { type: "application/zip" }), filename);
    return this.http.request<boolean>({
      method: "POST",
      path: this.adminPath("/theme/upload"),
      formData,
      requiresAuth: true
    });
  }

  // ==================== Plugins ====================

  public async getPluginTypes(): Promise<Array<Record<string, unknown>>> {
    return this.http.request<Array<Record<string, unknown>>>({
      method: "GET",
      path: this.adminPath("/plugin/types"),
      requiresAuth: true
    });
  }

  public async listPlugins(type?: string): Promise<AdminPluginRecord[]> {
    return this.http.request<AdminPluginRecord[]>({
      method: "GET",
      path: this.adminPath("/plugin/getPlugins"),
      query: type ? { type } : undefined,
      requiresAuth: true
    });
  }

  public async installPlugin(code: string): Promise<unknown> {
    return this.http.request({
      method: "POST",
      path: this.adminPath("/plugin/install"),
      body: { code },
      requiresAuth: true
    });
  }

  public async uninstallPlugin(code: string): Promise<unknown> {
    return this.http.request({
      method: "POST",
      path: this.adminPath("/plugin/uninstall"),
      body: { code },
      requiresAuth: true
    });
  }

  public async enablePlugin(code: string): Promise<unknown> {
    return this.http.request({
      method: "POST",
      path: this.adminPath("/plugin/enable"),
      body: { code },
      requiresAuth: true
    });
  }

  public async disablePlugin(code: string): Promise<unknown> {
    return this.http.request({
      method: "POST",
      path: this.adminPath("/plugin/disable"),
      body: { code },
      requiresAuth: true
    });
  }

  public async upgradePlugin(code: string): Promise<unknown> {
    return this.http.request({
      method: "POST",
      path: this.adminPath("/plugin/upgrade"),
      body: { code },
      requiresAuth: true
    });
  }

  public async deletePlugin(code: string): Promise<unknown> {
    return this.http.request({
      method: "POST",
      path: this.adminPath("/plugin/delete"),
      body: { code },
      requiresAuth: true
    });
  }

  public async getPluginConfig(code: string): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "GET",
      path: this.adminPath("/plugin/config"),
      query: { code },
      requiresAuth: true
    });
  }

  public async updatePluginConfig(params: {
    code: string;
    config: Record<string, unknown>;
  }): Promise<unknown> {
    return this.http.request({
      method: "POST",
      path: this.adminPath("/plugin/config"),
      body: params,
      requiresAuth: true
    });
  }

  public async uploadPluginZip(zipFilePath: string): Promise<unknown> {
    const buffer = fs.readFileSync(zipFilePath);
    const filename = path.basename(zipFilePath);
    const formData = new FormData();
    formData.append("file", new Blob([buffer], { type: "application/zip" }), filename);
    return this.http.request({
      method: "POST",
      path: this.adminPath("/plugin/upload"),
      formData,
      requiresAuth: true
    });
  }

  // ==================== Traffic Reset ====================

  public async listTrafficResetLogs(params?: {
    user_id?: number;
    user_email?: string;
    reset_type?: string;
    trigger_source?: string;
    start_date?: string;
    end_date?: string;
    page?: number;
    per_page?: number;
  }): Promise<{
    data: Array<Record<string, unknown>>;
    pagination: { current_page: number; last_page: number; per_page: number; total: number };
  }> {
    return this.http.request({
      method: "GET",
      path: this.adminPath("/traffic-reset/logs"),
      query: params,
      requiresAuth: true
    });
  }

  public async getTrafficResetStats(days = 30): Promise<Record<string, number>> {
    return this.http.request<Record<string, number>>({
      method: "GET",
      path: this.adminPath("/traffic-reset/stats"),
      query: { days },
      requiresAuth: true
    });
  }

  public async getUserTrafficResetHistory(
    userId: number,
    limit = 10
  ): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "GET",
      path: this.adminPath(`/traffic-reset/user/${userId}/history`),
      query: { limit },
      requiresAuth: true
    });
  }

  public async resetUserTraffic(params: {
    user_id: number;
    reason?: string;
  }): Promise<Record<string, unknown>> {
    return this.http.request<Record<string, unknown>>({
      method: "POST",
      path: this.adminPath("/traffic-reset/reset-user"),
      body: params,
      requiresAuth: true
    });
  }
}
