# `xboard-user-mcp`

Standalone User-plane Model Context Protocol (MCP) server for [cedar2025/Xboard](https://github.com/cedar2025/Xboard).

- **Transports**: `stdio` (default) and Streamable HTTP (`--transport http --port 3001`)
- **Safety**: `--read-only` / `XBOARD_USER_READ_ONLY=1` disables mutating tools
- **Capabilities**: `xboard_user_*` Tools (with MCP annotations), `xboard://user/*` Resources, and diagnostic Prompts.
