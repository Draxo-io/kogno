import { describe, expect, it } from "vitest"
import { bearerKey } from "../context-key"

describe("bearerKey", () => {
  const key = `ms_${"a".repeat(48)}`

  it("reads a Bearer header", () => {
    expect(bearerKey(`Bearer ${key}`)).toBe(key)
    expect(bearerKey(`bearer ${key}`)).toBe(key)
  })

  it("refuses anything else", () => {
    expect(bearerKey(null)).toBeNull()
    expect(bearerKey("")).toBeNull()
    expect(bearerKey(key)).toBeNull()
    expect(bearerKey("Basic abc")).toBeNull()
    expect(bearerKey("Bearer short")).toBeNull()
    expect(bearerKey(`Bearer ${key} extra`)).toBeNull()
    expect(bearerKey(`Bearer ${"a".repeat(200)}`)).toBeNull()
  })
})
