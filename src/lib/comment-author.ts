/** TSK-20: who wrote a task comment: "claude" through the MCP, "me" otherwise. */
export const commentAuthor = (createdVia?: string | null): "me" | "claude" => (createdVia === "MCP" ? "claude" : "me")
