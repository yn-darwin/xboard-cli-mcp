import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  XboardApiError,
  XboardHttpClient,
  buildUrl,
  createAdminProfileStore,
  createUserProfileStore,
  normalizeBearerToken,
  normalizeOrderPeriod,
  normalizePlanPrices,
  resolveAdminConfig,
  resolveUserConfig,
  splitAdminUrlAndSecurePath
} from "@xboard/core";

describe("@xboard/core", () => {
  it("normalizes Bearer tokens without duplicating prefix", () => {
    expect(normalizeBearerToken("abc123")).toBe("Bearer abc123");
    expect(normalizeBearerToken("Bearer abc123")).toBe("Bearer abc123");
    expect(normalizeBearerToken("bearer   xyz789  ")).toBe("Bearer xyz789");

    // Also verify subpath + secure_path URL splitting (e.g. https://panel.example.com/xboard/8f7a6b5c)
    expect(splitAdminUrlAndSecurePath("https://panel.example.com/xboard/8f7a6b5c")).toEqual({
      baseUrl: "https://panel.example.com/xboard",
      securePath: "8f7a6b5c"
    });
    expect(splitAdminUrlAndSecurePath("https://panel.example.com/xboard/8f7a6b5c", "8f7a6b5c")).toEqual({
      baseUrl: "https://panel.example.com/xboard",
      securePath: "8f7a6b5c"
    });
  });

  it("serializes nested Laravel query params cleanly", () => {
    const url = buildUrl("https://panel.example.com/", "/api/v1/user/order/fetch", {
      status: 0,
      filter: [{ id: "email", value: "a@b.com" }]
    });
    expect(url).toContain("https://panel.example.com/api/v1/user/order/fetch?");
    expect(decodeURIComponent(url)).toContain("filter[0][id]=email");
    expect(decodeURIComponent(url)).toContain("filter[0][value]=a@b.com");
  });

  it("maps friendly periods differently for OrderSave/OrderAssign vs PlanSave", () => {
    expect(normalizeOrderPeriod("monthly")).toBe("month_price");
    expect(normalizeOrderPeriod("yearly")).toBe("year_price");
    expect(normalizeOrderPeriod("reset_traffic")).toBe("reset_price");
    expect(normalizeOrderPeriod("onetime_price")).toBe("onetime_price");

    expect(normalizePlanPrices({ month_price: 15, yearly: 150, reset_price: 5 })).toEqual({
      monthly: 15,
      yearly: 150,
      reset_traffic: 5
    });
  });

  it("unwraps standard Xboard envelopes while preserving paginated and checkout metadata", async () => {
    const mockFetch: typeof globalThis.fetch = async (input) => {
      const u = String(input);
      if (u.endsWith("/standard")) {
        return new Response(
          JSON.stringify({ status: "success", message: "ok", data: { hello: "world" }, error: null }),
          { status: 200 }
        );
      }
      if (u.endsWith("/paginated")) {
        return new Response(
          JSON.stringify({ data: [{ id: 1 }], total: 42, current_page: 1, per_page: 10, last_page: 5 }),
          { status: 200 }
        );
      }
      if (u.endsWith("/checkout")) {
        return new Response(JSON.stringify({ type: 1, data: "https://pay.example.com/qr" }), {
          status: 200
        });
      }
      return new Response(
        JSON.stringify({ status: "fail", message: "Coupon invalid", data: null, error: null }),
        { status: 400 }
      );
    };

    const http = new XboardHttpClient({ baseUrl: "https://xboard.test", fetch: mockFetch });

    expect(await http.request({ path: "/standard" })).toEqual({ hello: "world" });
    expect(await http.request({ path: "/paginated" })).toEqual({
      data: [{ id: 1 }],
      total: 42,
      current_page: 1,
      per_page: 10,
      last_page: 5
    });
    expect(await http.request({ path: "/checkout" })).toEqual({
      type: 1,
      data: "https://pay.example.com/qr"
    });
    await expect(http.request({ path: "/fail" })).rejects.toThrow(XboardApiError);
  });

  it("strictly isolates User-plane and Admin-plane profile stores on disk", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "xboard-cfg-test-"));
    const env = { XDG_CONFIG_HOME: tmpDir } as unknown as NodeJS.ProcessEnv;

    const userStore = createUserProfileStore(undefined, env);
    const adminStore = createAdminProfileStore(undefined, env);

    expect(userStore.filePath).not.toBe(adminStore.filePath);

    userStore.setProfile("default", {
      baseUrl: "https://user.xboard.example",
      token: "Bearer user-secret-token",
      subscriptionToken: "sub-tok-1"
    });

    adminStore.setProfile("default", {
      baseUrl: "https://admin.xboard.example",
      securePath: "sec_9f8a7b6c",
      token: "Bearer admin-secret-token"
    });

    const resolvedUser = resolveUserConfig({}, env);
    const resolvedAdmin = resolveAdminConfig({}, env);

    expect(resolvedUser.baseUrl).toBe("https://user.xboard.example");
    expect(resolvedUser.token).toBe("Bearer user-secret-token");
    expect(resolvedAdmin.baseUrl).toBe("https://admin.xboard.example");
    expect(resolvedAdmin.securePath).toBe("sec_9f8a7b6c");
    expect(resolvedAdmin.token).toBe("Bearer admin-secret-token");

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
