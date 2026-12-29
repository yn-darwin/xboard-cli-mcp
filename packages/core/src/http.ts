import { XboardApiError, XboardConfigError } from "./errors.js";

export type FetchLike = typeof globalThis.fetch;

export interface XboardHttpClientOptions {
  baseUrl: string;
  token?: string;
  timeoutMs?: number;
  userAgent?: string;
  defaultHeaders?: Record<string, string>;
  fetch?: FetchLike;
  /**
   * Optional lazy authenticator (e.g. email + password login) invoked automatically
   * when `requiresAuth` is true and no token is present, or once upon 401/403 token expiry.
   */
  authenticate?: () => Promise<string>;
}

export interface HttpRequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  query?: Record<string, unknown>;
  body?: unknown;
  formData?: FormData;
  headers?: Record<string, string>;
  responseType?: "json" | "text" | "bytes";
  unwrap?: boolean;
  requiresAuth?: boolean;
}

export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) {
    throw new XboardConfigError("Xboard base URL cannot be empty.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new XboardConfigError(`Invalid Xboard base URL: "${rawUrl}". Must include http:// or https://.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new XboardConfigError(`Unsupported URL protocol "${parsed.protocol}". Use http:// or https://.`);
  }
  return trimmed;
}

export function normalizeBearerToken(rawToken: string): string {
  const trimmed = rawToken.trim();
  if (!trimmed) {
    return "";
  }
  if (/^bearer\s+/i.test(trimmed)) {
    return `Bearer ${trimmed.replace(/^bearer\s+/i, "").trim()}`;
  }
  return `Bearer ${trimmed}`;
}

function appendFormParams(searchParams: URLSearchParams, prefix: string, value: unknown): void {
  if (value === undefined || value === null) {
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      appendFormParams(searchParams, `${prefix}[${index}]`, item);
    });
    return;
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      appendFormParams(searchParams, `${prefix}[${k}]`, v);
    }
    return;
  }
  if (typeof value === "boolean") {
    searchParams.append(prefix, value ? "1" : "0");
    return;
  }
  searchParams.append(prefix, String(value));
}

export function buildUrl(baseUrl: string, path: string, query?: Record<string, unknown>): string {
  const normalizedBase = normalizeBaseUrl(baseUrl);
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(`${normalizedBase}${normalizedPath}`);

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) {
        continue;
      }
      if (Array.isArray(value) || typeof value === "object") {
        appendFormParams(url.searchParams, key, value);
      } else if (typeof value === "boolean") {
        url.searchParams.append(key, value ? "1" : "0");
      } else {
        url.searchParams.append(key, String(value));
      }
    }
  }

  return url.toString();
}

export class XboardHttpClient {
  public readonly baseUrl: string;
  private token?: string;
  private readonly timeoutMs: number;
  private readonly userAgent: string;
  private readonly defaultHeaders: Record<string, string>;
  private readonly fetchImpl: FetchLike;
  private authenticateFn?: () => Promise<string>;
  private inflightAuth?: Promise<string>;

  constructor(options: XboardHttpClientOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.token = options.token ? normalizeBearerToken(options.token) : undefined;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.userAgent = options.userAgent ?? "xboard-sdk/0.1.0";
    this.defaultHeaders = options.defaultHeaders ?? {};
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.authenticateFn = options.authenticate;
  }

  public setAuthenticator(fn?: () => Promise<string>): void {
    this.authenticateFn = fn;
  }

  private async runAuthenticate(): Promise<string> {
    if (!this.authenticateFn) {
      throw new XboardConfigError("No authenticator configured.");
    }
    if (!this.inflightAuth) {
      this.inflightAuth = this.authenticateFn()
        .then((newToken) => {
          const normalized = normalizeBearerToken(newToken);
          this.token = normalized;
          return normalized;
        })
        .finally(() => {
          this.inflightAuth = undefined;
        });
    }
    return this.inflightAuth;
  }

  public setToken(token?: string): void {
    this.token = token ? normalizeBearerToken(token) : undefined;
  }

  public getToken(): string | undefined {
    return this.token;
  }

  public async request<T = unknown>(options: HttpRequestOptions): Promise<T> {
    return this.executeRequest<T>(options, false);
  }

