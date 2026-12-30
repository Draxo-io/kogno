"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Bot, Brain, CalendarDays, CheckCircle2, ChevronDown, CircleAlert, Download, FolderOpen, HardDrive, ImageIcon, Loader2, LogOut,
  Mail, RefreshCw, Shield, Trash2, User, Users, Bell, Plug, Mic,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { DateInput } from "@/components/ui/date-input"
import { startGoogleConsent } from "@/app/actions/google-consent"
import { signOutAction } from "@/app/actions/sign-out"
import { clearClientCaches } from "@/components/signed-in-shell"
import { NotificationsView } from "./notifications-view"
import { ConnectClaudeView } from "./connect-claude-view"
import { AIActivityView } from "./ai-activity-view"
import { cn } from "@/lib/utils"
import { DICTATION_LANGUAGES, type DictationLanguage } from "@/lib/dictation"
import { DeleteAccount } from "@/components/account/delete-account"

/**
 * SET-01: one Settings page with sections — Account, Integrations, Suggested
 * notes and notifications, Privacy and data, AI & MCP. Each section has an
 * anchor (/settings#notifications…); the old pages redirect here. On the
 * phone it is reached from More, and the section links scroll horizontally.
 * "AI & MCP" shows the agents' activity only (AI costs were dropped).
 */

export const SETTINGS_SECTIONS = [
  { id: "account", label: "Account", icon: User },
  { id: "integrations", label: "Integrations", icon: Plug },
  { id: "notifications", label: "Suggested notes & notifications", icon: Bell },
  { id: "privacy", label: "Privacy & data", icon: Shield },
  { id: "ai", label: "AI & MCP", icon: Bot },
] as const

type Sensitivity = "NORMAL" | "CONFIDENTIAL" | "RESTRICTED"
type Feature = "calendar" | "calendarWrite" | "contacts" | "contactsWrite" | "drive"

export interface SettingsOverview {
  account: { email: string; name: string | null; signupsClosed: boolean; birthDate: string | null; timeZone: string; dictationLanguage?: DictationLanguage; dictationAvailable?: boolean; deletionGraceDays?: number }
  google: {
    connected: boolean
    features: Record<Feature, boolean>
    meet: { lastRunAt: string; lastSuccessAt: string | null; lastError: string | null; lastErrorCode: string | null; lastResult: { scanned?: number; created?: number; attached?: number; updated?: number; failed?: number } | null } | null
    photos: Record<string, number>
  }
  mcp: { connections: { clientId: string; name: string; since: string | null }[] }
  backups: { reportedAt: string; ok?: boolean; lastDumpAt?: string | null; offsiteAt?: string | null; hourlyCopies?: number | null; note?: string | null } | null
  projects: { id: string; name: string; parentId: string | null; sensitivity: Sensitivity; effectiveSensitivity: Sensitivity }[]
}

/** "6 min ago", "3 h ago", "2 Oct". */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "never"
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return "—"
  const min = Math.round((now - t) / 60000)
  if (min < 1) return "just now"
  if (min < 60) return `${min} min ago`
  const h = Math.round(min / 60)
  if (h < 24) return `${h} h ago`
  return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" })
}

async function consent(feature: Feature) {
  const r = await startGoogleConsent(feature, "/settings#integrations")
  if ("url" in r) window.location.assign(r.url)
}

