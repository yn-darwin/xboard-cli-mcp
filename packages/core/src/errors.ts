export class XboardError extends Error {
  public readonly code: string;

  constructor(message: string, code = "XBOARD_ERROR") {
    super(message);
    this.name = "XboardError";
    this.code = code;
  }
}

export class XboardConfigError extends XboardError {
  constructor(message: string) {
    super(message, "XBOARD_CONFIG_ERROR");
    this.name = "XboardConfigError";
  }
}

export class XboardPermissionError extends XboardError {
  constructor(message: string) {
    super(message, "XBOARD_PERMISSION_ERROR");
    this.name = "XboardPermissionError";
  }
}

export interface XboardApiErrorDetails {
  httpStatus: number;
  endpoint: string;
  method: string;
  errors?: Record<string, string[]>;
  rawBody?: unknown;
}

export class XboardApiError extends XboardError {
  public readonly httpStatus: number;
  public readonly endpoint: string;
  public readonly method: string;
  public readonly errors?: Record<string, string[]>;
  public readonly rawBody?: unknown;

  constructor(message: string, details: XboardApiErrorDetails) {
    super(message, "XBOARD_API_ERROR");
    this.name = "XboardApiError";
    this.httpStatus = details.httpStatus;
    this.endpoint = details.endpoint;
    this.method = details.method;
    this.errors = details.errors;
    this.rawBody = details.rawBody;
  }
}
