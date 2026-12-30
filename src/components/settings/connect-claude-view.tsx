"use client"

import { useState, useEffect } from "react"
import { Copy, Check, Terminal, Brain, Zap, ChevronDown, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

function CopyButton({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  return (
    <button
      onClick={copy}
      className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent transition-colors shrink-0"
    >
      {copied ? <Check className="h-3.5 w-3.5 text-green-500" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Copied!" : (label ?? "Copy")}
    </button>
  )
}

function CodeBlock({ code, label }: { code: string; label?: string }) {
  return (
    <div className="rounded-lg border bg-muted/40 overflow-hidden">
      <div className="flex items-center justify-between border-b px-3 py-2 bg-muted/60">
        <span className="text-xs font-medium text-muted-foreground font-mono">{label ?? "shell"}</span>
        <CopyButton text={code} />
      </div>
      <pre className="p-3 text-xs overflow-x-auto leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  )
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-4">
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground text-xs font-bold mt-0.5">
        {n}
      </div>
      <div className="flex-1 space-y-3 pb-6">
        <h3 className="font-semibold text-sm">{title}</h3>
        {children}
      </div>
    </div>
  )
}

export function ConnectClaudeView({ embedded = false }: { embedded?: boolean } = {}) {
  const [apiKey, setApiKey] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [showAdvanced, setShowAdvanced] = useState(false)

  useEffect(() => {
    fetch("/api/connect/key")
      .then((r) => r.json())
      .then((d) => { setApiKey(d.key ?? null); setLoading(false) })
      .catch(() => setLoading(false))
  }, [])

  const appUrl = typeof window !== "undefined" ? window.location.origin : ""

  const envSetup = apiKey
    ? `# Add to your ~/.zshrc or ~/.bash_profile\nexport KOGNO_API_KEY="${apiKey}"\nexport KOGNO_APP_URL="${appUrl}"`
    : `export KOGNO_API_KEY="<your key appears here once generated>"\nexport KOGNO_APP_URL="${appUrl}"`

  const mcpConfig = `{
  "mcpServers": {
    "kogno": {
      "command": "node",
      "args": ["/path/to/mcp-server/dist/index.js"],
      "env": {
        "DATABASE_URL": "<your DATABASE_URL>",
        "WORKSPACE_ID": "<your workspace ID>"
      }
    }
  }
}`

  const settingsJson = `// ~/.claude/settings.json
{
  "hooks": {
    "SessionStart": [{
      "hooks": [{
        "type": "command",
        "command": "bash ~/.claude/scripts/kogno-context.sh",
        "timeout": 10,
        "statusMessage": "Loading Kogno context..."
      }]
    }]
  }
}`

  return (
    <div className={embedded ? "space-y-8" : "mx-auto max-w-2xl p-6 space-y-8"}>
      {/* Header */}
      <div className={embedded ? "hidden" : "space-y-2"}>
        <div className="flex items-center gap-2">
          <Brain className="h-6 w-6 text-primary" />
          <h1 className="text-xl font-bold">Connect Claude Code</h1>
        </div>
        <p className="text-sm text-muted-foreground">
          Turn Claude Code into an assistant with persistent memory. In every session,
          Claude automatically receives your context: tasks, projects, recent notes
          and what it learned in previous sessions.
        </p>
      </div>

      {/* Benefits */}
      <div className={embedded ? "hidden" : "grid grid-cols-1 gap-3 sm:grid-cols-3"}>
        {[
          { icon: Brain, title: "Persistent memory", desc: "Claude remembers previous sessions" },
          { icon: Zap, title: "Automatic context", desc: "No need to ask for anything" },
          { icon: Terminal, title: "MCP integration", desc: "Reads and writes notes, tasks and projects" },
        ].map((b) => (
          <div key={b.title} className="rounded-lg border p-3 space-y-1">
            <b.icon className="h-4 w-4 text-primary" />
            <p className="text-xs font-semibold">{b.title}</p>
            <p className="text-xs text-muted-foreground">{b.desc}</p>
          </div>
        ))}
      </div>

      {/* Steps */}
      <div className="space-y-0 border-l-2 border-muted pl-0 ml-3.5">

        {/* Step 1 — API Key */}
        <Step n={1} title="Generate your API key">
          <p className="text-sm text-muted-foreground">
            This key lets Claude Code access your context securely.
          </p>
          {loading ? (
            <div className="h-10 rounded-lg border bg-muted/40 animate-pulse" />
          ) : apiKey ? (
            <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2">
              <code className="flex-1 text-xs font-mono text-muted-foreground truncate">{apiKey}</code>
              <CopyButton text={apiKey} />
            </div>
          ) : (
            <Button size="sm" onClick={() => fetch("/api/connect/key", { method: "POST" }).then(r => r.json()).then(d => setApiKey(d.key))}>
              Generate key
            </Button>
          )}
        </Step>

        {/* Step 2 — Env vars */}
        <Step n={2} title="Set the environment variables">
          <p className="text-sm text-muted-foreground">
            Add to your <code className="text-xs bg-muted px-1 py-0.5 rounded">~/.zshrc</code> and
            run <code className="text-xs bg-muted px-1 py-0.5 rounded">source ~/.zshrc</code>.
          </p>
          <CodeBlock code={envSetup} label="~/.zshrc" />
        </Step>

        {/* Step 3 — Hook script */}
        <Step n={3} title="Create the project-aware context script">
          <p className="text-sm text-muted-foreground">
            It runs at the start of every Claude Code session and injects the context of the project the session&apos;s
            folder belongs to: open tasks, recent notes and decisions, people with their roles, and the project&apos;s folders
            and links. It finds the project through a <code className="text-xs bg-muted px-1 py-0.5 rounded">.kogno.json</code> in
            the folder (or a parent folder), or by the folder itself when it is linked to a project. In a folder linked to no
            project it suggests linking it.
          </p>
          <CodeBlock
            code={`mkdir -p ~/.claude/scripts\ncurl -sf "${appUrl}/api/connect/install-script?key=${apiKey ?? "YOUR_KEY"}" > ~/.claude/scripts/kogno-context.sh\nchmod +x ~/.claude/scripts/kogno-context.sh`}
            label="terminal"
          />
          <p className="text-xs text-muted-foreground">
            From a checkout of the Kogno repository, <code className="bg-muted px-1 rounded">bash scripts/claude/install-hook.sh</code> shows
            what would change (dry run); add <code className="bg-muted px-1 rounded">--apply</code> to install it with a backup of the current
            hook, and <code className="bg-muted px-1 rounded">--undo --apply</code> to go back.
          </p>
        </Step>

        {/* Step 4 — settings.json */}
        <Step n={4} title="Enable the hook in Claude Code">
          <p className="text-sm text-muted-foreground">
            Add to your <code className="text-xs bg-muted px-1 py-0.5 rounded">~/.claude/settings.json</code>:
          </p>
          <CodeBlock code={settingsJson} label="~/.claude/settings.json" />
          <p className="text-xs text-muted-foreground">
            If the file already exists, merge the <code className="bg-muted px-1 rounded">hooks</code> block into its contents.
          </p>
        </Step>

        {/* Step 5 — link folders (UNI-01 / UNI-09) */}
        <Step n={5} title="Link folders to projects">
          <p className="text-sm text-muted-foreground">
            Projects created in Kogno with a new or picked Drive folder already have a <code className="text-xs bg-muted px-1 py-0.5 rounded">.kogno.json</code>.
            For any other folder (a repository, an older Drive folder), add the project&apos;s folder as a <em>Local folder / Claude Code</em> link on
            the project page, or put this file at the folder&apos;s root (the slug is under the project&apos;s name):
          </p>
          <CodeBlock code={`{\n  "slug": "group/project",\n  "projectId": "<the project's id>",\n  "workspace": "${appUrl.replace(/^https?:\/\//, "")}"\n}`} label=".kogno.json" />
        </Step>

        {/* Step 6 — MCP (advanced) */}
        <Step n={6} title="Enable MCP for full access">
          <p className="text-sm text-muted-foreground">
            The hook injects a summary. MCP gives Claude full access to read and write notes, tasks and projects in real time.
          </p>
          <button
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="flex items-center gap-1.5 text-sm text-primary hover:underline"
          >
            {showAdvanced ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            {showAdvanced ? "Hide" : "Show MCP configuration"}
          </button>
          {showAdvanced && (
            <CodeBlock code={mcpConfig} label="~/.claude/claude_desktop_config.json or .mcp.json" />
          )}
        </Step>
      </div>

      {/* Done */}
      <div className="rounded-lg border border-green-200 bg-green-50 dark:border-green-900 dark:bg-green-950/20 p-4 space-y-1">
        <p className="text-sm font-semibold text-green-700 dark:text-green-400">All set</p>
        <p className="text-xs text-green-600 dark:text-green-500">
          Open a new Claude Code session. You should see the message
          &quot;Loading Kogno context...&quot; while the context is injected.
          Claude now knows your projects, tasks and recent notes from the first second.
        </p>
      </div>
    </div>
  )
}
