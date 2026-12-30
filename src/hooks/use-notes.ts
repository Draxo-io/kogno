"use client"

import { useState, useEffect, useCallback } from "react"
import type { NoteListItem, NoteWithRelations } from "@/types/note"

type ArchiveFilter = "active" | "all" | "archived"

interface NoteFilters {
  projectId?: string
  personId?: string
  dateFrom?: string
  dateTo?: string
  source?: string  // "human" | "agent" | "all" — default "human" on server
}

/**
 * The notes list (GET /api/notes, lite shape: no bodies). `enabled: false`
 * skips the request (e.g. the Archived section until it is opened).
 */
export function useNotes(filter: ArchiveFilter = "active", serverFilters: NoteFilters = {}, { enabled = true }: { enabled?: boolean } = {}) {
  const [notes, setNotes] = useState<NoteListItem[]>([])
  const [loading, setLoading] = useState(enabled)
  const [loaded, setLoaded] = useState(false)

  const fetchNotes = useCallback(async () => {
    if (!enabled) return
    const params = new URLSearchParams()
    if (filter === "archived") params.set("archived", "true")
    else if (filter === "all") params.set("archived", "all")
    if (serverFilters.projectId) params.set("projectId", serverFilters.projectId)
    if (serverFilters.personId) params.set("personId", serverFilters.personId)
    if (serverFilters.dateFrom) params.set("dateFrom", serverFilters.dateFrom)
    if (serverFilters.dateTo) params.set("dateTo", serverFilters.dateTo)
    if (serverFilters.source) params.set("source", serverFilters.source)

    const url = `/api/notes${params.toString() ? `?${params.toString()}` : ""}`
    try {
      const res = await fetch(url)
      if (res.ok) { setNotes(await res.json()); setLoaded(true) }
    } catch { /* offline: keep what we have */ }
    setLoading(false)
  }, [enabled, filter, serverFilters.projectId, serverFilters.personId, serverFilters.dateFrom, serverFilters.dateTo, serverFilters.source])

  useEffect(() => { fetchNotes() }, [fetchNotes])

  const createNote = async (data: {
    title: string
    isDraft?: boolean
    body?: Record<string, unknown> | null
    date?: string
    time?: string
    locationType?: string | null
    locationValue?: string | null
    locationLink?: string | null
    locationLat?: number | null
    locationLng?: number | null
    calendarEventId?: string | null
    eventEndAt?: string | null
    driveFiles?: unknown[]
    projectIds?: string[]
    personIds?: string[]
  }) => {
    const res = await fetch("/api/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    })
    if (res.ok) {
      const note = await res.json()
      setNotes((prev) => [note, ...prev])
      return note
    }
    return null
  }

  const archiveNote = async (id: string) => {
    const res = await fetch(`/api/notes/${id}`, { method: "DELETE" })
    if (res.ok) setNotes((prev) => prev.filter((n) => n.id !== id))
  }

  const unarchiveNote = async (id: string) => {
    const res = await fetch(`/api/notes/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archivedAt: null }),
    })
    if (res.ok) {
      if (filter === "archived") setNotes((prev) => prev.filter((n) => n.id !== id))
      else fetchNotes()
    }
    return res.ok
  }

  return { notes, loading, loaded, createNote, archiveNote, unarchiveNote, refetch: fetchNotes }
}

export function useNote(id: string) {
  const [note, setNote] = useState<NoteWithRelations | null>(null)
  const [loading, setLoading] = useState(true)

  // Reset state whenever the note ID changes so we never show stale content
  // from a previously-viewed note while the new one is loading.
  useEffect(() => {
    setNote(null)
    setLoading(true)
  }, [id])

  const fetchNote = useCallback(async () => {
    const res = await fetch(`/api/notes/${id}`)
    if (res.ok) setNote(await res.json())
    setLoading(false)
  }, [id])

  useEffect(() => { fetchNote() }, [fetchNote])

  // Returns whether the write actually landed. Callers must not treat a
  // failed save as saved — doing so silently discards the user's work.
  const updateNote = async (data: Record<string, unknown>): Promise<boolean> => {
    let res: Response
    try {
      res = await fetch(`/api/notes/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      })
    } catch {
      return false // offline / network dropped
    }
    if (!res.ok) return false
    const updated = await res.json()
    setNote((prev) => prev ? { ...prev, ...updated } : updated)
    return true
  }

  const addAnnotation = async (text: string) => {
    const res = await fetch(`/api/notes/${id}/annotations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    })
    if (res.ok) {
      fetchNote()
    }
  }

  const updateAnnotation = async (annotationId: string, text: string) => {
    const res = await fetch(`/api/notes/${id}/annotations/${annotationId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    })
    if (res.ok) {
      fetchNote()
    }
  }

  const deleteAnnotation = async (annotationId: string) => {
    const res = await fetch(`/api/notes/${id}/annotations/${annotationId}`, {
      method: "DELETE",
    })
    if (res.ok) {
      fetchNote()
    }
  }

  return { note, loading, updateNote, addAnnotation, updateAnnotation, deleteAnnotation, refetch: fetchNote }
}
