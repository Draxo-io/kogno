/**
 * Errors a service can raise. Route handlers turn them into JSON responses
 * (src/server/http.ts); the internal API does the same for the MCP server.
 */

export type ServiceErrorStatus = 400 | 403 | 404 | 409

export class ServiceError extends Error {
  constructor(
    public readonly status: ServiceErrorStatus,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = "ServiceError"
  }
}

export const notFound = (message = "Not found") => new ServiceError(404, message)
export const invalid = (message: string, details?: Record<string, unknown>) => new ServiceError(400, message, details)
