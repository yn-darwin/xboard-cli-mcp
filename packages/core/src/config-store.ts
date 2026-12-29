import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { XboardConfigError } from "./errors.js";
import { normalizeBaseUrl, normalizeBearerToken } from "./http.js";

export interface UserProfile {
  baseUrl: string;
  token?: string;
  subscriptionToken?: string;
  email?: string;
  updatedAt?: string;
}

export interface AdminProfile {
  baseUrl: string;
  securePath: string;
  token?: string;
  email?: string;
  updatedAt?: string;
}

export interface ProfileStoreFile<TProfile> {
  activeProfile: string;
  profiles: Record<string, TProfile>;
}

export function getDefaultConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  const xdg = env.XDG_CONFIG_HOME?.trim();
  const baseDir = xdg || path.join(os.homedir(), ".config");
  return path.join(baseDir, "xboard");
}

export class ProfileStore<TProfile> {
  public readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  public load(): ProfileStoreFile<TProfile> {
    if (!fs.existsSync(this.filePath)) {
      return {
        activeProfile: "default",
        profiles: {}
      };
    }

    try {
      const raw = fs.readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<ProfileStoreFile<TProfile>>;
      return {
        activeProfile: typeof parsed.activeProfile === "string" && parsed.activeProfile ? parsed.activeProfile : "default",
        profiles: parsed.profiles && typeof parsed.profiles === "object" ? parsed.profiles : {}
      };
    } catch (err) {
      throw new XboardConfigError(
        `Failed to parse config file at ${this.filePath}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  public save(data: ProfileStoreFile<TProfile>): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const serialized = `${JSON.stringify(data, null, 2)}\n`;
    fs.writeFileSync(this.filePath, serialized, { encoding: "utf8", mode: 0o600 });
  }

  public getProfile(name?: string): { name: string; profile?: TProfile } {
    const state = this.load();
    const resolvedName = name || state.activeProfile || "default";
    return {
      name: resolvedName,
      profile: state.profiles[resolvedName]
    };
  }

  public setProfile(name: string, profile: TProfile, makeActive = true): void {
    const state = this.load();
    state.profiles[name] = profile;
    if (makeActive || !state.activeProfile) {
      state.activeProfile = name;
    }
    this.save(state);
  }

  public useProfile(name: string): void {
    const state = this.load();
    if (!state.profiles[name]) {
      throw new XboardConfigError(`Profile "${name}" does not exist in ${this.filePath}.`);
    }
    state.activeProfile = name;
    this.save(state);
  }

  public removeProfile(name: string): boolean {
    const state = this.load();
    if (!state.profiles[name]) {
      return false;
    }
    delete state.profiles[name];
    if (state.activeProfile === name) {
      const remaining = Object.keys(state.profiles);
      state.activeProfile = remaining[0] ?? "default";
    }
    this.save(state);
    return true;
  }
}

export function createUserProfileStore(
  customPath?: string,
  env: NodeJS.ProcessEnv = process.env
): ProfileStore<UserProfile> {
  const resolvedPath =
    customPath ||
    env.XBOARD_USER_CONFIG_PATH?.trim() ||
    path.join(getDefaultConfigDir(env), "user.json");
  return new ProfileStore<UserProfile>(resolvedPath);
}

export function createAdminProfileStore(
  customPath?: string,
  env: NodeJS.ProcessEnv = process.env
): ProfileStore<AdminProfile> {
  const resolvedPath =
    customPath ||
    env.XBOARD_ADMIN_CONFIG_PATH?.trim() ||
    path.join(getDefaultConfigDir(env), "admin.json");
  return new ProfileStore<AdminProfile>(resolvedPath);
}

export interface AccountCredentials {
  email: string;
  password: string;
}

export interface UserRuntimeOverrides {
  baseUrl?: string;
  token?: string;
  subscriptionToken?: string;
  email?: string;
  password?: string;
  profile?: string;
  configPath?: string;
}

export interface ResolvedUserConfig {
  profileName: string;
  baseUrl: string;
  token?: string;
  subscriptionToken?: string;
  email?: string;
  credentials?: AccountCredentials;
  configPath: string;
}

export function resolveUserConfig(
  overrides: UserRuntimeOverrides = {},
  env: NodeJS.ProcessEnv = process.env
): ResolvedUserConfig {
  const store = createUserProfileStore(overrides.configPath, env);
  const profileName = overrides.profile || env.XBOARD_USER_PROFILE?.trim() || undefined;
  const { name, profile } = store.getProfile(profileName);

  const rawBaseUrl =
    overrides.baseUrl ||
    env.XBOARD_USER_URL?.trim() ||
    env.XBOARD_URL?.trim() ||
    profile?.baseUrl;

  if (!rawBaseUrl) {
    throw new XboardConfigError(
      "Xboard User URL is not configured. Pass --url, set XBOARD_USER_URL (or XBOARD_URL), or run `xboard-user auth login`."
    );
  }

  const emailInput = overrides.email || env.XBOARD_USER_EMAIL?.trim();
  const passwordInput = overrides.password || env.XBOARD_USER_PASSWORD;
  const credentials =
    emailInput && passwordInput ? { email: emailInput, password: passwordInput } : undefined;

  // If explicit email+password overrides are passed via flags/env without an explicit token flag/env,
  // let credentials authenticate freshly rather than using a stale profile token from another account.
  const explicitToken = overrides.token || env.XBOARD_USER_TOKEN?.trim();
  const rawToken = explicitToken || (credentials ? undefined : profile?.token);

  const subscriptionToken =
    overrides.subscriptionToken ||
    env.XBOARD_USER_SUB_TOKEN?.trim() ||
    (credentials ? undefined : profile?.subscriptionToken);

  return {
    profileName: name,
    baseUrl: normalizeBaseUrl(rawBaseUrl),
    token: rawToken ? normalizeBearerToken(rawToken) : undefined,
    subscriptionToken,
    email: emailInput || profile?.email,
    credentials,
    configPath: store.filePath
  };
}

export interface AdminRuntimeOverrides {
  baseUrl?: string;
  securePath?: string;
  token?: string;
  email?: string;
  password?: string;
  profile?: string;
  configPath?: string;
}

export interface ResolvedAdminConfig {
  profileName: string;
  baseUrl: string;
  securePath: string;
  token?: string;
  email?: string;
  credentials?: AccountCredentials;
  configPath: string;
}

export function normalizeSecurePath(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/^\/+|\/+$/g, "");
  if (!cleaned) {
    throw new XboardConfigError("Admin secure_path cannot be empty.");
  }
  return cleaned;
}

/**
 * Allows admins to paste their full admin panel entry URL directly
 * (e.g. `https://panel.example.com/8f7a6b5c` or subpath `https://panel.example.com/xboard/8f7a6b5c`),
 * automatically splitting out `baseUrl` and `securePath` when `--secure-path` is not separately specified.
 */
export function splitAdminUrlAndSecurePath(
  rawUrl: string,
  explicitSecurePath?: string,
  allowExtractFromPath = true
): { baseUrl: string; securePath?: string } {
  const normalizedInput = normalizeBaseUrl(rawUrl.split("#")[0].split("?")[0]);
  if (explicitSecurePath?.trim()) {
    const cleanSec = normalizeSecurePath(explicitSecurePath);
    const suffix = `/${cleanSec}`;
    const strippedBase = normalizedInput.endsWith(suffix)
      ? normalizedInput.slice(0, -suffix.length)
      : normalizedInput;
    return {
      baseUrl: strippedBase,
      securePath: cleanSec
    };
  }

  if (!allowExtractFromPath) {
    return {
      baseUrl: normalizedInput,
      securePath: undefined
    };
  }

  const parsed = new URL(normalizedInput);
  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length >= 1 && segments[segments.length - 1] !== "api") {
    const extractedSecurePath = segments[segments.length - 1];
    const baseSegments = segments.slice(0, -1);
    const basePrefix = baseSegments.length > 0 ? `/${baseSegments.join("/")}` : "";
    return {
      baseUrl: `${parsed.protocol}//${parsed.host}${basePrefix}`,
      securePath: extractedSecurePath
    };
  }

  return {
    baseUrl: normalizedInput,
    securePath: undefined
  };
}

/**
 * Probes an Xboard URL's HTML `<script>window.settings = ...</script>` block to authoritatively
 * discover `base_url` (including subpath deployments like `/xboard/`) and `secure_path`.
 */
export async function probeAdminUrlSettings(
  rawUrl: string,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch
): Promise<{ baseUrl: string; securePath?: string } | null> {
  try {
    const cleanUrl = normalizeBaseUrl(rawUrl.split("#")[0].split("?")[0]);
    const parsed = new URL(cleanUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetchImpl(cleanUrl, {
        method: "GET",
        headers: { Accept: "text/html" },
        signal: controller.signal
      });
      if (!res.ok) {
        return null;
      }
      const html = await res.text();
      const secureMatch = html.match(/secure_path\s*:\s*["']([^"']+)["']/);
      if (!secureMatch?.[1]) {
        return null;
      }
      const baseMatch = html.match(/base_url\s*:\s*["']([^"']+)["']/);
      const rawBasePath = (baseMatch?.[1] ?? "/").trim().replace(/^\/+|\/+$/g, "");
      const basePrefix = rawBasePath ? `/${rawBasePath}` : "";
      return {
        baseUrl: `${parsed.protocol}//${parsed.host}${basePrefix}`,
        securePath: normalizeSecurePath(secureMatch[1])
      };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

export function resolveAdminConfig(
  overrides: AdminRuntimeOverrides = {},
  env: NodeJS.ProcessEnv = process.env,
  requireSecurePath = true
): ResolvedAdminConfig {
  const store = createAdminProfileStore(overrides.configPath, env);
  const profileName = overrides.profile || env.XBOARD_ADMIN_PROFILE?.trim() || undefined;
  const { name, profile } = store.getProfile(profileName);

  const explicitUrl =
    overrides.baseUrl || env.XBOARD_ADMIN_URL?.trim() || env.XBOARD_URL?.trim();
  const rawUrlInput = explicitUrl || profile?.baseUrl;

  if (!rawUrlInput) {
    throw new XboardConfigError(
      "Xboard Admin URL is not configured. Pass --url, set XBOARD_ADMIN_URL (or XBOARD_URL), or run `xboard-admin auth login`."
    );
  }

  const explicitSecurePath =
    overrides.securePath || env.XBOARD_ADMIN_SECURE_PATH?.trim();

  // Only auto-extract trailing segment as secure_path when the URL was passed via flag/env without an existing profile securePath override
  const allowExtract = Boolean(explicitUrl) && !explicitSecurePath;
  const split = splitAdminUrlAndSecurePath(rawUrlInput, explicitSecurePath, allowExtract);
  const resolvedSecurePath = split.securePath || profile?.securePath;

  if (!resolvedSecurePath && requireSecurePath) {
    throw new XboardConfigError(
      "Xboard Admin secure_path is not configured. Pass --secure-path <path> (or include it in --url https://panel.example.com/<secure_path>), set XBOARD_ADMIN_SECURE_PATH, or run `xboard-admin auth login`."
    );
  }

  const emailInput = overrides.email || env.XBOARD_ADMIN_EMAIL?.trim();
  const passwordInput = overrides.password || env.XBOARD_ADMIN_PASSWORD;
  const credentials =
    emailInput && passwordInput ? { email: emailInput, password: passwordInput } : undefined;

  const explicitToken = overrides.token || env.XBOARD_ADMIN_TOKEN?.trim();
  const rawToken = explicitToken || (credentials ? undefined : profile?.token);

  return {
    profileName: name,
    baseUrl: split.baseUrl,
    securePath: resolvedSecurePath ? normalizeSecurePath(resolvedSecurePath) : "",
    token: rawToken ? normalizeBearerToken(rawToken) : undefined,
    email: emailInput || profile?.email,
    credentials,
    configPath: store.filePath
  };
}
