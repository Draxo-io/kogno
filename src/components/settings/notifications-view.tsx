"use client"

import { useCallback, useEffect, useState } from "react"
import { Bell, BellOff, Loader2, Monitor, Repeat, Smartphone } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { detectDeviceType } from "@/lib/push-eligibility"
import type { SeriesLevel } from "@/lib/notification-rules"
import { toast } from "@/components/toaster"

/**
 * Settings → Suggested notes and notifications (NOT-11, NOT-12, NOT-14).
 * One list of rules for the bar, the desktop and the phone. A section of the
 * Settings page (SET-01, /settings#notifications); `embedded` drops the page
 * title. /settings/notifications still shows it on its own (the calendar
 * bar's "…" → Manage and the push notifications link there).
 */

interface Settings {
  barEnabled: boolean
  barIncludeNoGuests: boolean
  desktopPush: boolean
  mobilePush: boolean
  mobileStartPush: boolean
  pushOnlyWithGuests: boolean
  pushOnlyKnownPeople: boolean
  minDurationMin: number
  quietStart: string | null
  quietEnd: string | null
  muteWeekends: boolean
  timeZone: string
}

interface Rule { id: string; seriesId: string; title: string; recurrence: string | null; level: SeriesLevel | null; updatedAt: string }
interface Device { id: string; endpoint: string; deviceType: "DESKTOP" | "MOBILE"; userAgent: string | null; createdAt: string }

