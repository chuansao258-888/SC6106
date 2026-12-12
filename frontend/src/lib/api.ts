// Tech Spec §4: base /api/v1, one error shape {error:{code,message,details}}.
// session.tsx registers a token provider here, so api.ts never imports
// session.tsx (no import cycle).

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: unknown;

  constructor(code: string, message: string, status: number, details: unknown = null) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

let tokenProvider: (() => string | null) | null = null;

export function registerTokenProvider(provider: (() => string | null) | null): void {
  tokenProvider = provider;
}

function apiUrl(path: string): string {
  // Full member expression: Next.js only inlines literal process.env.NEXT_PUBLIC_* paths.
  const origin = process.env.NEXT_PUBLIC_API_URL;
  if (!origin) {
    throw new ApiError("CONFIG", "NEXT_PUBLIC_API_URL is not set (see frontend/.env.example).", 0);
  }
  return `${origin.replace(/\/+$/, "")}/api/v1${path}`;
}

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  form?: FormData;
  /** false skips the Authorization header (API-01..03, API-10, API-12, API-13). */
  auth?: boolean;
  /** returns the body as a Blob instead of parsed JSON (API-09 PDF). */
  binary?: boolean;
  signal?: AbortSignal;
}

export async function apiRequest<T>(path: string, opts: ApiRequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const token = tokenProvider?.() ?? null;
  if (opts.auth !== false && token) headers.Authorization = `Bearer ${token}`;

  let body: BodyInit | undefined;
  if (opts.form) {
    body = opts.form; // multipart: the browser sets the boundary
  } else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }

  let res: Response;
  try {
    res = await fetch(apiUrl(path), { method: opts.method ?? "GET", headers, body, signal: opts.signal });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError("NETWORK", "Cannot reach the API server. Is it running?", 0, String(e));
  }

  if (!res.ok) {
    let payload: { error?: { code?: string; message?: string; details?: unknown } } = {};
    try {
      payload = await res.json();
    } catch {
      /* non-JSON failure body */
    }
    const err = payload.error;
    throw new ApiError(
      err?.code ?? `HTTP_${res.status}`,
      err?.message ?? `${res.status} ${res.statusText}`,
      res.status,
      err?.details ?? null,
    );
  }

  if (res.status === 204) return undefined as T;
  if (opts.binary) return (await res.blob()) as T;
  return (await res.json()) as T;
}

export const apiGet = <T>(path: string, opts?: Omit<ApiRequestOptions, "method" | "body" | "form">) =>
  apiRequest<T>(path, { ...opts, method: "GET" });
