import { showMcpBadge } from "@/lib/created-via"
import { cn } from "@/lib/utils"

/**
 * Tiny muted "MCP" mark on records created through the MCP (Claude, voice).
 * Deliberately quieter than the title next to it.
 */
export function McpBadge({ record, className }: { record: { createdVia?: string | null } | null | undefined; className?: string }) {
  if (!showMcpBadge(record)) return null
  return (
    <span
      title="Created through the MCP (Claude)"
      data-testid="mcp-badge"
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border border-[var(--line,rgba(0,0,0,.08))] px-1 py-px align-middle text-[10px] font-medium leading-none tracking-wide text-muted-foreground/70",
        className,
      )}
    >
      MCP
    </span>
  )
}
