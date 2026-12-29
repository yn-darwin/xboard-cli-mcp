import crypto from "node:crypto";
import http from "node:http";
import { execFile } from "node:child_process";
import { XboardError } from "./errors.js";

export interface DeviceWebAuthSubmission {
  mode: "password" | "token";
  email?: string;
  password?: string;
  token?: string;
  baseUrl: string;
  securePath?: string;
}

export interface DeviceWebAuthVerifiedResult {
  email?: string;
  baseUrl: string;
  securePath?: string;
  maskedToken: string;
}

export interface StartDeviceWebAuthOptions {
  plane: "admin" | "user";
  defaultBaseUrl?: string;
  defaultSecurePath?: string;
  defaultEmail?: string;
  timeoutMs?: number;
  openBrowser?: boolean;
  onReady?: (info: { authorizeUrl: string; userCode: string; expiresInSec: number }) => void;
  onVerify: (submission: DeviceWebAuthSubmission) => Promise<DeviceWebAuthVerifiedResult>;
}

function generateUserCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(8);
  let part1 = "";
  let part2 = "";
  for (let i = 0; i < 4; i++) {
    part1 += alphabet[bytes[i] % alphabet.length];
    part2 += alphabet[bytes[i + 4] % alphabet.length];
  }
  return `${part1}-${part2}`;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function tryOpenBrowser(url: string): void {
  const platform = process.platform;
  const cmd = platform === "darwin" ? "open" : platform === "win32" ? "cmd" : "xdg-open";
  const args = platform === "win32" ? ["/c", "start", "", url] : [url];
  const child = execFile(cmd, args, () => {
    // non-fatal if headless
  });
  child.unref();
}

