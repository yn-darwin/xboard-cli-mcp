# `xboard-admin-cli`

Standalone Admin-plane CLI (`xboard-admin`) for [cedar2025/Xboard](https://github.com/cedar2025/Xboard) V2 Admin API (`/api/v2/{secure_path}/*`).

- **Isolated credential store**: `~/.config/xboard/admin.json` (`0600`)
- **Command groups**: `profile`, `auth`, `stat`, `system`, `config`, `mail-template`, `user`, `plan`, `node`, `server-group`, `server-route`, `machine`, `order`, `ticket`, `notice`, `coupon`, `gift-card`, `knowledge`, `payment`, `theme`, `plugin`, `traffic-reset`
- **Automation-ready**: pass `--json` on any command for machine-readable JSON output.
