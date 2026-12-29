export interface AuthData {
  token: string;
  auth_data: string;
  is_admin?: boolean | number | null;
}

export interface GuestConfig {
  tos_url?: string | null;
  is_email_verify: number;
  is_invite_force: number;
  email_whitelist_suffix: string[] | number;
  is_captcha: number;
  captcha_type?: string;
  recaptcha_site_key?: string | null;
  recaptcha_v3_site_key?: string | null;
  recaptcha_v3_score_threshold?: number;
  turnstile_site_key?: string | null;
  app_description?: string | null;
  app_url?: string | null;
  logo?: string | null;
  [key: string]: unknown;
}

export interface UserCommConfig {
  is_telegram: number;
  telegram_discuss_link?: string | null;
  stripe_pk?: string | null;
  withdraw_methods: string[];
  withdraw_close: number;
  currency: string;
  currency_symbol: string;
  commission_distribution_enable: number;
  commission_distribution_l1?: number | null;
  commission_distribution_l2?: number | null;
  commission_distribution_l3?: number | null;
}

export interface UserInfo {
  email: string;
  transfer_enable: number;
  last_login_at?: number | null;
  created_at: number;
  banned: number | boolean;
  remind_expire: number | boolean;
  remind_traffic: number | boolean;
  expired_at?: number | null;
  balance: number;
  commission_balance: number;
  plan_id?: number | null;
  discount?: number | null;
  commission_rate?: number | null;
  telegram_id?: number | string | null;
  uuid: string;
  avatar_url?: string;
}

export interface UserPlan {
  id: number;
  group_id?: number | null;
  transfer_enable: number;
  name: string;
  speed_limit?: number | null;
  device_limit?: number | null;
  show?: boolean | number;
  sort?: number | null;
  renew?: boolean | number;
  sell?: boolean | number;
  content?: string | null;
  tags?: string[] | null;
  prices?: Record<string, number | null>;
  month_price?: number | null;
  quarter_price?: number | null;
  half_year_price?: number | null;
  year_price?: number | null;
  two_year_price?: number | null;
  three_year_price?: number | null;
  onetime_price?: number | null;
  reset_price?: number | null;
  capacity_limit?: number | null;
  reset_traffic_method?: number | null;
  [key: string]: unknown;
}

export interface UserSubscription {
  plan_id?: number | null;
  token: string;
  expired_at?: number | null;
  u: number;
  d: number;
  transfer_enable: number;
  email: string;
  uuid: string;
  device_limit?: number | null;
  speed_limit?: number | null;
  next_reset_at?: number | null;
  reset_day?: number | null;
  subscribe_url: string;
  plan?: UserPlan | null;
}

export interface UserSession {
  id: number;
  name: string;
  abilities?: string[];
  last_used_at?: string | null;
  expires_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface UserOrder {
  id?: number;
  invite_user_id?: number | null;
  user_id?: number;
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
  surplus_order_ids?: number[] | null;
  status: number;
  commission_status?: number;
  commission_balance?: number;
  paid_at?: number | null;
  created_at: number;
  updated_at?: number;
  plan?: UserPlan;
  try_out_plan_id?: number;
  [key: string]: unknown;
}

export interface PaymentMethodItem {
  id: number;
  name: string;
  payment: string;
  icon?: string | null;
  handling_fee_fixed?: number | null;
  handling_fee_percent?: number | null;
}

export interface CheckoutResult {
  type: number;
  data: string | boolean;
}

export interface UserNode {
  id: number;
  type: string;
  name: string;
  rate: string | number;
  tags?: string[] | null;
  is_online?: number | boolean;
  cache_key?: string;
  last_check_at?: string | number | null;
  [key: string]: unknown;
}

export interface UserTicketMessage {
  id: number;
  user_id?: number;
  ticket_id: number;
  message: string;
  is_me?: boolean;
  created_at: number;
  updated_at?: number;
}

export interface UserTicket {
  id: number;
  user_id?: number;
  subject: string;
  level: number;
  status: number;
  reply_status?: number;
  message?: UserTicketMessage[];
  created_at: number;
  updated_at: number;
}

export interface UserNotice {
  id: number;
  title: string;
  content: string;
  show?: boolean | number;
  img_url?: string | null;
  tags?: string[] | null;
  created_at: number;
  updated_at: number;
}

export interface InviteCodeItem {
  id?: number;
  user_id?: number;
  code: string;
  status: number;
  pv: number;
  created_at: number;
  updated_at?: number;
}

export interface InviteSummary {
  codes: InviteCodeItem[];
  /** [registeredUsers, earnedCommission, pendingCommission, commissionRatePercent, availableCommission] */
  stat: [number, number, number, number, number];
}

export interface CommissionDetailItem {
  id: number;
  trade_no: string;
  order_amount: number;
  get_amount: number;
  created_at: number;
}

export interface TrafficLogItem {
  u: number;
  d: number;
  record_at: number;
  user_id?: number;
  server_rate?: string | number;
}

export interface KnowledgeArticle {
  id: number;
  category: string;
  title: string;
  body?: string;
  updated_at: number;
}

export interface GiftCardCheckResult {
  code_info: Record<string, unknown>;
  reward_preview: Record<string, unknown>;
  can_redeem: boolean;
  reason?: string | null;
}

export interface GiftCardRedeemResult {
  message: string;
  rewards: Record<string, unknown>;
  invite_rewards?: Record<string, unknown> | null;
  template_name: string;
}
