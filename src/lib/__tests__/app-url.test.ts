import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { appHost, appUrl, mcpPublicUrl } from "../app-url"

const KEYS = ["APP_URL", "BETTER_AUTH_URL", "AUTH_URL", "MCP_PUBLIC_URL"]

beforeEach(() => {
  for (const k of KEYS) vi.stubEnv(k, "")
})
afterEach(() => vi.unstubAllEnvs())

describe("app-url", () => {
  it("falls back to localhost", () => {
    expect(appUrl()).toBe("http://localhost:3000")
    expect(appHost()).toBe("localhost:3000")
  })
  it("prefers APP_URL, then BETTER_AUTH_URL, then AUTH_URL", () => {
    vi.stubEnv("AUTH_URL", "https://c.example")
    expect(appUrl()).toBe("https://c.example")
    vi.stubEnv("BETTER_AUTH_URL", "https://b.example/")
    expect(appUrl()).toBe("https://b.example")
    vi.stubEnv("APP_URL", "https://a.example")
    expect(appUrl()).toBe("https://a.example")
    expect(appHost()).toBe("a.example")
  })
  it("MCP_PUBLIC_URL overrides only for MCP", () => {
    vi.stubEnv("APP_URL", "https://a.example")
    expect(mcpPublicUrl()).toBe("https://a.example")
    vi.stubEnv("MCP_PUBLIC_URL", "https://mcp.example/")
    expect(mcpPublicUrl()).toBe("https://mcp.example")
    expect(appUrl()).toBe("https://a.example")
  })
})