function renderAuthHtml(params: {
  plane: "admin" | "user";
  userCode: string;
  postPath: string;
  defaultBaseUrl: string;
  defaultSecurePath: string;
  defaultEmail: string;
}): string {
  const title = params.plane === "admin" ? "Xboard Admin CLI 设备授权" : "Xboard User CLI 设备授权";
  const badge = params.plane === "admin" ? "ADMIN PLANE" : "USER PLANE";
  const accent = params.plane === "admin" ? "#2563eb" : "#059669";

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      background: #0f172a; color: #f8fafc; padding: 20px;
    }
    .card {
      width: 100%; max-width: 460px; background: #1e293b; border: 1px solid #334155;
      border-radius: 16px; padding: 28px; box-shadow: 0 20px 45px rgba(0,0,0,0.4);
    }
    .badge {
      display: inline-block; font-size: 11px; font-weight: 700; letter-spacing: 0.08em;
      padding: 4px 10px; border-radius: 999px; background: ${accent}22; color: #60a5fa;
      border: 1px solid ${accent}66; margin-bottom: 12px;
    }
    h1 { margin: 0 0 6px; font-size: 22px; font-weight: 700; }
    .sub { margin: 0 0 18px; font-size: 13px; color: #94a3b8; line-height: 1.5; }
    .code-box {
      background: #0f172a; border: 1px dashed #475569; border-radius: 10px;
      padding: 12px 16px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: center;
    }
    .code-label { font-size: 12px; color: #94a3b8; }
    .code-val { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 18px; font-weight: 700; letter-spacing: 0.1em; color: #38bdf8; }
    .tabs { display: flex; gap: 8px; margin-bottom: 18px; background: #0f172a; padding: 4px; border-radius: 10px; }
    .tab {
      flex: 1; text-align: center; padding: 8px; font-size: 13px; font-weight: 600;
      border-radius: 7px; cursor: pointer; color: #94a3b8; border: none; background: transparent;
    }
    .tab.active { background: #334155; color: #fff; }
    label { display: block; font-size: 12px; font-weight: 600; color: #cbd5e1; margin-bottom: 6px; margin-top: 12px; }
    input {
      width: 100%; padding: 10px 12px; border-radius: 8px; border: 1px solid #475569;
      background: #0f172a; color: #f8fafc; font-size: 14px; outline: none;
    }
    input:focus { border-color: ${accent}; }
    button.submit {
      width: 100%; margin-top: 22px; padding: 12px; border-radius: 10px; border: none;
      background: ${accent}; color: white; font-size: 15px; font-weight: 600; cursor: pointer;
    }
    button.submit:disabled { opacity: 0.6; cursor: not-allowed; }
    .msg { margin-top: 14px; padding: 10px 12px; border-radius: 8px; font-size: 13px; display: none; word-break: break-word; }
    .msg.err { display: block; background: #7f1d1d66; border: 1px solid #ef4444; color: #fca5a5; }
    .msg.ok { display: block; background: #064e3b88; border: 1px solid #10b981; color: #6ee7b7; }
    .hint { font-size: 12px; color: #64748b; margin-top: 14px; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">${escapeHtml(badge)} · LOCAL LOOPBACK AUTH</span>
    <h1>${escapeHtml(title)}</h1>
    <p class="sub">请核对终端显示的设备授权码。密码仅在本机回环内存中用于向 Xboard 换取 Sanctum 令牌，绝不会写入磁盘或暴露给 AI 上下文。</p>

    <div class="code-box">
      <span class="code-label">设备校验码 (Device Code)</span>
      <span class="code-val">${escapeHtml(params.userCode)}</span>
    </div>

    <div class="tabs">
      <button type="button" class="tab active" id="tab-pwd" onclick="switchMode('password')">账号密码授权</button>
      <button type="button" class="tab" id="tab-tok" onclick="switchMode('token')">已有 Bearer Token</button>
    </div>

    <form id="auth-form">
      <label>Xboard 面板地址 (Base URL)</label>
      <input id="baseUrl" name="baseUrl" type="url" required value="${escapeHtml(params.defaultBaseUrl)}" placeholder="https://example.com" />

      ${
        params.plane === "admin"
          ? `<label>后台安全路径 (secure_path)</label>
             <input id="securePath" name="securePath" type="text" required value="${escapeHtml(params.defaultSecurePath)}" placeholder="例如 8f7a6b5c" />`
          : ""
      }

      <div id="pane-password">
        <label>账号邮箱 (Email)</label>
        <input id="email" name="email" type="email" value="${escapeHtml(params.defaultEmail)}" placeholder="admin@example.com" />
        <label>登录密码 (Password)</label>
        <input id="password" name="password" type="password" placeholder="输入密码" />
      </div>

      <div id="pane-token" style="display:none">
        <label>Sanctum Bearer Token</label>
        <input id="token" name="token" type="password" placeholder="Bearer xxx 或直接粘贴网页 localStorage token" />
      </div>

      <button type="submit" class="submit" id="submit-btn">确认授权本机 CLI / MCP</button>
      <div id="msg" class="msg"></div>
    </form>
    <p class="hint">安全说明：本页面仅监听本机 127.0.0.1 一次性随机端口，授权完成后服务立即销毁。</p>
  </div>

  <script>
    let mode = "password";
    function switchMode(next) {
      mode = next;
      document.getElementById("tab-pwd").classList.toggle("active", mode === "password");
      document.getElementById("tab-tok").classList.toggle("active", mode === "token");
      document.getElementById("pane-password").style.display = mode === "password" ? "block" : "none";
      document.getElementById("pane-token").style.display = mode === "token" ? "block" : "none";
    }

    document.getElementById("auth-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = document.getElementById("submit-btn");
      const msg = document.getElementById("msg");
      msg.className = "msg";
      msg.style.display = "none";
      btn.disabled = true;
      btn.textContent = "正在向 Xboard 验证并授权...";

      const payload = {
        mode,
        baseUrl: document.getElementById("baseUrl").value.trim(),
        securePath: document.getElementById("securePath") ? document.getElementById("securePath").value.trim() : undefined,
        email: document.getElementById("email").value.trim(),
        password: document.getElementById("password").value,
        token: document.getElementById("token").value.trim()
      };

      try {
        const res = await fetch(${JSON.stringify(params.postPath)}, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.message || "授权失败");
        }
        msg.className = "msg ok";
        msg.textContent = "✅ 授权成功！令牌已安全写入本机配置 (" + data.result.maskedToken + ")，您现在可以关闭此页面。";
        btn.textContent = "已完成授权";
      } catch (err) {
        msg.className = "msg err";
        msg.textContent = "❌ " + (err.message || String(err));
        btn.disabled = false;
        btn.textContent = "确认授权本机 CLI / MCP";
      }
    });
  </script>
</body>
</html>`;
}

export async function runDeviceWebAuth(
  options: StartDeviceWebAuthOptions
): Promise<DeviceWebAuthVerifiedResult> {
  const sessionSecret = crypto.randomBytes(24).toString("base64url");
  const userCode = generateUserCode();
  const timeoutMs = options.timeoutMs ?? 300_000;
  const pagePath = `/authorize/${sessionSecret}`;
  const submitPath = `/authorize/${sessionSecret}/submit`;

  return new Promise<DeviceWebAuthVerifiedResult>((resolve, reject) => {
    let settled = false;

    const server = http.createServer(async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Frame-Options", "DENY");

      const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");

      if (req.method === "GET" && reqUrl.pathname === pagePath) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(
          renderAuthHtml({
            plane: options.plane,
            userCode,
            postPath: submitPath,
            defaultBaseUrl: options.defaultBaseUrl ?? "",
            defaultSecurePath: options.defaultSecurePath ?? "",
            defaultEmail: options.defaultEmail ?? ""
          })
        );
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === submitPath) {
        try {
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
          }
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as DeviceWebAuthSubmission;
          if (!body.baseUrl) {
            throw new XboardError("Xboard 面板地址不能为空");
          }
          if (body.mode === "token") {
            if (!body.token) throw new XboardError("Bearer Token 不能为空");
          } else {
            if (!body.email || !body.password) {
              throw new XboardError("邮箱和密码不能为空");
            }
          }

          const verified = await options.onVerify(body);
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: true, result: verified }));

          if (!settled) {
            settled = true;
            clearTimeout(timer);
            setImmediate(() => {
              server.close();
              resolve(verified);
            });
          }
        } catch (err) {
          res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: false,
              message: err instanceof Error ? err.message : String(err)
            })
          );
        }
        return;
      }

      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
    });

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        server.close();
        reject(new XboardError(`Device web authorization timed out after ${Math.round(timeoutMs / 1000)}s.`));
      }
    }, timeoutMs);

    server.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      const authorizeUrl = `http://127.0.0.1:${addr.port}${pagePath}`;
      options.onReady?.({
        authorizeUrl,
        userCode,
        expiresInSec: Math.round(timeoutMs / 1000)
      });
      if (options.openBrowser) {
        tryOpenBrowser(authorizeUrl);
      }
    });
  });
}
