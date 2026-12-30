"use client"

import { toast } from "@/components/toaster"
import { McpBadge } from "@/components/ui/mcp-badge"
import { useState, useEffect, useCallback } from "react"
import { useRouter } from "next/navigation"
import {
  ArrowLeft, FileText, Mail, Phone,
  Building2, Briefcase, Pencil, Save, X, Plus, Linkedin,
  Twitter, Instagram, Facebook, RefreshCw, AlignLeft, Loader2,
  MoreHorizontal, ImageIcon, UploadCloud, Archive, MessageCircle, ChevronDown,
} from "lucide-react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { ContextBox, meetingLine, PersonOverviewSections, type OverviewTask, type PersonOverviewData } from "./person-overview"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { usePerson } from "@/hooks/use-people"
import { PersonAvatar } from "./people-list"
import { cn } from "@/lib/utils"
import type { ContactEntry, PersonWithRelations } from "@/types/person"
import type { TaskWithRelations } from "@/types/task"
import { TaskDialog } from "@/components/tasks/task-dialog"
import { useProjects, usePeople } from "@/hooks/use-tasks"
import { useTaskDialogActions } from "@/hooks/use-task-dialog-actions"
import { startGoogleConsent } from "@/app/actions/google-consent"

const EMAIL_LABELS = ["work", "home", "other"]
const PHONE_LABELS = ["mobile", "work", "home", "other"]