export function SettingsView() {
  const [data, setData] = useState<SettingsOverview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [active, setActive] = useState<string>("account")

  const load = useCallback(async () => {
    const res = await fetch("/api/settings/overview")
    if (res.ok) { setData(await res.json()); setError(null) } else setError("Could not load the settings.")
  }, [])
  useEffect(() => { load() }, [load])

  // The section in view lights up in the navigation.
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
        if (visible) setActive(visible.target.id)
      },
      { rootMargin: "-20% 0px -70% 0px" },
    )
    for (const s of SETTINGS_SECTIONS) {
      const el = document.getElementById(s.id)
      if (el) obs.observe(el)
    }
    return () => obs.disconnect()
  }, [data])

  // Arriving with #notifications (old links) scrolls there once loaded.
  useEffect(() => {
    if (!data || typeof window === "undefined") return
    const id = window.location.hash.slice(1)
    if (id) document.getElementById(id)?.scrollIntoView({ block: "start" })
  }, [data])

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-4 py-3 md:px-6">
        <h1 className="page-title text-[1.75rem] font-medium leading-none tracking-tight">Settings</h1>
      </div>

      {/* Phone: section links in a row that scrolls sideways */}
      <nav aria-label="Settings sections" className="flex gap-1.5 overflow-x-auto border-b px-4 py-2 [scrollbar-width:none] md:hidden">
        {SETTINGS_SECTIONS.map((s) => (
          <a key={s.id} href={`#${s.id}`} className={cn("shrink-0 rounded-full border px-3 py-1 text-xs", active === s.id ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground")}>
            {s.label}
          </a>
        ))}
      </nav>

      <div className="flex-1 overflow-auto" id="settings-scroll">
        <div className="mx-auto flex max-w-5xl gap-8 p-4 md:p-6">
          <nav aria-label="Settings sections" className="sticky top-0 hidden w-52 shrink-0 self-start md:block">
            <ul className="space-y-0.5">
              {SETTINGS_SECTIONS.map((s) => (
                <li key={s.id}>
                  <a href={`#${s.id}`} className={cn("flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm", active === s.id ? "bg-[var(--brand-tint)] font-medium text-[var(--brand)]" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
                    <s.icon className="h-4 w-4" /> {s.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <div className="min-w-0 flex-1 space-y-10 pb-24">
            {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
            {!data ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
            ) : (
              <>
                <AccountSection data={data} onChanged={load} />
                <IntegrationsSection data={data} onChanged={load} />
                <SettingsSection id="notifications" title="Suggested notes & notifications">
                  <NotificationsView embedded />
                </SettingsSection>
                <PrivacySection data={data} onChanged={load} />
                <SettingsSection id="ai" title="AI & MCP" description="What agents read and changed through the MCP. Open what they touched, or undo a creation or an archive.">
                  <AIActivityView embedded />
                </SettingsSection>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function SettingsSection({ id, title, description, children }: { id: string; title: string; description?: string; children: React.ReactNode }) {
  return (
    <section id={id} data-testid={`settings-${id}`} className="scroll-mt-4 space-y-4">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  )
}

function Row({ icon: Icon, title, hint, children, testId }: { icon?: typeof User; title: string; hint?: React.ReactNode; children?: React.ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        {Icon && <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
        <div className="min-w-0">
          <p className="text-sm font-medium">{title}</p>
          {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
        </div>
      </div>
      {children && <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">{children}</div>}
    </div>
  )
}

function Status({ ok, label }: { ok: boolean; label?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs", ok ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>
      {ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <CircleAlert className="h-3.5 w-3.5" />}
      {label ?? (ok ? "On" : "Off")}
    </span>
  )
}

/** One request at a time per button (the canonical double-submit guard). */
function useBusy() {
  const ref = useRef<Set<string>>(new Set())
  const [, force] = useState(0)
  const run = async (key: string, fn: () => Promise<void>) => {
    if (ref.current.has(key)) return
    ref.current.add(key); force((n) => n + 1)
    try { await fn() } finally { ref.current.delete(key); force((n) => n + 1) }
  }
  return { run, busy: (key: string) => ref.current.has(key) }
}

function AccountSection({ data, onChanged }: { data: SettingsOverview; onChanged: () => void }) {
  const [birth, setBirth] = useState(data.account.birthDate ?? "")
  const [msg, setMsg] = useState<string | null>(null)
  const { run, busy } = useBusy()
  const zones = useMemo(() => {
    try { return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [data.account.timeZone] } catch { return [data.account.timeZone] }
  }, [data.account.timeZone])

  const patch = (body: Record<string, unknown>, ok: string) => run("account", async () => {
    const res = await fetch("/api/settings/account", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const d = await res.json().catch(() => ({}))
    setMsg(res.ok ? ok : d.error ?? "Could not save")
    if (res.ok) onChanged()
  })

  return (
    <SettingsSection id="account" title="Account">
      <div className="divide-y rounded-lg border bg-card">
        <Row icon={Mail} title="Email" hint={data.account.signupsClosed ? "Sign-ups are closed: only the allowed accounts can sign in." : "Sign-ups are open on this instance (set ALLOWED_EMAILS to close them)."}>
          <span className="text-sm">{data.account.email}</span>
        </Row>
        <Row icon={CalendarDays} title="Date of birth" hint="For the seven-year view of your Milestones.">
          <div className="w-40"><DateInput value={birth} onChange={setBirth} max={new Date().toISOString().slice(0, 10)} aria-label="Date of birth" /></div>
          <Button size="sm" variant="outline" disabled={busy("account") || birth === (data.account.birthDate ?? "")} onClick={() => patch({ birthDate: birth || null }, "Date of birth saved.")}>
            Save
          </Button>
        </Row>
        <Row icon={CalendarDays} title="Time zone" hint="Your day for tasks, suggested notes and quiet hours.">
          <select aria-label="Time zone" value={data.account.timeZone} onChange={(e) => patch({ timeZone: e.target.value }, "Time zone saved.")}
            className="h-8 max-w-[14rem] rounded-md border bg-background px-2 text-sm">
            {(zones.includes(data.account.timeZone) ? zones : [data.account.timeZone, ...zones]).map((z) => <option key={z} value={z}>{z}</option>)}
          </select>
        </Row>
        <Row icon={Mic} title="Dictation language" hint={data.account.dictationAvailable === false ? "Dictation isn't set up on this server (OPENAI_API_KEY)." : "The language you speak when you dictate with the mic. The audio is transcribed by OpenAI and never stored."}>
          <select aria-label="Dictation language" value={data.account.dictationLanguage ?? "auto"} onChange={(e) => patch({ dictationLanguage: e.target.value }, "Dictation language saved.")}
            className="h-8 max-w-[14rem] rounded-md border bg-background px-2 text-sm">
            {DICTATION_LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
          </select>
        </Row>
        <Row icon={LogOut} title="Sign out" hint="Signs out on this device and clears what it cached.">
          <Button size="sm" variant="outline" className="text-[var(--danger)]" disabled={busy("signout")}
            onClick={() => run("signout", async () => { await clearClientCaches(); await signOutAction() })}>
            {busy("signout") ? "Signing out…" : "Sign out"}
          </Button>
        </Row>
        <Row icon={Download} title="Export your data" hint="Everything in one JSON file: projects, people, tasks, notes, agendas, meetings, milestones, journal and more.">
          <a href="/api/export" download className="inline-flex h-8 items-center rounded-md border px-3 text-sm hover:bg-accent">Download</a>
        </Row>
        <Row testId="delete-account" icon={Trash2} title="Delete account" hint="Deletes your account and everything in it.">
          <DeleteAccount email={data.account.email ?? ""} graceDays={data.account.deletionGraceDays ?? 30} />
        </Row>
      </div>
      {msg && <p role="status" className="text-xs text-muted-foreground">{msg}</p>}
    </SettingsSection>
  )
}

function IntegrationsSection({ data, onChanged }: { data: SettingsOverview; onChanged: () => void }) {
  const g = data.google
  const { run, busy } = useBusy()
  const [msg, setMsg] = useState<string | null>(null)
  const [hookOpen, setHookOpen] = useState(false)
  const withPhoto = (g.photos.GOOGLE ?? 0) + (g.photos.GRAVATAR ?? 0) + (g.photos.UNAVATAR ?? 0) + (g.photos.LOGO ?? 0) + (g.photos.MANUAL ?? 0)
  const total = withPhoto + (g.photos.NONE ?? 0)
  const meet = g.meet
  const r = meet?.lastResult

  const findPhotos = () => run("photos", async () => {
    const res = await fetch("/api/people/avatars", { method: "POST" })
    const d = await res.json().catch(() => ({}))
    setMsg(res.ok ? `Checked ${d.checked} people: ${d.found} photos found.` : d.error ?? "Could not look for photos.")
    if (res.ok) onChanged()
  })
  const importMeet = () => run("meet", async () => {
    const res = await fetch("/api/meetings/sync", { method: "POST" })
    const d = await res.json().catch(() => ({}))
    setMsg(res.ok ? "Meet import finished." : d.error ?? "The import failed.")
    window.dispatchEvent(new Event("kogno:review-changed"))
    onChanged()
  })

  return (
    <SettingsSection id="integrations" title="Integrations">
      <div className="rounded-lg border bg-card">
        <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
          <div>
            <p className="text-sm font-semibold">Google · {data.account.email}</p>
            <p className="text-xs text-muted-foreground">Sign-in, Calendar, Contacts, Drive, Meet</p>
          </div>
          <Status ok={g.connected} label={g.connected ? "Connected" : "Not connected"} />
        </div>
        <div className="divide-y">
          <Row testId="integration-calendar" icon={CalendarDays} title="Calendar" hint="Reading: suggested notes, notifications, “Is this the X meeting?”. Creating: events you ask Claude to schedule (never with guests)">
            {g.features.calendar ? <Status ok label="Read" /> : <Button size="sm" variant="outline" onClick={() => consent("calendar")}>Connect</Button>}
            {g.features.calendarWrite
              ? <Status ok label="Create events" />
              : <Button size="sm" variant="outline" onClick={() => consent("calendarWrite")}>Let Claude create events</Button>}
          </Row>
          <Row testId="integration-contacts" icon={Users} title="Contacts (read) and photos"
            hint={<>Avatars: {withPhoto} of {total} people have a photo. Writing photos to Google makes them show on your phone when they call (asked separately).</>}>
            {g.features.contacts ? <Status ok label="Read" /> : <Button size="sm" variant="outline" onClick={() => consent("contacts")}>Connect</Button>}
            {g.features.contactsWrite
              ? <Status ok label="Write photos" />
              : <Button size="sm" variant="outline" onClick={() => consent("contactsWrite")}>Give write permission</Button>}
            <Button size="sm" variant="ghost" disabled={busy("photos")} onClick={findPhotos} className="gap-1">
              {busy("photos") ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImageIcon className="h-3.5 w-3.5" />} Find photos now
            </Button>
          </Row>
          <Row testId="integration-drive" icon={HardDrive} title="Drive (folders and attachments)" hint="Project folders, note attachments, Gemini minutes">
            {g.features.drive ? <Status ok /> : <Button size="sm" variant="outline" onClick={() => consent("drive")}>Connect</Button>}
          </Row>
          <Row testId="integration-meet" icon={RefreshCw} title="Meet import"
            hint={meet
              ? meet.lastError
                ? <span className="text-[var(--danger)]">Last run {ago(meet.lastRunAt)} failed: {meet.lastError}</span>
                : <>Last: {ago(meet.lastSuccessAt ?? meet.lastRunAt)}{r ? ` · ${r.scanned ?? 0} documents · ${(r.created ?? 0) + (r.attached ?? 0) + (r.updated ?? 0)} imported` : ""}{r?.failed ? ` · ${r.failed} failed` : " · no errors"}</>
              : "Never ran yet."}>
            {meet?.lastErrorCode === "scope_missing" || meet?.lastErrorCode === "no_token" || meet?.lastErrorCode === "auth"
              ? <Button size="sm" variant="outline" onClick={() => consent("drive")}>Reconnect Google</Button>
              : null}
            <Button size="sm" variant="outline" disabled={busy("meet")} onClick={importMeet}>
              {busy("meet") && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />} Import now
            </Button>
          </Row>
        </div>
      </div>

      <div className="rounded-lg border bg-card">
        <div className="divide-y">
          <Row testId="integration-mcp" icon={Brain} title="Claude (MCP)" hint="claude.ai, the Claude app on the phone and in the car">
            <span className="text-xs text-muted-foreground">{data.mcp.connections.length} active {data.mcp.connections.length === 1 ? "connection" : "connections"}</span>
          </Row>
          {data.mcp.connections.length > 0 && (
            <ul className="px-4 py-2 text-xs text-muted-foreground">
              {data.mcp.connections.map((c) => <li key={c.clientId} className="py-0.5">{c.name}{c.since ? ` · since ${ago(c.since)}` : ""}</li>)}
            </ul>
          )}
          <Row icon={Brain} title="Claude Code (context hook)" hint="Context key and install script">
            <Button size="sm" variant="outline" onClick={() => setHookOpen((v) => !v)} aria-expanded={hookOpen} className="gap-1">
              {hookOpen ? "Hide" : "Show"} <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", hookOpen && "rotate-180")} />
            </Button>
          </Row>
          {hookOpen && <div className="px-4 py-4"><ConnectClaudeView embedded /></div>}
        </div>
      </div>
      {msg && <p role="status" className="text-xs text-muted-foreground">{msg}</p>}
    </SettingsSection>
  )
}

const LEVELS: Sensitivity[] = ["NORMAL", "CONFIDENTIAL", "RESTRICTED"]
const LEVEL_LABEL: Record<Sensitivity, string> = { NORMAL: "Normal", CONFIDENTIAL: "Confidential", RESTRICTED: "Restricted" }

function PrivacySection({ data, onChanged }: { data: SettingsOverview; onChanged: () => void }) {
  const [manage, setManage] = useState(false)
  const { run, busy } = useBusy()
  const marked = data.projects.filter((p) => p.effectiveSensitivity !== "NORMAL")
  const shown = manage ? data.projects : marked
  const b = data.backups

  const setLevel = (id: string, sensitivity: Sensitivity) => run(id, async () => {
    await fetch(`/api/projects/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sensitivity }) })
    onChanged()
  })

  return (
    <SettingsSection id="privacy" title="Privacy & data">
      <div className="rounded-lg border bg-card">
        <Row testId="privacy-sensitivity" icon={Shield} title="Sensitivity per project"
          hint={marked.length ? `${marked.map((p) => `${p.name}: ${LEVEL_LABEL[p.effectiveSensitivity].toLowerCase()}`).slice(0, 3).join(" · ")}${marked.length > 3 ? ` · +${marked.length - 3}` : ""}` : "Every project is normal. Restricted notes are never sent to cloud AI (keyword search only)."}>
          <Button size="sm" variant="outline" onClick={() => setManage((v) => !v)}>{manage ? "Done" : "Manage"}</Button>
        </Row>
        {shown.length > 0 && (
          <ul className="max-h-80 divide-y overflow-y-auto border-t">
            {shown.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 px-4 py-1.5 text-sm">
                <span className="flex min-w-0 items-center gap-1.5"><FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /><span className="truncate">{p.name}</span></span>
                <span className="flex shrink-0 items-center gap-2">
                  {p.sensitivity === "NORMAL" && p.effectiveSensitivity !== "NORMAL" && <span className="text-[11px] text-muted-foreground">inherits {LEVEL_LABEL[p.effectiveSensitivity].toLowerCase()}</span>}
                  <select aria-label={`Sensitivity of ${p.name}`} value={p.sensitivity} disabled={busy(p.id)} onChange={(e) => setLevel(p.id, e.target.value as Sensitivity)}
                    className="h-7 rounded-md border bg-background px-1.5 text-xs">
                    {LEVELS.map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
                  </select>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="divide-y rounded-lg border bg-card">
        <Row testId="privacy-backups" icon={HardDrive} title="Backups"
          hint={b
            ? <>Last dump: {ago(b.lastDumpAt ?? null)} · offsite: {ago(b.offsiteAt ?? null)} · hourly copies: {b.hourlyCopies ?? "—"}{b.note ? ` · ${b.note}` : ""}</>
            : "Not reported yet. The server's backup script reports here after each run."}>
          {b && <Status ok={b.ok !== false} label={b.ok !== false ? `OK · ${ago(b.reportedAt)}` : "Failed"} />}
        </Row>
        <Row icon={Download} title="Export everything (JSON)" hint="Tasks, notes, people, projects and routines.">
          <a href="/api/export" className="inline-flex h-8 items-center rounded-md border px-3 text-sm hover:bg-accent">Export</a>
        </Row>
      </div>
    </SettingsSection>
  )
}
