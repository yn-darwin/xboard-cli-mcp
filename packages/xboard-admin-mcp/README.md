# `xboard-admin-mcp`

Standalone Admin-plane Model Context Protocol (MCP) server for [cedar2025/Xboard](https://github.com/cedar2025/Xboard) V2 Admin API (`/api/v2/{secure_path}/*`).

- **Transports**: `stdio` (default) and Streamable HTTP (`--transport http --port 3002`)
- **SRE Read-Only Mode**: `--read-only` / `XBOARD_ADMIN_READ_ONLY=1` hides all write/destructive tools
- **Capabilities**: `xboard_admin_*` Tools (with MCP annotations), `xboard://admin/*` Resources, and SRE/ops Prompts.
