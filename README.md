# Xboard CLI & MCP Suite (`cedar2025/Xboard`)

[![CI](https://github.com/yn-darwin/xboard-cli-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/yn-darwin/xboard-cli-mcp/actions/workflows/ci.yml)
[![Release CLI & MCP](https://github.com/yn-darwin/xboard-cli-mcp/actions/workflows/release.yml/badge.svg)](https://github.com/yn-darwin/xboard-cli-mcp/actions/workflows/release.yml)

Industry-standard TypeScript Monorepo implementing **strictly separated User-plane and Admin-plane CLIs & MCP servers** for [cedar2025/Xboard](https://github.com/cedar2025/Xboard).

## Architecture & Plane Isolation

User-plane and Admin-plane deliverables are **physically isolated** into four standalone, self-contained packages with separated credential stores, environment variables, SDKs, binaries, and MCP tool namespaces:

| Plane | Deliverable | Package | Binary | Config Store (0600) |
| :--- | :--- | :--- | :--- | :--- |
| **User Plane** (`/api/v1/guest\|passport\|user\|client/*`) | **Standalone CLI** | [`xboard-user-cli`](./packages/xboard-user-cli) | `xboard-user` | `~/.config/xboard/user.json` |
| **User Plane** (`/api/v1/guest\|passport\|user\|client/*`) | **Standalone MCP** | [`xboard-user-mcp`](./packages/xboard-user-mcp) | `xboard-user-mcp` | `~/.config/xboard/user.json` |
| **Admin Plane** (`/api/v2/{secure_path}/*`) | **Standalone CLI** | [`xboard-admin-cli`](./packages/xboard-admin-cli) | `xboard-admin` | `~/.config/xboard/admin.json` |
| **Admin Plane** (`/api/v2/{secure_path}/*`) | **Standalone MCP** | [`xboard-admin-mcp`](./packages/xboard-admin-mcp) | `xboard-admin-mcp` | `~/.config/xboard/admin.json` |

Internal workspace libraries (`@xboard/core`, `@xboard/user-sdk`, `@xboard/admin-sdk`) are bundled via `tsup` at build time so each of the 4 distributable packages can be installed, executed, or published independently with zero cross-plane code leakage.

### Key Standards Adopted
- **Official MCP TypeScript SDK (`@modelcontextprotocol/sdk` + `zod`)**:
  - Supports both **`stdio`** (default for Claude Desktop, Cursor, Antigravity, Windsurf, Codex) and **Streamable HTTP** (`--transport http --port <port>` exposing `/mcp` and `/healthz`).
  - Declares semantic **MCP Tool Annotations** (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), **MCP Resources** (`xboard://user/*`, `xboard://admin/*`), and **MCP Prompts**.
  - Built-in `--read-only` mode (`XBOARD_USER_READ_ONLY=1` / `XBOARD_ADMIN_READ_ONLY=1`) to strip mutating/destructive tools for safe AI observability.
- **12-Factor CLI Design (`commander`)**:
  - Multi-profile XDG config management (`profile list | show | set | use | remove`) with `0600` file permissions.
  - Priority chain: `CLI flags` > `Plane-specific env vars` > `XBOARD_URL` > `Active saved profile`.
  - Human-friendly tables & key-value views by default, plus `--json` structured output (and structured JSON errors on `stderr`) for scripting & CI/CD.
- **Xboard Contract Fidelity**:
  - Sanctum `Authorization: Bearer <token>` normalization.
  - Dynamic `/api/v2/{secure_path}/*` routing and mandatory `is_admin` verification on Admin login.
  - Automatic billing cycle mapping between Xboard's legacy order validation (`month_price`, `year_price`, `reset_price`) and V2 plan price keys (`monthly`, `yearly`, `reset_traffic`).

---

## Quick Start

### Option A: One-Line Install from GitHub Releases (macOS & Linux, no Node.js required)

```bash
curl -fsSL https://raw.githubusercontent.com/yn-darwin/xboard-cli-mcp/main/scripts/install.sh | bash
```

Installs native standalone binaries (`xboard-user`, `xboard-admin`, `xboard-user-mcp`, `xboard-admin-mcp`) into `~/.local/bin` (Windows `.zip`, portable Node bundles, and `.tgz` npm packages are also attached on [GitHub Releases](https://github.com/yn-darwin/xboard-cli-mcp/releases)).

### Option B: Build from Source

```bash
pnpm install
pnpm build
pnpm test
```

## CI/CD & Releasing

- **CI ([`.github/workflows/ci.yml`](./.github/workflows/ci.yml))**: Runs build, TypeScript strict typecheck, and all Vitest unit/integration/stdio-binary smoke tests across Node 20 & 22 on every push and PR.
- **Release ([`.github/workflows/release.yml`](./.github/workflows/release.yml))**:
  - Trigger automatically by pushing a semver tag:
    ```bash
    git tag v0.1.0 && git push origin v0.1.0
    ```
  - Or trigger manually from GitHub **Actions → Release CLI & MCP → Run workflow**.
  - Cross-compiles standalone native binaries for `darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`, and `windows-x64`, packages portable Node bundles and `.tgz` npm tarballs, generates `SHA256SUMS.txt`, publishes the GitHub Release, and optionally publishes to npm if `NPM_TOKEN` secret is configured.

---

## 1. User Plane CLI (`xboard-user`)

```bash
# Log in and persist credentials to ~/.config/xboard/user.json
node packages/xboard-user-cli/dist/cli.js --url https://panel.example.com auth login \
  --email user@example.com --password 'your-password'

# Inspect account & subscription quota
node packages/xboard-user-cli/dist/cli.js account info
node packages/xboard-user-cli/dist/cli.js sub info

# Download Clash.Meta / Sing-box / Surge subscription profile
node packages/xboard-user-cli/dist/cli.js sub download --flag clashmeta -o ./clash.yaml
node packages/xboard-user-cli/dist/cli.js sub download --flag sing-box -o ./sing-box.json

# Browse plans, validate coupons, create & checkout orders
node packages/xboard-user-cli/dist/cli.js plan list
node packages/xboard-user-cli/dist/cli.js coupon check NEWYEAR --plan-id 1 --period yearly
node packages/xboard-user-cli/dist/cli.js order create --plan-id 1 --period monthly
node packages/xboard-user-cli/dist/cli.js order list --json

# Nodes, tickets, notices, knowledge base, invites, gift cards, traffic logs
node packages/xboard-user-cli/dist/cli.js server list
node packages/xboard-user-cli/dist/cli.js ticket list
node packages/xboard-user-cli/dist/cli.js invite summary
node packages/xboard-user-cli/dist/cli.js gift-card check GC12345678
node packages/xboard-user-cli/dist/cli.js traffic logs
```

### User Plane Environment Variables
| Variable | Description |
| :--- | :--- |
| `XBOARD_USER_URL` (or `XBOARD_URL`) | Xboard panel base URL |
| `XBOARD_USER_EMAIL` | User email for zero-token auto-login & automatic 401/403 token refresh |
| `XBOARD_USER_PASSWORD` | User password for zero-token auto-login & automatic 401/403 token refresh |
| `XBOARD_USER_TOKEN` | User Sanctum Bearer token (optional alternative to email + password) |
| `XBOARD_USER_SUB_TOKEN` | User subscription token (optional; auto-resolved if authenticated) |
| `XBOARD_USER_PROFILE` | Active profile name in `~/.config/xboard/user.json` |
| `XBOARD_USER_READ_ONLY` | Set `1` or `true` in `xboard-user-mcp` to disable write tools |

---

## 2. User Plane MCP Server (`xboard-user-mcp`)

### Claude Desktop / Cursor / Antigravity `mcpServers` Config (`stdio`)

```json
{
  "mcpServers": {
    "xboard-user": {
      "command": "node",
      "args": ["/path/to/xboard-cli-mcp/packages/xboard-user-mcp/dist/cli.js"],
      "env": {
        "XBOARD_USER_URL": "https://panel.example.com",
        "XBOARD_USER_TOKEN": "Bearer <your-user-sanctum-token>"
      }
    }
  }
}
```

Or run over **Streamable HTTP**:
```bash
node packages/xboard-user-mcp/dist/cli.js --transport http --port 3001 --read-only
# Endpoint: http://127.0.0.1:3001/mcp  |  Healthcheck: http://127.0.0.1:3001/healthz
```

---

## 3. Admin Plane CLI (`xboard-admin`)

```bash
# Log in as administrator (verifies is_admin) and store secure_path + token in ~/.config/xboard/admin.json
node packages/xboard-admin-cli/dist/cli.js \
  --url https://panel.example.com \
  --secure-path <your-admin-secure-path> \
  auth login --email admin@example.com --password 'admin-password'

# Platform KPIs, traffic rankings & Horizon / scheduler health
node packages/xboard-admin-cli/dist/cli.js stat dashboard
node packages/xboard-admin-cli/dist/cli.js stat traffic-rank --type node
node packages/xboard-admin-cli/dist/cli.js system status
node packages/xboard-admin-cli/dist/cli.js system queue-stats
node packages/xboard-admin-cli/dist/cli.js system audit-logs

# User, Plan, Node, Machine, Order, Ticket, Coupon, GiftCard, Config, Plugin & Traffic-Reset management
node packages/xboard-admin-cli/dist/cli.js user list --email alice@example.com
node packages/xboard-admin-cli/dist/cli.js user update 42 --remarks "VIP" --speed-limit 500
node packages/xboard-admin-cli/dist/cli.js plan list
node packages/xboard-admin-cli/dist/cli.js node list
node packages/xboard-admin-cli/dist/cli.js machine list
node packages/xboard-admin-cli/dist/cli.js order list --status 0
node packages/xboard-admin-cli/dist/cli.js order assign --email alice@example.com --plan-id 2 --period monthly --amount-cents 1990
node packages/xboard-admin-cli/dist/cli.js ticket list --status 0
node packages/xboard-admin-cli/dist/cli.js traffic-reset reset-user 42 --reason "Support ticket #18"
```

### Admin Plane Environment Variables
| Variable | Description |
| :--- | :--- |
| `XBOARD_ADMIN_URL` (or `XBOARD_URL`) | Xboard base URL **or** full admin entry URL `https://panel.example.com/<secure_path>` |
| `XBOARD_ADMIN_SECURE_PATH` | Admin `secure_path` prefix (optional if already included in `XBOARD_ADMIN_URL`) |
| `XBOARD_ADMIN_EMAIL` | Admin email for zero-token auto-login & automatic 401/403 token refresh |
| `XBOARD_ADMIN_PASSWORD` | Admin password for zero-token auto-login & automatic 401/403 token refresh |
| `XBOARD_ADMIN_TOKEN` | Admin Sanctum Bearer token (optional alternative to email + password) |
| `XBOARD_ADMIN_PROFILE` | Active profile name in `~/.config/xboard/admin.json` |
| `XBOARD_ADMIN_READ_ONLY` | Set `1` or `true` in `xboard-admin-mcp` for read-only SRE observability mode |

---

## 4. Admin Plane MCP Server (`xboard-admin-mcp`)

### Claude Desktop / Cursor / Antigravity `mcpServers` Config (`stdio`)

```json
{
  "mcpServers": {
    "xboard-admin": {
      "command": "node",
      "args": [
        "/path/to/xboard-cli-mcp/packages/xboard-admin-mcp/dist/cli.js"
      ],
      "env": {
        "XBOARD_ADMIN_URL": "https://panel.example.com",
        "XBOARD_ADMIN_SECURE_PATH": "your_admin_secure_path",
        "XBOARD_ADMIN_TOKEN": "Bearer <your-admin-sanctum-token>",
        "XBOARD_ADMIN_READ_ONLY": "0"
      }
    }
  }
}
```

> Tip: Set `"XBOARD_ADMIN_READ_ONLY": "1"` (or pass `"--read-only"` in `args`) to run `xboard-admin-mcp` in safe read-only SRE/ops mode where mutating and destructive tools are completely unregistered.

Or run over **Streamable HTTP**:
```bash
node packages/xboard-admin-mcp/dist/cli.js --transport http --port 3002 --read-only
# Endpoint: http://127.0.0.1:3002/mcp  |  Healthcheck: http://127.0.0.1:3002/healthz
```
