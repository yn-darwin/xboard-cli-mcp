# Xboard CLI & MCP (`cedar2025/Xboard`)

[![CI](https://github.com/yn-darwin/xboard-cli-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/yn-darwin/xboard-cli-mcp/actions/workflows/ci.yml)
[![Release CLI](https://github.com/yn-darwin/xboard-cli-mcp/actions/workflows/release.yml/badge.svg)](https://github.com/yn-darwin/xboard-cli-mcp/actions/workflows/release.yml)

Physically isolated **User-plane** and **Admin-plane** native CLIs with built-in **`stdio` MCP servers** for [cedar2025/Xboard](https://github.com/cedar2025/Xboard) — **zero Node.js runtime required**.

---

## Architecture & Plane Isolation

User-plane and Admin-plane are shipped as **two completely independent native binaries** (`xboard-user` and `xboard-admin`) with isolated credential stores, environment variables, SDKs, and MCP tool namespaces. Each CLI natively embeds its own `stdio` MCP server via the `mcp` subcommand:

| Plane | Native Binary | CLI Usage | MCP `stdio` Command | Isolated Config Store (`0600`) |
| :--- | :--- | :--- | :--- | :--- |
| **User Plane** (`/api/v1/guest\|passport\|user\|client/*`) | **`xboard-user`** | `xboard-user <cmd>` | `xboard-user mcp` | `~/.config/xboard/user.json` |
| **Admin Plane** (`/api/v2/{secure_path}/*`) | **`xboard-admin`** | `xboard-admin <cmd>` | `xboard-admin mcp` | `~/.config/xboard/admin.json` |

### Highlights
- **Zero Node.js Runtime Dependency**: Precompiled standalone binaries for macOS (`darwin-arm64`, `darwin-x64`), Linux (`linux-x64`, `linux-arm64`), and Windows (`windows-x64.exe`). Works reliably inside macOS/Windows GUI MCP hosts (Claude Desktop, Cursor, Antigravity, Windsurf) without `nvm` or `PATH` issues.
- **CLI-Native `stdio` MCP Integration**:
  - Connect any MCP client directly over `stdio` to `xboard-user mcp` or `xboard-admin mcp`.
  - Run `xboard-user mcp config` or `xboard-admin mcp config` to print the ready-to-paste `mcpServers` JSON with the exact executable path.
  - Built-in `--read-only` flag (`xboard-admin mcp --read-only`) strips all mutating/destructive tools for safe SRE observability.
  - Also supports Streamable HTTP (`xboard-admin mcp --transport http --port 3002`).
- **Browser Link Device Authorization (`auth login`)**:
  - Running `xboard-admin auth login` or `xboard-user auth login` opens an ephemeral `127.0.0.1` one-time device authorization link so passwords never touch shell history or AI agent context.
  - Also supports `--tty`, `--password-stdin`, and stateless env auto-login (`XBOARD_ADMIN_EMAIL` + `XBOARD_ADMIN_PASSWORD`) with automatic 401/403 token refresh.

---

## Installation

### macOS & Linux (One-Line Native Binary Install)

```bash
curl -fsSL https://raw.githubusercontent.com/yn-darwin/xboard-cli-mcp/main/scripts/install.sh | bash
```

Installs native `xboard-user` and `xboard-admin` binaries into `~/.local/bin` with SHA256 verification. Windows `.exe` archives are available on [GitHub Releases](https://github.com/yn-darwin/xboard-cli-mcp/releases).

---

## 1. User Plane (`xboard-user`)

### CLI Commands

```bash
# Authorize via local browser device link (persists to ~/.config/xboard/user.json)
xboard-user --url https://panel.example.com auth login

# Inspect account & subscription quota
xboard-user account info
xboard-user sub info

# Export Clash.Meta / Sing-box / Surge subscription config
xboard-user sub download --flag clashmeta -o ./clash.yaml
xboard-user sub download --flag sing-box -o ./sing-box.json

# Browse plans, validate coupons, create & inspect orders
xboard-user plan list
xboard-user coupon check NEWYEAR --plan-id 1 --period yearly
xboard-user order create --plan-id 1 --period monthly
xboard-user order list --json

# Nodes, tickets, notices, knowledge base, invites, gift cards, traffic logs
xboard-user server list
xboard-user ticket list
xboard-user invite summary
xboard-user gift-card check GC12345678
xboard-user traffic logs
```

### User MCP Integration (`stdio` to `xboard-user`)

Once logged in via `xboard-user auth login` (or using environment variables), generate your client config with `xboard-user mcp config`:

```json
{
  "mcpServers": {
    "xboard-user": {
      "command": "xboard-user",
      "args": ["mcp"]
    }
  }
}
```

*(Optional stateless env vars if not using `xboard-user auth login`: `XBOARD_USER_URL`, `XBOARD_USER_EMAIL`, `XBOARD_USER_PASSWORD`, or `XBOARD_USER_TOKEN`, `XBOARD_USER_READ_ONLY=1`.)*

---

## 2. Admin Plane (`xboard-admin`)

### CLI Commands

```bash
# Authorize via local browser device link (auto-detects subpath & secure_path from full admin URL)
xboard-admin --url https://panel.example.com/your_secure_path auth login --verify

# Platform KPIs, traffic rankings & Horizon / scheduler health
xboard-admin stat dashboard
xboard-admin stat traffic-rank --type node
xboard-admin system status
xboard-admin system queue-stats
xboard-admin system audit-logs

# Manage machines, proxy nodes, server groups, plans, users, orders & tickets
xboard-admin machine list
xboard-admin node list
xboard-admin server-group list
xboard-admin plan list
xboard-admin user list --email alice@example.com
xboard-admin user update 42 --remarks "VIP" --speed-limit 500
xboard-admin order assign --email alice@example.com --plan-id 1 --period monthly --amount-cents 1990
xboard-admin ticket list --status 0
xboard-admin traffic-reset reset-user 42 --reason "Support ticket #18"
```

### Admin MCP Integration (`stdio` to `xboard-admin`)

Once logged in via `xboard-admin auth login` (or using environment variables), generate your client config with `xboard-admin mcp config`:

```json
{
  "mcpServers": {
    "xboard-admin": {
      "command": "xboard-admin",
      "args": ["mcp"]
    }
  }
}
```

For **read-only SRE observability mode** (unregisters all write/destructive tools):

```json
{
  "mcpServers": {
    "xboard-admin": {
      "command": "xboard-admin",
      "args": ["mcp", "--read-only"]
    }
  }
}
```

*(Optional stateless env vars if not using `xboard-admin auth login`: `XBOARD_ADMIN_URL`, `XBOARD_ADMIN_SECURE_PATH`, `XBOARD_ADMIN_EMAIL`, `XBOARD_ADMIN_PASSWORD`, or `XBOARD_ADMIN_TOKEN`, `XBOARD_ADMIN_READ_ONLY=1`.)*

---

## Development & Releasing

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

- **CI ([`.github/workflows/ci.yml`](./.github/workflows/ci.yml))**: Builds, typechecks, and runs unit/integration/`stdio`-MCP smoke tests on every push & PR.
- **Release ([`.github/workflows/release.yml`](./.github/workflows/release.yml))**: Push a `v*` tag (e.g. `git tag v0.2.0 && git push origin v0.2.0`) or run manually via `workflow_dispatch` to compile and publish native standalone binaries across macOS, Linux, and Windows.
