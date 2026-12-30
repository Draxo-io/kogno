// @vitest-environment happy-dom
import { describe, expect, it } from "vitest"
import { render } from "@testing-library/react"
import { McpBadge } from "@/components/ui/mcp-badge"

describe("McpBadge", () => {
  it("renders a small MCP mark only for MCP records", () => {
    const mcp = render(<McpBadge record={{ createdVia: "MCP" }} />)
    expect(mcp.getByTestId("mcp-badge").textContent).toBe("MCP")
    expect(mcp.getByTestId("mcp-badge").className).toContain("text-[10px]")
    mcp.unmount()
    for (const via of ["APP", "IMPORT", "SYSTEM", undefined]) {
      const r = render(<McpBadge record={{ createdVia: via }} />)
      expect(r.queryByTestId("mcp-badge")).toBeNull()
      r.unmount()
    }
  })
})
