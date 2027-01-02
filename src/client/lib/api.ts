export class ApiError extends Error {
  status: number;
  code: string;
  details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type Query = Record<string, string | number | boolean | null | undefined>;

let activeRequests = 0;
const activityListeners = new Set<() => void>();

function emitActivity(): void {
  for (const listener of activityListeners) listener();
}

function beginRequest(): void {
  activeRequests += 1;
  emitActivity();
}

function endRequest(): void {
  activeRequests = Math.max(0, activeRequests - 1);
  emitActivity();
}

export function subscribeApiActivity(listener: () => void): () => void {
  activityListeners.add(listener);
  return () => {
    activityListeners.delete(listener);
  };
}

export function getActiveApiRequests(): number {
  return activeRequests;
}

async function tracked<T>(task: () => Promise<T>): Promise<T> {
  beginRequest();
  try {
    return await task();
  } finally {
    endRequest();
  }
}

function buildQuery(query?: Query): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    params.set(key, String(value));
  }
  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

async function handle<T>(response: Response): Promise<T> {
  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    const shape = (data ?? {}) as { error?: string; message?: string; details?: unknown };
    throw new ApiError(
      response.status,
      shape.error ?? "http_error",
      shape.message ?? `Erreur ${response.status}`,
      shape.details,
    );
  }
  return data as T;
}

const NETWORK_ERROR_MESSAGE =
  "Connexion au serveur impossible. Vérifiez votre connexion réseau : vos modifications restent conservées localement.";

async function request(input: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(0, "network_error", NETWORK_ERROR_MESSAGE);
  }
}

export interface ApiRequestOptions {
  signal?: AbortSignal;
}

export function apiGet<T>(path: string, query?: Query, options?: ApiRequestOptions): Promise<T> {
  return tracked(async () => {
    const response = await request(`/api${path}${buildQuery(query)}`, {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      signal: options?.signal,
    });
    return handle<T>(response);
  });
}

function send<T>(
  method: string,
  path: string,
  body?: unknown,
  options?: ApiRequestOptions,
): Promise<T> {
  return tracked(async () => {
    const response = await request(`/api${path}`, {
      method,
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: options?.signal,
    });
    return handle<T>(response);
  });
}

export function apiPost<T>(path: string, body?: unknown, options?: ApiRequestOptions): Promise<T> {
  return send<T>("POST", path, body ?? {}, options);
}

export function apiPatch<T>(path: string, body?: unknown, options?: ApiRequestOptions): Promise<T> {
  return send<T>("PATCH", path, body ?? {}, options);
}

export function apiDelete<T>(path: string, body?: unknown, options?: ApiRequestOptions): Promise<T> {
  return send<T>("DELETE", path, body, options);
}

export function apiUpload<T>(path: string, form: FormData): Promise<T> {
  return tracked(async () => {
    const response = await request(`/api${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      body: form,
    });
    return handle<T>(response);
  });
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Une erreur inattendue est survenue.";
}
