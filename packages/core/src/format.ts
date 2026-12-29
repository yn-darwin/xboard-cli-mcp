export function formatBytes(bytes?: number | null): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) {
    return "-";
  }
  const negative = bytes < 0;
  let value = Math.abs(bytes);
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx++;
  }
  const formatted = unitIdx === 0 ? `${Math.round(value)} ${units[unitIdx]}` : `${value.toFixed(2)} ${units[unitIdx]}`;
  return negative ? `-${formatted}` : formatted;
}

export function formatTimestamp(ts?: number | string | null): string {
  if (ts === null || ts === undefined || ts === "" || ts === 0) {
    return "Never / Permanent";
  }
  if (typeof ts === "string" && Number.isNaN(Number(ts))) {
    return ts;
  }
  const num = Number(ts);
  const ms = num < 10_000_000_000 ? num * 1000 : num;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) {
    return String(ts);
  }
  return date.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
}

export function formatCents(cents?: number | null, symbol = "¥"): string {
  if (cents === null || cents === undefined || Number.isNaN(cents)) {
    return "-";
  }
  return `${symbol}${(cents / 100).toFixed(2)}`;
}

export function maskSecret(secret?: string | null): string {
  if (!secret) {
    return "(none)";
  }
  const raw = secret.replace(/^Bearer\s+/i, "");
  if (raw.length <= 8) {
    return "****";
  }
  return `${raw.slice(0, 4)}...${raw.slice(-4)}`;
}

export interface TableColumn<T> {
  header: string;
  get: (row: T) => string | number | boolean | null | undefined;
  maxWidth?: number;
}

function truncateCell(str: string, maxWidth = 48): string {
  const singleLine = str.replace(/\r?\n/g, " ");
  if (singleLine.length <= maxWidth) {
    return singleLine;
  }
  return `${singleLine.slice(0, Math.max(1, maxWidth - 1))}…`;
}

export function renderTable<T>(rows: T[], columns: TableColumn<T>[]): string {
  if (rows.length === 0) {
    return "(no records)";
  }

  const matrix = rows.map((row) =>
    columns.map((col) => {
      const val = col.get(row);
      const text = val === null || val === undefined ? "-" : String(val);
      return truncateCell(text, col.maxWidth ?? 48);
    })
  );

  const widths = columns.map((col, idx) =>
    Math.max(col.header.length, ...matrix.map((r) => r[idx].length))
  );

  const headerLine = columns.map((col, idx) => col.header.padEnd(widths[idx])).join("  ");
  const dividerLine = widths.map((w) => "-".repeat(w)).join("  ");
  const bodyLines = matrix.map((r) => r.map((cell, idx) => cell.padEnd(widths[idx])).join("  "));

  return [headerLine, dividerLine, ...bodyLines].join("\n");
}

export function renderKeyValue(entries: Array<[string, unknown]>): string {
  const filtered = entries.filter(([, v]) => v !== undefined);
  if (filtered.length === 0) {
    return "(empty)";
  }
  const keyWidth = Math.max(...filtered.map(([k]) => k.length));
  return filtered
    .map(([k, v]) => {
      const text =
        v === null
          ? "-"
          : typeof v === "object"
            ? JSON.stringify(v)
            : String(v);
      return `${k.padEnd(keyWidth)} : ${text}`;
    })
    .join("\n");
}

export function formatMcpResult(data: unknown): { content: Array<{ type: "text"; text: string }> } {
  const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  return {
    content: [{ type: "text", text }]
  };
}

export function formatMcpError(error: unknown): {
  isError: true;
  content: Array<{ type: "text"; text: string }>;
} {
  if (error instanceof Error) {
    const payload: Record<string, unknown> = {
      error: error.name,
      message: error.message
    };
    if ("httpStatus" in error) {
      payload.httpStatus = (error as { httpStatus?: number }).httpStatus;
    }
    if ("endpoint" in error) {
      payload.endpoint = (error as { endpoint?: string }).endpoint;
    }
    if ("errors" in error && (error as { errors?: unknown }).errors) {
      payload.validationErrors = (error as { errors?: unknown }).errors;
    }
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(payload, null, 2) }]
    };
  }
  return {
    isError: true,
    content: [{ type: "text", text: String(error) }]
  };
}
