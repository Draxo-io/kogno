"use client"

import { useState, useEffect, useCallback } from "react"
import type { ProjectWithRelations } from "@/types/project"
import { createSharedResource, useSharedResource } from "@/lib/shared-fetch"

export type ProjectOption = { id: string; name: string; parentId: string | null; hasChildren: boolean; isFavorite: boolean; personIds: string[] }

type PickerProjectRow = { id: string; name: string; parentId?: string | null; isFavorite?: boolean; people?: Array<{ personId: string }>; children?: Array<{ id: string }> }

/** Picker rows → options: "Parent › Child" names, favourites first. */
export function toProjectOptions(data: PickerProjectRow[]): ProjectOption[] {
  // Build parent name map (root projects only)
  const parentNameMap = new Map<string, string>()
  for (const p of data) {
    if (!p.parentId) parentNameMap.set(p.id, p.name)
  }
  // Deduplicate and compute display names
  const seen = new Set<string>()
  const result: ProjectOption[] = []
  for (const p of data) {
    if (seen.has(p.id)) continue
    seen.add(p.id)
    const parentName = p.parentId ? parentNameMap.get(p.parentId) : null
    result.push({
      id: p.id,
      name: parentName ? `${parentName} › ${p.name}` : p.name,
      parentId: p.parentId ?? null,
      hasChildren: (p.children?.length ?? 0) > 0,
      isFavorite: p.isFavorite ?? false,
      personIds: p.people?.map((m) => m.personId) ?? [],
    })
  }
  // Favorites first (stable: keeps the server's order otherwise)
  result.sort((a, b) => Number(b.isFavorite) - Number(a.isFavorite))
  return result
}

/** Shared, deduplicated GET /api/projects?view=picker for every picker on the page. */
export const projectOptionsResource = createSharedResource<ProjectOption[]>(async () => {
  const res = await fetch("/api/projects?view=picker")
  if (!res.ok) throw new Error(`projects ${res.status}`)
  return toProjectOptions(await res.json())
})

const NO_PROJECTS: ProjectOption[] = []

/** Active projects for pickers and filters (cached and shared). */
export function useProjects(): ProjectOption[] {
  return useSharedResource(projectOptionsResource, NO_PROJECTS)
}

type ArchiveFilter = "active" | "all" | "archived"

export function useProjectsList(filter: ArchiveFilter = "active") {
  const [projects, setProjects] = useState<ProjectWithRelations[]>([])
  const [loading, setLoading] = useState(true)

  const fetch_ = useCallback(async () => {
    const url =
      filter === "archived"
        ? "/api/projects?archived=true"
        : filter === "all"
          ? "/api/projects?archived=all"
          : "/api/projects"
    const res = await fetch(url)
    if (res.ok) setProjects(await res.json())
    setLoading(false)
  }, [filter])

  useEffect(() => { fetch_() }, [fetch_])

  const createProject = async (name: string, parentId?: string, personIds?: string[]) => {
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, parentId: parentId || undefined, personIds: personIds ?? [] }),
    })
    if (res.ok) {
      const p = await res.json()
      setProjects((prev) => [p, ...prev])
      projectOptionsResource.invalidate()
      return p
    }
    return null
  }

  const archiveProject = async (id: string) => {
    const res = await fetch(`/api/projects/${id}`, { method: "DELETE" })
    if (res.ok) setProjects((prev) => prev.filter((p) => p.id !== id))
  }

  const unarchiveProject = async (id: string) => {
    const res = await fetch(`/api/projects/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "ACTIVE" }),
    })
    if (res.ok) fetch_()
  }

  const toggleFavorite = async (id: string, isFavorite: boolean) => {
    // Optimistic update — also update nested children inside parent projects
    setProjects((prev) => prev.map((p) => {
      if (p.id === id) return { ...p, isFavorite }
      if (p.children?.some((c) => c.id === id)) {
        return { ...p, children: p.children!.map((c) => c.id === id ? { ...c, isFavorite } : c) }
      }
      return p
    }))
    const res = await fetch(`/api/projects/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isFavorite }),
    })
    if (!res.ok) fetch_() // rollback on error
  }

  return { projects, loading, createProject, archiveProject, unarchiveProject, toggleFavorite, refetch: fetch_ }
}