function EntryList({
  entries,
  labels,
  onChange,
  placeholder,
  type = "text",
}: {
  entries: ContactEntry[]
  labels: string[]
  onChange: (entries: ContactEntry[]) => void
  placeholder: string
  type?: string
}) {
  const add = () => onChange([...entries, { label: labels[0], value: "" }])
  const remove = (i: number) => onChange(entries.filter((_, idx) => idx !== i))
  const update = (i: number, field: "label" | "value", val: string) =>
    onChange(entries.map((e, idx) => (idx === i ? { ...e, [field]: val } : e)))

  return (
    <div className="space-y-2">
      {entries.map((entry, i) => (
        <div key={i} className="flex gap-2">
          <select
            value={entry.label}
            onChange={(e) => update(i, "label", e.target.value)}
            className="h-9 w-24 shrink-0 rounded-md border border-input bg-transparent px-2 text-xs text-muted-foreground"
          >
            {labels.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
          <Input
            type={type}
            value={entry.value}
            onChange={(e) => update(i, "value", e.target.value)}
            placeholder={placeholder}
            className="flex-1 h-9"
          />
          <button type="button" onClick={() => remove(i)} className="text-muted-foreground hover:text-destructive transition-colors">
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={add}
        className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
      >
        <Plus className="h-3.5 w-3.5" />
        Add
      </button>
    </div>
  )
}

export function PersonDetail({ personId }: { personId: string }) {
  const router = useRouter()
  const { person, loading, updatePerson, syncGoogleContacts, refetch } = usePerson(personId)

  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [autoSyncing, setAutoSyncing] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [contactsScopeMissing, setContactsScopeMissing] = useState(false)
  const [overview, setOverview] = useState<PersonOverviewData | null>(null)
  const [photoBusy, setPhotoBusy] = useState<null | "find" | "google">(null)
  const [notice, setNotice] = useState<{ text: string; consent?: "contactsWrite" } | null>(null)

  // Edit form state
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [phone, setPhone] = useState("")
  const [company, setCompany] = useState("")
  const [title, setTitle] = useState("")
  const [bio, setBio] = useState("")
  const [linkedin, setLinkedin] = useState("")
  const [twitter, setTwitter] = useState("")
  const [instagram, setInstagram] = useState("")
  const [facebook, setFacebook] = useState("")
  const [emails, setEmails] = useState<ContactEntry[]>([])
  const [phones, setPhones] = useState<ContactEntry[]>([])

  // PPL-02: what I owe, what I'm waiting on, meetings and projects — one request.
  const refetchTasks = useCallback(() => {
    fetch(`/api/people/${personId}/overview`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setOverview(d) })
      .catch(() => {})
  }, [personId])
  useEffect(() => { refetchTasks() }, [refetchTasks])

  // Tasks open in the same dialog as the board, right here — leaving for
  // /tasks lost the person's context and the task itself.
  const allProjectsList = useProjects()
  const allPeopleList = usePeople()
  const [taskDialogOpen, setTaskDialogOpen] = useState(false)
  const [editingTask, setEditingTask] = useState<TaskWithRelations | null>(null)
  const closeTaskDialog = () => { setTaskDialogOpen(false); setEditingTask(null) }
  // Create (closes only on success), cancel and "worked on it" (with its note).
  const dialogActions = useTaskDialogActions({ close: closeTaskDialog, refresh: refetchTasks })

  // A meeting agenda already linked to this person, opened straight away.
  const createAgenda = async () => {
    const res = await fetch("/api/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: `Meeting with ${person?.name ?? ""}`.trim(), isDraft: true, personIds: [personId] }),
    })
    if (res.ok) {
      const note = await res.json()
      router.push(`/notes/${note.id}?new=1`)
    }
  }

  const setTaskStatus = async (id: string, status: "DONE" | "NOT_DONE") => {
    // Optimistic: move it between the open lists and "done" at once, then reconcile
    setOverview((prev) => {
      if (!prev) return prev
      const all = [...prev.iOwe, ...prev.waitingOn, ...prev.done]
      const t = all.find((x) => x.id === id)
      if (!t) return prev
      const moved = { ...t, status }
      const rest = (list: OverviewTask[]) => list.filter((x) => x.id !== id)
      return status === "DONE"
        ? { ...prev, iOwe: rest(prev.iOwe), waitingOn: rest(prev.waitingOn), done: [moved, ...rest(prev.done)] }
        : { ...prev, done: rest(prev.done), ...(t.assigneePersonId ? { waitingOn: [...prev.waitingOn, moved] } : { iOwe: [...prev.iOwe, moved] }) }
    })
    await fetch(`/api/tasks/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    })
    refetchTasks()
    // TSK-16: completing is immediate (also from the dialog's "What now?"), so
    // it always offers an undo.
    if (status === "DONE") toast({ message: "Completed", actions: [{ label: "Undo", onClick: () => setTaskStatus(id, "NOT_DONE") }] })
  }

  useEffect(() => {
    if (person && editing) {
      setName(person.name)
      setEmail(person.email ?? "")
      setPhone(person.phone ?? "")
      setCompany(person.company ?? "")
      setTitle(person.title ?? "")
      setBio(person.bio ?? "")
      setLinkedin(person.linkedin ?? "")
      setTwitter(person.twitter ?? "")
      setInstagram(person.instagram ?? "")
      setFacebook(person.facebook ?? "")
      setEmails(person.emails ?? [])
      setPhones(person.phones ?? [])
    }
  }, [editing, person])

  const handleSave = async () => {
    setSaving(true)
    await updatePerson({
      name: name.trim() || person!.name,
      email: email.trim() || null,
      phone: phone.trim() || null,
      company: company.trim() || null,
      title: title.trim() || null,
      bio: bio.trim() || null,
      linkedin: linkedin.trim() || null,
      twitter: twitter.trim() || null,
      instagram: instagram.trim() || null,
      facebook: facebook.trim() || null,
      emails: emails.filter((e) => e.value.trim()),
      phones: phones.filter((p) => p.value.trim()),
    })
    setSaving(false)
    setEditing(false)
  }

  // Auto-save a single field and silently try to sync Google Contacts
  const handleEmailBlur = async () => {
    const trimmed = email.trim()
    if (!trimmed || trimmed === person?.email) return
    await updatePerson({ email: trimmed })
    setAutoSyncing(true)
    await syncGoogleContacts().catch(() => {})
    setAutoSyncing(false)
  }

  const handlePhoneBlur = async () => {
    const trimmed = phone.trim()
    if (!trimmed || trimmed === person?.phone) return
    await updatePerson({ phone: trimmed })
    // Sync only makes sense when there's an email to search by
    if (email.trim() || person?.email) {
      setAutoSyncing(true)
      await syncGoogleContacts().catch(() => {})
      setAutoSyncing(false)
    }
  }

  const handleSync = async () => {
    setSyncing(true)
    setSyncError(null)
    setContactsScopeMissing(false)
    const res = await syncGoogleContacts()
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      if (data.error === "contacts_scope_missing" || data.error === "no_token") {
        setContactsScopeMissing(true)
        setSyncError("Google Contacts isn't connected yet.")
      } else if (data.error === "token_expired") {
        setSyncError("Session expired. Sign out and sign back in.")
      } else if (data.error === "not_found") {
        setSyncError("No matching contact found for this email.")
      } else if (data.error === "no_email") {
        setSyncError("Add an email address first to sync contacts.")
      } else if (data.error === "no_provider") {
        setSyncError("No Google account linked. Sign out and sign back in.")
      } else {
        const detail = data.detail ? ` — ${data.detail}` : ""
        setSyncError(`Sync failed (${data.error ?? "unknown"})${detail}`)
      }
    }
    setSyncing(false)
  }

  // PPL-01: look for a photo now (Gravatar, unavatar, company logo).
  const findPhoto = async () => {
    if (photoBusy) return
    setPhotoBusy("find")
    try {
      const res = await fetch(`/api/people/${personId}/avatar`, { method: "POST" })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) setNotice({ text: d.error ?? "Could not look for a photo." })
      else if (!d.avatarUrl) setNotice({ text: "No photo found. The initials stay until one appears." })
      else { setNotice(null); await refetch() }
    } finally {
      setPhotoBusy(null)
    }
  }

  // PPL-01: only on this explicit click — copies the photo to the Google contact.
  const savePhotoToGoogle = async () => {
    if (photoBusy) return
    setPhotoBusy("google")
    try {
      const res = await fetch(`/api/people/${personId}/google-photo`, { method: "POST" })
      const d = await res.json().catch(() => ({}))
      if (res.ok) setNotice({ text: "Photo saved to Google Contacts." })
      else if (d.code === "scope_missing") setNotice({ text: "Kogno needs permission to change your Google contacts.", consent: "contactsWrite" })
      else setNotice({ text: d.error ?? "Could not save the photo to Google Contacts." })
    } finally {
      setPhotoBusy(null)
    }
  }

  if (loading) return <PersonDetailSkeleton />
  if (!person) return <div className="flex items-center justify-center p-12 text-muted-foreground">Person not found</div>

  const allEmails = [
    ...(person.email ? [{ label: "primary", value: person.email }] : []),
    ...(person.emails ?? []),
  ]
  const allPhones = [
    ...(person.phone ? [{ label: "primary", value: person.phone }] : []),
    ...(person.phones ?? []),
  ]

  const canSaveToGoogle = !!person.googleContactId && !!person.avatarUrl && person.avatarSource !== "GOOGLE" && person.avatarSource !== "MANUAL"

  return (
    <div className="flex h-full flex-col">
      {/* Top bar: back, and everything that isn't for the conversation in ⋯ */}
      <div className="flex items-center gap-2 border-b px-3 py-2.5 md:px-6">
        <Button variant="ghost" size="sm" aria-label="Back" onClick={() => router.push("/people")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-muted-foreground md:hidden">{editing ? "Edit contact" : ""}</span>
        <div className="ml-auto flex items-center gap-1">
          {person.archivedAt && !editing && (
            <Button variant="outline" size="sm" onClick={() => updatePerson({ archivedAt: null })}>Unarchive</Button>
          )}
          {!editing && (
            <DropdownMenu>
              <DropdownMenuTrigger aria-label="More actions" className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground cursor-pointer">
                <MoreHorizontal className="h-4 w-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuItem onClick={() => setEditing(true)} className="gap-2 cursor-pointer"><Pencil className="h-4 w-4" /> Edit contact</DropdownMenuItem>
                {person.email && (
                  <DropdownMenuItem onClick={handleSync} disabled={syncing} className="gap-2 cursor-pointer"><RefreshCw className="h-4 w-4" /> Sync with Google Contacts</DropdownMenuItem>
                )}
                {person.avatarSource !== "GOOGLE" && person.avatarSource !== "MANUAL" && (
                  <DropdownMenuItem onClick={findPhoto} disabled={!!photoBusy} className="gap-2 cursor-pointer"><ImageIcon className="h-4 w-4" /> Find photo</DropdownMenuItem>
                )}
                {canSaveToGoogle && (
                  <DropdownMenuItem onClick={savePhotoToGoogle} disabled={!!photoBusy} className="gap-2 cursor-pointer"><UploadCloud className="h-4 w-4" /> Save photo to Google Contacts</DropdownMenuItem>
                )}
                {!person.archivedAt && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="gap-2 cursor-pointer text-destructive focus:text-destructive"
                      onClick={async () => {
                        if (!confirm(`Archive ${person.name}? Their notes and tasks stay; you can unarchive them later.`)) return
                        await fetch(`/api/people/${personId}`, { method: "DELETE" })
                        router.push("/people")
                      }}
                    >
                      <Archive className="h-4 w-4" /> Archive
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        <div className={cn("mx-auto p-4 md:p-6 space-y-4", editing ? "max-w-2xl" : "max-w-5xl")}>

          {/* Photo lookups and Google write-back (PPL-01) */}
          {notice && (
            <div role="status" className="flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-2.5 text-xs">
              <span className="flex-1">{notice.text}</span>
              {notice.consent && (
                <button
                  className="font-medium underline underline-offset-2"
                  onClick={async () => {
                    const result = await startGoogleConsent(notice.consent!, window.location.pathname)
                    if ("url" in result) window.location.assign(result.url)
                  }}
                >
                  Give permission
                </button>
              )}
              <button onClick={() => setNotice(null)} aria-label="Close"><X className="h-3.5 w-3.5" /></button>
            </div>
          )}

          {/* Sync error */}
          {syncError && (
            <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-300">
              <span className="flex-1">{syncError}</span>
              {contactsScopeMissing && (
                <button
                  className="font-medium underline underline-offset-2"
                  onClick={async () => {
                    const result = await startGoogleConsent("contacts", window.location.pathname)
                    if ("url" in result) window.location.assign(result.url)
                  }}
                >
                  Connect Google Contacts
                </button>
              )}
              <button onClick={() => setSyncError(null)} aria-label="Close"><X className="h-3.5 w-3.5" /></button>
            </div>
          )}


          {/* ── EDIT MODE ── */}
          {editing ? (
            <div className="space-y-5">
              {/* Avatar + name row */}
              <div className="flex items-center gap-4">
                <PersonAvatar person={person} size="lg" />
                <div className="flex-1 space-y-1">
                  <Label htmlFor="edit-name">Name</Label>
                  <Input id="edit-name" value={name} onChange={(e) => setName(e.target.value)} className="h-9" />
                </div>
              </div>

              <Separator />

              {/* Work */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="edit-company"><Building2 className="inline h-3.5 w-3.5 mr-1" />Company</Label>
                  <Input id="edit-company" value={company} onChange={(e) => setCompany(e.target.value)} className="h-9" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-title"><Briefcase className="inline h-3.5 w-3.5 mr-1" />Title</Label>
                  <Input id="edit-title" value={title} onChange={(e) => setTitle(e.target.value)} className="h-9" />
                </div>
              </div>

              {/* Primary email & phone */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="edit-email" className="flex items-center gap-1.5">
                    <Mail className="h-3.5 w-3.5" />Primary email
                    {autoSyncing && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
                  </Label>
                  <Input id="edit-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} onBlur={handleEmailBlur} className="h-9" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-phone" className="flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5" />Primary phone
                    {autoSyncing && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
                  </Label>
                  <Input id="edit-phone" value={phone} onChange={(e) => setPhone(e.target.value)} onBlur={handlePhoneBlur} className="h-9" />
                </div>
              </div>

              {/* Additional emails */}
              <div className="space-y-1.5">
                <Label><Mail className="inline h-3.5 w-3.5 mr-1" />Additional emails</Label>
                <EntryList entries={emails} labels={EMAIL_LABELS} onChange={setEmails} placeholder="email@..." type="email" />
              </div>

              {/* Additional phones */}
              <div className="space-y-1.5">
                <Label><Phone className="inline h-3.5 w-3.5 mr-1" />Additional phones</Label>
                <EntryList entries={phones} labels={PHONE_LABELS} onChange={setPhones} placeholder="+1 555..." />
              </div>

              <Separator />

              {/* Social links */}
              <div className="space-y-3">
                <p className="text-sm font-medium">Social</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-linkedin" className="flex items-center gap-1.5"><Linkedin className="h-3.5 w-3.5" />LinkedIn</Label>
                    <Input id="edit-linkedin" value={linkedin} onChange={(e) => setLinkedin(e.target.value)} placeholder="linkedin.com/in/..." className="h-9" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-twitter" className="flex items-center gap-1.5"><Twitter className="h-3.5 w-3.5" />Twitter / X</Label>
                    <Input id="edit-twitter" value={twitter} onChange={(e) => setTwitter(e.target.value)} placeholder="@username" className="h-9" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-instagram" className="flex items-center gap-1.5"><Instagram className="h-3.5 w-3.5" />Instagram</Label>
                    <Input id="edit-instagram" value={instagram} onChange={(e) => setInstagram(e.target.value)} placeholder="@username" className="h-9" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-facebook" className="flex items-center gap-1.5"><Facebook className="h-3.5 w-3.5" />Facebook</Label>
                    <Input id="edit-facebook" value={facebook} onChange={(e) => setFacebook(e.target.value)} placeholder="facebook.com/..." className="h-9" />
                  </div>
                </div>
              </div>

              <Separator />

              {/* Bio */}
              <div className="space-y-1.5">
                <Label htmlFor="edit-bio"><AlignLeft className="inline h-3.5 w-3.5 mr-1" />Notes / Bio</Label>
                <textarea
                  id="edit-bio"
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Notes about this person..."
                  rows={3}
                  className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm resize-none focus:outline-none focus:ring-1 focus:ring-ring"
                />
              </div>

              {/* Actions */}
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={saving}>
                  <X className="mr-1.5 h-3.5 w-3.5" /> Cancel
                </Button>
                <Button type="button" onClick={handleSave} disabled={saving} className="gap-1.5">
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  Save
                </Button>
              </div>
            </div>
          ) : (
            /* ── VIEW MODE ── PPL-02, "I'm about to talk to them": header with
               the contacts and actions, Context, I owe, Waiting on, latest
               meetings, projects in common. No tabs, nothing twice. */
            <div className="space-y-4">
              <PersonHeader
                person={person}
                allEmails={allEmails}
                allPhones={allPhones}
                meetings={overview?.meetings ?? null}
                onAgenda={createAgenda}
                onTask={() => { setEditingTask(null); setTaskDialogOpen(true) }}
                onMerged={() => window.location.reload()}
              />
              <ContextBox person={person} onSave={(bio) => updatePerson({ bio })} />
              {overview ? (
                <PersonOverviewSections
                  person={person}
                  data={overview}
                  allNotes={person.notes}
                  onOpenTask={(t) => { setEditingTask(t); setTaskDialogOpen(true) }}
                  onToggleTask={(t) => setTaskStatus(t.id, t.status === "DONE" ? "NOT_DONE" : "DONE")}
                />
              ) : (
                <div className="grid gap-4 md:grid-cols-2"><Skeleton className="h-32" /><Skeleton className="h-32" /></div>
              )}
            </div>
          )}
        </div>
      </div>

      <TaskDialog
        open={taskDialogOpen}
        onClose={closeTaskDialog}
        onSave={dialogActions.onSave}
        onChanged={() => refetchTasks()}
        onRemoved={() => refetchTasks()}
        onCreated={() => refetchTasks()}
        onCancel={dialogActions.onCancel}
        onToggleStatus={(id, currentStatus) => {
          setTaskStatus(id, currentStatus === "DONE" ? "NOT_DONE" : "DONE")
          if (currentStatus !== "DONE") closeTaskDialog()
        }}
        onWorkedOn={dialogActions.onWorkedOn}
        task={editingTask}
        projects={allProjectsList}
        people={allPeopleList}
        defaultPersonIds={editingTask ? undefined : [personId]}
      />
    </div>
  )
}

// ─── View-mode building blocks ──────────────────────────────────────────────

type ContactValue = { label: string; value: string }

function waLink(phone: string): string {
  return `https://wa.me/${phone.replace(/[^\d+]/g, "").replace(/^\+/, "")}`
}

function socialHref(kind: "linkedin" | "twitter" | "instagram" | "facebook", v: string): string {
  if (v.startsWith("http")) return v
  if (kind === "twitter") return `https://x.com/${v.replace("@", "")}`
  if (kind === "instagram") return `https://instagram.com/${v.replace("@", "")}`
  if (kind === "facebook") return `https://facebook.com/${v}`
  return `https://${v}`
}

/**
 * PPL-02 header: big avatar, name, role and company, email and phone, the
 * meeting line, and Call · WhatsApp · Email · + Agenda · + Task. Extra
 * emails, phones and social links fold under "More contact details".
 */
function PersonHeader({
  person, allEmails, allPhones, meetings, onAgenda, onTask, onMerged,
}: {
  person: PersonWithRelations
  allEmails: ContactValue[]
  allPhones: ContactValue[]
  meetings: PersonOverviewData["meetings"] | null
  onAgenda: () => void
  onTask: () => void
  onMerged: () => void
}) {
  const [merging, setMerging] = useState<string | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const firstEmail = allEmails[0]?.value
  const firstPhone = allPhones[0]?.value
  const socials = ([
    ["linkedin", person.linkedin, Linkedin],
    ["twitter", person.twitter, Twitter],
    ["instagram", person.instagram, Instagram],
    ["facebook", person.facebook, Facebook],
  ] as const).filter(([, v]) => !!v)
  const extra = allEmails.length - (firstEmail ? 1 : 0) + allPhones.length - (firstPhone ? 1 : 0) + socials.length

  // Keep this record and fold the other one into it (tasks, notes, projects,
  // contacts move over; the other is archived).
  const mergeInto = async (otherId: string, otherName: string) => {
    if (!confirm(`Merge "${otherName}" into this contact? Their tasks, notes and projects move here and the other one is archived.`)) return
    setMerging(otherId)
    const res = await fetch(`/api/people/${person.id}/merge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ loserId: otherId }),
    })
    setMerging(null)
    if (res.ok) onMerged()
  }

  return (
    <header data-testid="person-header" className="rounded-xl border bg-card p-4 md:p-5">
      <div className="flex items-start gap-4">
        <PersonAvatar person={person} size="xl" />
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold leading-tight">
            {person.name} <McpBadge record={person} className="ml-1 align-middle" />
          </h1>
          {(person.title || person.company) && (
            <p className="mt-0.5 text-sm text-muted-foreground">{[person.title, person.company].filter(Boolean).join(" · ")}</p>
          )}
          {(firstEmail || firstPhone) && (
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm">
              {firstEmail && <a href={`mailto:${firstEmail}`} className="truncate text-primary hover:underline">{firstEmail}</a>}
              {firstPhone && <a href={`tel:${firstPhone}`} className="whitespace-nowrap hover:underline">{firstPhone}</a>}
            </p>
          )}
          <p className="mt-1 text-xs text-muted-foreground" data-testid="person-meeting-line">
            {meetings ? meetingLine(meetings) : "\u00a0"}
          </p>
        </div>
      </div>

      {/* Actions: thumb-sized on the phone, a row on the desktop */}
      <div className="mt-4 grid grid-cols-5 gap-1.5 sm:flex sm:flex-wrap sm:gap-2">
        <HeaderAction href={firstPhone ? `tel:${firstPhone}` : undefined} label="Call" icon={<Phone className="h-4 w-4" />} />
        <HeaderAction href={firstPhone ? waLink(firstPhone) : undefined} label="WhatsApp" external icon={<MessageCircle className="h-4 w-4" />} />
        <HeaderAction href={firstEmail ? `mailto:${firstEmail}` : undefined} label="Email" icon={<Mail className="h-4 w-4" />} />
        <HeaderAction onClick={onAgenda} label="Agenda" plus icon={<FileText className="h-4 w-4" />} />
        <HeaderAction onClick={onTask} label="Task" plus icon={<Plus className="h-4 w-4" />} />
      </div>

      {extra > 0 && (
        <div className="mt-3 border-t pt-2">
          <button type="button" onClick={() => setMoreOpen((v) => !v)} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", !moreOpen && "-rotate-90")} />
            More contact details ({extra})
          </button>
          {moreOpen && (
            <ul className="mt-2 grid gap-1.5 text-sm sm:grid-cols-2">
              {allEmails.slice(firstEmail ? 1 : 0).map((e, i) => (
                <li key={`e${i}`} className="flex min-w-0 items-center gap-2"><Mail className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <a href={`mailto:${e.value}`} className="truncate hover:underline">{e.value}</a><span className="text-xs capitalize text-muted-foreground">{e.label}</span></li>
              ))}
              {allPhones.slice(firstPhone ? 1 : 0).map((p, i) => (
                <li key={`p${i}`} className="flex min-w-0 items-center gap-2"><Phone className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <a href={`tel:${p.value}`} className="truncate hover:underline">{p.value}</a>
                  <a href={waLink(p.value)} target="_blank" rel="noopener noreferrer" title="Open in WhatsApp" className="text-[10px] font-semibold text-green-600">WA</a></li>
              ))}
              {socials.map(([kind, value, Icon]) => (
                <li key={kind} className="flex min-w-0 items-center gap-2"><Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <a href={socialHref(kind, value!)} target="_blank" rel="noopener noreferrer" className="truncate text-primary hover:underline">{value!.replace(/^https?:\/\/(www\.)?/, "")}</a></li>
              ))}
            </ul>
          )}
        </div>
      )}

      {person.googleContactId && (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground"><RefreshCw className="h-3 w-3" /> Synced with Google Contacts</p>
      )}

      {/* Possible duplicates */}
      {(person.possibleDuplicates?.length ?? 0) > 0 && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/20">
          <p className="font-medium text-amber-900 dark:text-amber-200">Possible duplicate</p>
          <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-300">Shares an email, phone or name with:</p>
          <ul className="mt-2 space-y-1.5">
            {person.possibleDuplicates!.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2">
                <a href={`/people/${d.id}`} className="truncate text-amber-900 underline-offset-2 hover:underline dark:text-amber-200">{d.name}</a>
                <Button size="sm" variant="outline" className="h-7 shrink-0 text-xs" disabled={merging === d.id} onClick={() => mergeInto(d.id, d.name)}>
                  {merging === d.id ? <Loader2 className="h-3 w-3 animate-spin" /> : "Merge here"}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </header>
  )
}

function HeaderAction({ href, onClick, label, icon, external, plus }: { href?: string; onClick?: () => void; label: string; icon: React.ReactNode; external?: boolean; plus?: boolean }) {
  const cls = "flex flex-col items-center gap-1 rounded-lg border px-2 py-2 text-[11px] sm:flex-row sm:gap-1.5 sm:px-3 sm:py-1.5 sm:text-xs"
  const content = <>{icon}<span>{plus ? `+ ${label}` : label}</span></>
  if (onClick) {
    return <button type="button" onClick={onClick} className={cn(cls, "text-foreground hover:bg-accent")}>{content}</button>
  }
  if (!href) {
    return <span className={cn(cls, "cursor-not-allowed text-muted-foreground/40")} title={`No ${label === "Email" ? "email" : "phone"}`}>{content}</span>
  }
  return (
    <a href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})} className={cn(cls, "text-foreground hover:bg-accent")}>
      {content}
    </a>
  )
}

function PersonDetailSkeleton() {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 p-4 md:p-6" aria-busy="true" aria-label="Loading person">
      <div className="flex items-start gap-4 rounded-xl border p-5">
        <Skeleton className="h-16 w-16 rounded-full" />
        <div className="flex-1 space-y-2"><Skeleton className="h-5 w-48" /><Skeleton className="h-4 w-64" /><Skeleton className="h-3 w-56" /></div>
      </div>
      <Skeleton className="h-16 w-full" />
      <div className="grid gap-4 md:grid-cols-2"><Skeleton className="h-32" /><Skeleton className="h-32" /></div>
    </div>
  )
}