const JSON_HEADERS = { "Content-Type": "application/json" }

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4)
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export function NotificationsView({ embedded = false }: { embedded?: boolean } = {}) {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [rules, setRules] = useState<Rule[]>([])
  const [devices, setDevices] = useState<Device[]>([])
  const [pushConfigured, setPushConfigured] = useState(false)
  const [thisEndpoint, setThisEndpoint] = useState<string | null>(null)
  const [enabling, setEnabling] = useState(false)

  const load = useCallback(async () => {
    const res = await fetch("/api/settings/notifications")
    if (!res.ok) return
    const data = await res.json()
    setSettings(data.settings)
    setRules(data.rules)
    setDevices(data.devices)
    setPushConfigured(data.pushConfigured)
    // Quiet hours are checked on the server: keep the user's time zone there.
    // Inside Settings the Account section sets it explicitly (SET-01), so it
    // is not overwritten with this browser's zone.
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (!embedded && tz && data.settings.timeZone !== tz) {
      fetch("/api/settings/notifications", { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ timeZone: tz }) })
    }
  }, [embedded])

  useEffect(() => {
    load()
    navigator.serviceWorker?.ready
      .then((reg) => reg.pushManager?.getSubscription())
      .then((sub) => setThisEndpoint(sub?.endpoint ?? null))
      .catch(() => {})
  }, [load])

  const patch = async (data: Partial<Settings>) => {
    setSettings((prev) => (prev ? { ...prev, ...data } : prev))
    const res = await fetch("/api/settings/notifications", { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(data) })
    if (!res.ok) {
      toast({ message: (await res.json().catch(() => ({}))).error ?? "Couldn't save" })
      load()
    }
  }

  const setLevel = async (rule: Rule, level: SeriesLevel | null) => {
    setRules((prev) => (level ? prev.map((r) => (r.id === rule.id ? { ...r, level } : r)) : prev.filter((r) => r.id !== rule.id)))
    await fetch("/api/calendar/series", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ seriesId: rule.seriesId, title: rule.title, level }) })
    window.dispatchEvent(new Event("kogno:calendar-changed"))
  }

  const enablePush = async () => {
    setEnabling(true)
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
        toast({ message: "This browser can't receive notifications. On iPhone, add Kogno to the Home Screen first." })
        return
      }
      const { publicKey } = await (await fetch("/api/push/key")).json()
      if (!publicKey) {
        toast({ message: "Notifications aren't set up on this server yet (VAPID keys)." })
        return
      }
      const permission = await Notification.requestPermission()
      if (permission !== "granted") {
        toast({ message: "Notifications are blocked for Kogno in this browser." })
        return
      }
      const reg = await navigator.serviceWorker.ready
      const sub = (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) }))
      const res = await fetch("/api/push/subscriptions", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ subscription: sub.toJSON(), deviceType: detectDeviceType(navigator.userAgent, navigator.maxTouchPoints) }),
      })
      if (!res.ok) throw new Error("subscribe failed")
      setThisEndpoint(sub.endpoint)
      toast({ message: "Notifications are on for this device" })
      load()
    } catch {
      toast({ message: "Couldn't turn notifications on. Try again." })
    } finally {
      setEnabling(false)
    }
  }

  const disablePush = async () => {
    const reg = await navigator.serviceWorker.ready
    const sub = await reg.pushManager.getSubscription()
    if (sub) {
      await fetch(`/api/push/subscriptions?endpoint=${encodeURIComponent(sub.endpoint)}`, { method: "DELETE" })
      await sub.unsubscribe().catch(() => {})
    }
    setThisEndpoint(null)
    load()
  }

  if (!settings) return <div className={embedded ? "py-6 text-sm text-muted-foreground" : "p-12 text-center text-muted-foreground"}>Loading…</div>
  const thisDeviceOn = !!thisEndpoint && devices.some((d) => d.endpoint === thisEndpoint)

  return (
    <div className={embedded ? "space-y-8" : "mx-auto max-w-2xl space-y-8 p-4 md:p-8"}>
      {embedded ? (
        <p className="text-sm text-muted-foreground">One set of rules for the calendar bar, the desktop and the phone.</p>
      ) : (
        <div>
          <h1 className="page-title text-[1.75rem] font-medium leading-none tracking-tight">Suggested notes</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            One set of rules for the calendar bar, the desktop and the phone. Part of <a href="/settings#notifications" className="underline underline-offset-2">Settings</a>.
          </p>
        </div>
      )}

      <Section title="Where to suggest">
        <Toggle label="Bar at the top of the app" hint="During an event and up to 2 h after" checked={settings.barEnabled} onChange={(v) => patch({ barEnabled: v })} />
        <Toggle label="Include events without guests" hint="Your own events show in the bar only" checked={settings.barIncludeNoGuests} onChange={(v) => patch({ barIncludeNoGuests: v })} />
        <Toggle label="Desktop notification" hint="When a meeting starts" checked={settings.desktopPush} onChange={(v) => patch({ desktopPush: v })} />
        <Toggle label="Phone notification" hint="When it ends, only if there is no note yet" checked={settings.mobilePush} onChange={(v) => patch({ mobilePush: v })} />
        <Toggle
          label="Phone: also when an in-person or phone meeting starts"
          hint="Online calls (Meet, Zoom, Teams) notify the phone only at the end"
          checked={settings.mobileStartPush}
          disabled={!settings.mobilePush}
          onChange={(v) => patch({ mobileStartPush: v })}
        />
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 px-3 py-2.5 text-sm">
          {detectDeviceType(typeof navigator !== "undefined" ? navigator.userAgent : "") === "MOBILE" ? <Smartphone className="h-4 w-4" /> : <Monitor className="h-4 w-4" />}
          <span className="flex-1">
            {thisDeviceOn ? "Notifications are on for this device." : "This device doesn't receive notifications."}
            {!pushConfigured && <span className="block text-xs text-muted-foreground">Push isn&apos;t set up on this server (VAPID keys missing).</span>}
          </span>
          {thisDeviceOn ? (
            <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={disablePush}><BellOff className="h-3 w-3" /> Turn off</Button>
          ) : (
            <Button size="sm" className="h-7 gap-1 text-xs" disabled={enabling || !pushConfigured} onClick={enablePush}>
              {enabling ? <Loader2 className="h-3 w-3 animate-spin" /> : <Bell className="h-3 w-3" />} Turn on
            </Button>
          )}
        </div>
        {devices.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {devices.length} device{devices.length > 1 ? "s" : ""}: {devices.map((d) => (d.deviceType === "MOBILE" ? "phone" : "desktop")).join(", ")}
          </p>
        )}
      </Section>

      <Section title="Which meetings notify">
        <Toggle label="Only with guests" checked={settings.pushOnlyWithGuests} onChange={(v) => patch({ pushOnlyWithGuests: v })} />
        <Toggle label="Only with people already in Kogno" checked={settings.pushOnlyKnownPeople} onChange={(v) => patch({ pushOnlyKnownPeople: v })} />
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Ignore events shorter than</span>
          <select value={settings.minDurationMin} onChange={(e) => patch({ minDurationMin: Number(e.target.value) })} className="h-8 rounded-md border bg-background px-2 text-sm">
            {[0, 10, 15, 20, 30, 45].map((n) => <option key={n} value={n}>{n === 0 ? "no limit" : `${n} min`}</option>)}
          </select>
        </label>
      </Section>

      <Section title="When not to notify">
        <label className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <span>Quiet hours</span>
          <span className="flex items-center gap-1.5">
            <input type="time" value={settings.quietStart ?? ""} onChange={(e) => patch({ quietStart: e.target.value || null })} className="h-8 rounded-md border bg-background px-2 text-sm" aria-label="Quiet hours start" />
            <span className="text-muted-foreground">–</span>
            <input type="time" value={settings.quietEnd ?? ""} onChange={(e) => patch({ quietEnd: e.target.value || null })} className="h-8 rounded-md border bg-background px-2 text-sm" aria-label="Quiet hours end" />
          </span>
        </label>
        <Toggle label="Mute on weekends" checked={settings.muteWeekends} onChange={(v) => patch({ muteWeekends: v })} />
        <p className="text-xs text-muted-foreground">Time zone: {settings.timeZone}{embedded ? " (change it under Account)" : ""}</p>
      </Section>

      <Section title="Series with their own rule">
        {rules.length === 0 ? (
          <p className="text-sm text-muted-foreground">None yet. Recurring events get a rule from the bar&apos;s “…”, a notification or the “Stop notifying?” suggestion.</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {rules.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{r.title}</p>
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Repeat className="h-3 w-3" /> {r.recurrence ?? "recurring"} · since {new Date(r.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                  </p>
                </div>
                <div className="flex overflow-hidden rounded-md border text-xs">
                  {(["ALL", "BAR_ONLY", "NEVER"] as const).map((level) => (
                    <button key={level} type="button" onClick={() => setLevel(r, level)}
                      className={cn("px-2.5 py-1", r.level === level ? "bg-primary text-primary-foreground" : "hover:bg-accent")}>
                      {level === "ALL" ? "All" : level === "BAR_ONLY" ? "Bar only" : "Never"}
                    </button>
                  ))}
                </div>
                <button type="button" onClick={() => setLevel(r, null)} className="text-xs text-muted-foreground underline-offset-2 hover:underline">
                  Suggest again
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</h2>
      {children}
    </section>
  )
}

function Toggle({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={cn("flex items-center justify-between gap-3 text-sm", disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer")}>
      <span>
        {label}
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-[var(--brand,#6366f1)]" />
    </label>
  )
}
