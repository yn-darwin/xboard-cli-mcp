export interface AdminFilterCondition {
  id: string;
  value: string | number | boolean | Array<string | number>;
  logic?: "and" | "or";
}

export interface AdminSortCondition {
  id: string;
  desc?: boolean;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  current_page?: number;
  per_page?: number;
  last_page?: number;
}

export interface AdminAuthData {
  token: string;
  auth_data: string;
  is_admin: boolean | number;
}

export type BulkUserScope = "selected" | "filtered" | "all";

export interface AdminUserRecord {
  id: number;
  invite_user_id?: number | null;
  telegram_id?: number | string | null;
  email: string;
  balance: number;
  commission_type?: number;
  commission_rate?: number | null;
  commission_balance: number;
  t?: number;
  u: number;
  d: number;
  total_used?: number;
  transfer_enable: number;
  banned: number | boolean;
  is_admin: number | boolean;
  is_staff?: number | boolean;
  last_login_at?: number | null;
  remarks?: string | null;
  group_id?: number | null;
  plan_id?: number | null;
  speed_limit?: number | null;
  device_limit?: number | null;
  remind_expire?: number | boolean;
  remind_traffic?: number | boolean;
  token: string;
  uuid: string;
  expired_at?: number | null;
  created_at: number;
  updated_at?: number;
  subscribe_url?: string;
  plan?: { id: number; name: string } | null;
  group?: { id: number; name: string } | null;
  invite_user?: { id: number; email: string } | null;
  [key: string]: unknown;
}

export interface AdminPlanRecord {
  id: number;
  group_id?: number | null;
  transfer_enable: number;
  name: string;
  prices?: Record<string, number | null>;
  speed_limit?: number | null;
  device_limit?: number | null;
  capacity_limit?: number | null;
  show: boolean | number;
  sell?: boolean | number;
  renew: boolean | number;
  sort?: number;
  content?: string | null;
  tags?: string[] | null;
  reset_traffic_method?: number | null;
  users_count?: number;
  active_users_count?: number;
  group?: { id: number; name: string } | null;
  [key: string]: unknown;
}

export type ServerProtocolType =
  | "hysteria"
  | "vless"
  | "trojan"
  | "vmess"
  | "tuic"
  | "shadowsocks"
  | "anytls"
  | "socks"
  | "naive"
  | "http"
  | "mieru";

export interface AdminServerNode {
  id: number;
  type: ServerProtocolType | string;
  code?: string | null;
  parent_id?: number | null;
  machine_id?: number | null;
  group_ids?: number[] | null;
  route_ids?: number[] | null;
  name: string;
  rate: number | string;
  tags?: string[] | null;
  host: string;
  port: string | number;
  server_port: number;
  protocol_settings?: Record<string, unknown>;
  show: number | boolean;
  enabled?: boolean | number;
  sort?: number | null;
  u?: number;
  d?: number;
  total?: number;
  transfer_enable?: number | null;
  is_online?: number;
  online?: number;
  online_conn?: number;
  last_check_at?: number | null;
  last_push_at?: number | null;
  groups?: Array<{ id: number; name: string }>;
  [key: string]: unknown;
}

export interface AdminServerGroup {
  id: number;
  name: string;
  users_count?: number;
  server_count?: number;
  created_at?: number;
  updated_at?: number;
}

export interface AdminServerRoute {
  id: number;
  remarks: string;
  match: string[];
  action: "block" | "direct" | "dns" | "proxy";
  action_value?: string | null;
  created_at?: number;
  updated_at?: number;
}

export interface AdminServerMachine {
  id: number;
  name: string;
  notes?: string | null;
  is_active: boolean | number;
  last_seen_at?: number | null;
  load_status?: Record<string, unknown> | null;
  servers_count?: number;
  created_at?: number;
  updated_at?: number;
}

export interface AdminOrderRecord {
  id: number;
  invite_user_id?: number | null;
  user_id: number;
  plan_id: number;
  coupon_id?: number | null;
  payment_id?: number | null;
  type: number;
  period: string;
  trade_no: string;
  callback_no?: string | null;
  total_amount: number;
  handling_amount?: number | null;
  discount_amount?: number | null;
  surplus_amount?: number | null;
  refund_amount?: number | null;
  balance_amount?: number | null;
  status: number;
  commission_status: number;
  commission_balance: number;
  paid_at?: number | null;
  created_at: number;
  updated_at?: number;
  plan?: { id: number; name: string } | null;
  user?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface AdminTicketRecord {
  id: number;
  user_id: number;
  subject: string;
  level: number;
  status: number;
  reply_status: number;
  created_at: number;
  updated_at: number;
  user?: AdminUserRecord;
  messages?: Array<{
    id: number;
    user_id: number;
    ticket_id: number;
    message: string;
    created_at: number;
  }>;
}

export interface AdminNoticeRecord {
  id: number;
  title: string;
  content: string;
  show: boolean | number;
  popup?: boolean | number;
  img_url?: string | null;
  tags?: string[] | null;
  sort?: number | null;
  created_at: number;
  updated_at: number;
}

export interface AdminCouponRecord {
  id: number;
  code: string;
  name: string;
  type: 1 | 2;
  value: number;
  show: boolean | number;
  limit_use?: number | null;
  limit_use_with_user?: number | null;
  limit_plan_ids?: number[] | string[] | null;
  limit_period?: string[] | null;
  started_at: number;
  ended_at: number;
  created_at: number;
  updated_at: number;
}

export interface AdminPaymentRecord {
  id: number;
  uuid: string;
  payment: string;
  name: string;
  icon?: string | null;
  config: Record<string, unknown>;
  notify_domain?: string | null;
  notify_url?: string;
  handling_fee_fixed?: number | null;
  handling_fee_percent?: number | null;
  enable: boolean | number;
  sort?: number | null;
  created_at?: number;
  updated_at?: number;
}

export interface AdminPluginRecord {
  code: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  type: string;
  is_installed: boolean;
  is_enabled: boolean;
  is_protected: boolean;
  can_be_deleted: boolean;
  need_upgrade: boolean;
  config?: Record<string, unknown>;
  readme?: string;
  [key: string]: unknown;
}
