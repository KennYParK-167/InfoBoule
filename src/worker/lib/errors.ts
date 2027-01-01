/** Erreur métier sérialisée en réponse JSON par le gestionnaire d'erreurs Hono. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function notFound(message = "Ressource introuvable."): ApiError {
  return new ApiError(404, "not_found", message);
}

export function forbidden(message = "Accès refusé."): ApiError {
  return new ApiError(403, "forbidden", message);
}

export function badRequest(code: string, message: string, details?: unknown): ApiError {
  return new ApiError(400, code, message, details);
}