/**
 * A project page. Its tasks are the open ones and those done in the last 30
 * days; `allDone` (the list's "Done" / "All" filter) loads every done one.
 * Notes come one page at a time (PRJ-04): `loadMoreNotes` appends the next.
 */
export function useProject(id: string, { allDone = false }: { allDone?: boolean } = {}) {
  const [project, setProject] = useState<ProjectWithRelations | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMoreNotes, setLoadingMoreNotes] = useState(false)

  const fetch_ = useCallback(async () => {
    const res = await fetch(`/api/projects/${id}${allDone ? "?done=all" : ""}`)
    if (res.ok) setProject(await res.json())
    setLoading(false)
  }, [id, allDone])

  useEffect(() => { fetch_() }, [fetch_])

  const send = async (url: string, method: string, body?: unknown): Promise<{ ok: boolean; error?: string }> => {
    const res = await fetch(url, {
      method,
      ...(body !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    })
    if (res.ok) {
      await fetch_()
      return { ok: true }
    }
    const data = await res.json().catch(() => ({}))
    return { ok: false, error: typeof data.error === "string" ? data.error : `Request failed (${res.status})` }
  }

  const updateProject = async (data: { name?: string; description?: string | null; status?: string; isFavorite?: boolean; parentId?: string | null; personIds?: string[]; emailDomains?: string[] }) => {
    const r = await send(`/api/projects/${id}`, "PATCH", data)
    if (r.ok && (data.name !== undefined || data.status !== undefined || data.parentId !== undefined || data.isFavorite !== undefined)) projectOptionsResource.invalidate()
    return r
  }

  // PRJ-01 / UNI-03: members and their roles.
  const addMember = async (personId: string, role?: string | null) => {
    const r = await send(`/api/projects/${id}/members`, "POST", { personId, ...(role !== undefined && { role }) })
    if (r.ok) projectOptionsResource.invalidate()
    return r
  }
  const removeMember = async (personId: string) => {
    const r = await send(`/api/projects/${id}/members/${personId}`, "DELETE")
    if (r.ok) projectOptionsResource.invalidate()
    return r
  }
  const setMemberRole = (personId: string, role: string | null) => send(`/api/projects/${id}/members/${personId}`, "PATCH", { role })

  // PRJ-02 / UNI-02: folders and links.
  const addResource = (data: { type?: string; url?: string; value?: string; label?: string; externalId?: string; pickedWithPicker?: boolean }) =>
    send(`/api/projects/${id}/resources`, "POST", data)
  const removeResource = (resourceId: string) => send(`/api/projects/${id}/resources/${resourceId}`, "DELETE")

  const loadMoreNotes = async () => {
    if (!project || loadingMoreNotes) return
    setLoadingMoreNotes(true)
    try {
      const res = await fetch(`/api/projects/${id}/notes?offset=${project.notes.length}`)
      if (!res.ok) return
      const page = (await res.json()) as { total: number; notes: ProjectWithRelations["notes"] }
      setProject((prev) => {
        if (!prev) return prev
        const seen = new Set(prev.notes.map((n) => n.noteId))
        return { ...prev, notesTotal: page.total, notes: [...prev.notes, ...page.notes.filter((n) => !seen.has(n.noteId))] }
      })
    } finally {
      setLoadingMoreNotes(false)
    }
  }

  return { project, loading, updateProject, addMember, removeMember, setMemberRole, addResource, removeResource, loadMoreNotes, loadingMoreNotes, refetch: fetch_ }
}
