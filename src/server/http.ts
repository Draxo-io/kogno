import { NextResponse } from "next/server"
import { ForeignIdError } from "@/lib/workspace-guard"
import { invalid, ServiceError } from "./services/errors"

/**
 * The request's JSON body as an object. Call it inside withServiceErrors:
 * malformed JSON (or a non-object body) becomes a 400, not a 500.
 */
export async function readJson<T = Record<string, unknown>>(req: Request): Promise<T> {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    throw invalid("Invalid JSON body")
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid("The body must be a JSON object")
  return body as T
}

/**
 * Maps a service error to the JSON response the routes have always returned.
 * Anything else is a bug and is re-thrown.
 */
export function serviceErrorResponse(err: unknown): NextResponse {
  if (err instanceof ServiceError) {
    return NextResponse.json({ error: err.message, ...err.details }, { status: err.status })
  }
  if (err instanceof ForeignIdError) {
    return NextResponse.json({ error: `Invalid ${err.model} reference` }, { status: 400 })
  }
  throw err
}

/** Runs a route body and converts service errors into responses. */
export async function withServiceErrors(fn: () => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await fn()
  } catch (err) {
    return serviceErrorResponse(err)
  }
}
