import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { buildEnvelope, parseDsn, reportError, stackFrames } from "../../../mcp-server/src/error-report"
import { clientIp } from "@/server/client-ip"

const fetchMock = vi.fn(async () => new Response(""))
beforeEach(() => { fetchMock.mockClear(); vi.stubGlobal("fetch", fetchMock) })
afterEach(() => vi.unstubAllGlobals())

describe("error reporting (L14)", () => {
  it("parses Sentry and GlitchTip DSNs, rejects nonsense", () => {
    expect(parseDsn("https://abc@glitchtip.example.com/3")).toEqual({ envelopeUrl: "https://glitchtip.example.com/api/3/envelope/", publicKey: "abc", dsn: "https://abc@glitchtip.example.com/3" })
    expect(parseDsn("https://k@o1.ingest.sentry.io/sub/42")?.envelopeUrl).toBe("https://o1.ingest.sentry.io/sub/api/42/envelope/")
    expect(parseDsn(undefined)).toBeNull()
    expect(parseDsn("https://example.com/3")).toBeNull()
    expect(parseDsn("not a url")).toBeNull()
  })

  it("is a no-op without SENTRY_DSN", async () => {
    expect(await reportError(new Error("x"), { service: "app" }, {})).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("sends one envelope with the error, the service and the release, nothing else", async () => {
    const id = await reportError(new Error("boom"), { service: "mcp", tags: { route: "/mcp" }, extra: { workspaceId: "w1" } }, { SENTRY_DSN: "https://abc@gt.example/3", SENTRY_RELEASE: "r1" })
    expect(id).toMatch(/^[0-9a-f]{32}$/)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://gt.example/api/3/envelope/")
    expect((init.headers as Record<string, string>)["X-Sentry-Auth"]).toContain("sentry_key=abc")
    const [head, item, event] = String(init.body).split("\n").map((l) => JSON.parse(l))
    expect(head.event_id).toBe(id)
    expect(item).toEqual({ type: "event" })
    expect(event).toMatchObject({ release: "r1", server_name: "mcp", tags: { service: "mcp", route: "/mcp" }, extra: { workspaceId: "w1" } })
    expect(event.exception.values[0]).toMatchObject({ type: "Error", value: "boom" })
    expect(event.request).toBeUndefined()
  })

  it("never throws when the tracker is down", async () => {
    fetchMock.mockRejectedValueOnce(new Error("down"))
    await expect(reportError("text", { service: "app" }, { SENTRY_DSN: "https://abc@gt.example/3" })).resolves.toMatch(/^[0-9a-f]{32}$/)
  })

  it("turns a V8 stack into frames, innermost last", () => {
    const frames = stackFrames("Error: x\n    at inner (/app/a.js:1:2)\n    at /app/b.js:3:4")
    expect(frames).toEqual([{ function: "?", filename: "/app/b.js", lineno: 3, colno: 4 }, { function: "inner", filename: "/app/a.js", lineno: 1, colno: 2 }])
    const dsn = parseDsn("https://abc@gt.example/3")!
    expect(buildEnvelope({ odd: 1 }, { service: "app" }, dsn, {}).body).toContain('{\\"odd\\":1}')
  })

  it("client IP: first forwarded hop, then X-Real-IP, else one shared bucket", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" }))).toBe("1.2.3.4")
    expect(clientIp(new Headers({ "x-real-ip": "5.6.7.8" }))).toBe("5.6.7.8")
    expect(clientIp(new Headers())).toBe("unknown")
  })
})