  private async executeRequest<T = unknown>(
    options: HttpRequestOptions,
    isRetryAfterAuth: boolean
  ): Promise<T> {
    const method = options.method ?? "GET";
    const responseType = options.responseType ?? "json";
    const unwrap = options.unwrap ?? true;

    if (options.requiresAuth && !this.token) {
      if (this.authenticateFn) {
        await this.runAuthenticate();
      } else {
        throw new XboardConfigError(
          "Authentication is required. Run `auth login` with email & password, or provide --token / --email & --password / XBOARD_*_EMAIL & XBOARD_*_PASSWORD."
        );
      }
    }

    const url = buildUrl(this.baseUrl, options.path, options.query);
    const headers: Record<string, string> = {
      Accept: responseType === "json" ? "application/json" : "*/*",
      "User-Agent": this.userAgent,
      ...this.defaultHeaders,
      ...options.headers
    };

    if (this.token && !headers.Authorization && !headers.authorization) {
      headers.Authorization = this.token;
    }

    let requestBody: RequestInit["body"];
    if (options.formData) {
      requestBody = options.formData;
    } else if (options.body !== undefined) {
      headers["Content-Type"] = headers["Content-Type"] ?? "application/json";
      requestBody = JSON.stringify(options.body);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers,
        body: requestBody,
        redirect: "manual",
        signal: controller.signal
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw new XboardApiError(`Request timed out after ${this.timeoutMs}ms`, {
          httpStatus: 408,
          endpoint: options.path,
          method
        });
      }
      throw new XboardApiError(
        `Network request failed: ${err instanceof Error ? err.message : String(err)}`,
        {
          httpStatus: 0,
          endpoint: options.path,
          method
        }
      );
    } finally {
      clearTimeout(timer);
    }

    // Automatic re-authentication with email & password if an existing Bearer token expired
    if (
      options.requiresAuth &&
      !isRetryAfterAuth &&
      this.authenticateFn &&
      (response.status === 401 || response.status === 403)
    ) {
      await this.runAuthenticate();
      return this.executeRequest<T>(options, true);
    }

    // Handle 3xx redirects cleanly (e.g. token2Login)
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (responseType === "text") {
        return (location ?? "") as unknown as T;
      }
      return { redirect_url: location, status: response.status } as unknown as T;
    }

    if (responseType === "bytes") {
      if (!response.ok) {
        const errText = await response.text().catch(() => "");
        this.throwFromErrorPayload(errText, response.status, options.path, method);
      }
      const buffer = new Uint8Array(await response.arrayBuffer());
      return buffer as unknown as T;
    }

    const rawText = await response.text();

    if (responseType === "text") {
      if (!response.ok) {
        this.throwFromErrorPayload(rawText, response.status, options.path, method);
      }
      return rawText as unknown as T;
    }

    let parsed: unknown = null;
    if (rawText.trim().length > 0) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        if (!response.ok) {
          throw new XboardApiError(rawText || `HTTP ${response.status}`, {
            httpStatus: response.status,
            endpoint: options.path,
            method,
            rawBody: rawText
          });
        }
        // Some Xboard endpoints (e.g. coupon multiGenerate CSV or YAML config) return plain text even on 200
        return rawText as unknown as T;
      }
    }

    if (!response.ok) {
      this.throwFromParsedJson(parsed, response.status, options.path, method);
    }

    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      if (obj.status === "fail") {
        this.throwFromParsedJson(parsed, response.status, options.path, method);
      }

      if (!unwrap) {
        return parsed as T;
      }

      // Preserve sibling metadata for paginated, checkout, or ranked responses
      const hasPaginationOrMeta =
        "total" in obj ||
        "pagination" in obj ||
        "current_page" in obj ||
        "last_page" in obj ||
        "type" in obj;

      if (!hasPaginationOrMeta && "data" in obj) {
        return obj.data as T;
      }
    }

    return parsed as T;
  }

  private throwFromErrorPayload(
    rawText: string,
    httpStatus: number,
    endpoint: string,
    method: string
  ): never {
    try {
      const parsed = JSON.parse(rawText);
      this.throwFromParsedJson(parsed, httpStatus, endpoint, method);
    } catch (e) {
      if (e instanceof XboardApiError) {
        throw e;
      }
      throw new XboardApiError(rawText.trim() || `HTTP ${httpStatus} error`, {
        httpStatus,
        endpoint,
        method,
        rawBody: rawText
      });
    }
  }

  private throwFromParsedJson(
    parsed: unknown,
    httpStatus: number,
    endpoint: string,
    method: string
  ): never {
    if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      const errors =
        obj.errors && typeof obj.errors === "object"
          ? (obj.errors as Record<string, string[]>)
          : undefined;
      let message =
        (typeof obj.message === "string" && obj.message) ||
        (typeof obj.error === "string" && obj.error) ||
        `HTTP ${httpStatus} error`;

      if (errors) {
        const firstKey = Object.keys(errors)[0];
        const firstErr = firstKey ? errors[firstKey]?.[0] : undefined;
        if (firstErr && !message.includes(firstErr)) {
          message = `${message} (${firstErr})`;
        }
      }

      throw new XboardApiError(message, {
        httpStatus,
        endpoint,
        method,
        errors,
        rawBody: parsed
      });
    }

    throw new XboardApiError(`HTTP ${httpStatus} error`, {
      httpStatus,
      endpoint,
      method,
      rawBody: parsed
    });
  }
}
