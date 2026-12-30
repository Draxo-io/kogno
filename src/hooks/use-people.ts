"use client"

import { useState, useEffect, useCallback } from "react"
import type { PersonWithRelations } from "@/types/person"
import { createSharedResource, useSharedResource } from "@/lib/shared-fetch"

export type PersonOption = {
  id: string
  name: string
  threeLetterCode: string
  avatarUrl?: string | null
  avatarSource?: string | null
  importedFromGoogle: boolean
  noteCount: number
  email?: string | null
  phone?: string | null
  company?: string | null
  possibleDuplicate?: boolean
  _count?: { notes?: number; tasks?: number; projects?: number }
}

type PickerPersonRow = {
  id: string; name: string; threeLetterCode: string; avatarUrl?: string | null; avatarSource?: string | null; importedFromGoogle?: boolean
  email?: string | null; phone?: string | null; company?: string | null; possibleDuplicate?: boolean
  _count?: { notes?: number; tasks?: number; projects?: number }
}

export function toPersonOptions(data: PickerPersonRow[]): PersonOption[] {
  return data.map((p) => ({
    id: p.id,
    name: p.name,
    threeLetterCode: p.threeLetterCode,
    avatarUrl: p.avatarUrl ?? null,
    avatarSource: p.avatarSource ?? null,
    importedFromGoogle: p.importedFromGoogle ?? false,
    noteCount: p._count?.notes ?? 0,
    email: p.email ?? null,
    phone: p.phone ?? null,
    company: p.company ?? null,
    possibleDuplicate: p.possibleDuplicate ?? false,
    _count: p._count,
  }))
}

/** Shared, deduplicated GET /api/people?view=picker for every picker on the page. */
export const personOptionsResource = createSharedResource<PersonOption[]>(async () => {
  const res = await fetch("/api/people?view=picker")
  if (!res.ok) throw new Error(`people ${res.status}`)
  return toPersonOptions(await res.json())
})

const NO_PEOPLE: PersonOption[] = []

/** Active people for pickers and filters (cached and shared). */
export function usePeople(): PersonOption[] {
  return useSharedResource(personOptionsResource, NO_PEOPLE)
}

type ArchiveFilter = "active" | "all" | "archived"

export function usePeopleList(filter: ArchiveFilter = "active") {
  const [people, setPeople] = useState<PersonWithRelations[]>([])
  const [loading, setLoading] = useState(true)

  const fetch_ = useCallback(async () => {
    const url =
      filter === "archived"
        ? "/api/people?archived=true"
        : filter === "all"
          ? "/api/people?archived=all"
          : "/api/people"
    const res = await fetch(url)
    if (res.ok) setPeople(await res.json())
    setLoading(false)
  }, [filter])

  useEffect(() => { fetch_() }, [fetch_])

  const createPerson = async (data: {
    name?: string
    email?: string
    phone?: string
    company?: string
    title?: string
    bio?: string
    linkedin?: string
    twitter?: string
    instagram?: string
    facebook?: string
    avatarUrl?: string
    emails?: { label: string; value: string }[]
    phones?: { label: string; value: string }[]
  }) => {
    const res = await fetch("/api/people", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    })
    if (res.ok) {
      const p = await res.json()
      setPeople((prev) => [...prev, p].sort((a, b) => a.name.localeCompare(b.name)))
      personOptionsResource.invalidate()
      return p
    }
    return null
  }

  const archivePerson = async (id: string) => {
    const res = await fetch(`/api/people/${id}`, { method: "DELETE" })
    if (res.ok) setPeople((prev) => prev.filter((p) => p.id !== id))
  }

  const unarchivePerson = async (id: string) => {
    const res = await fetch(`/api/people/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archivedAt: null }),
    })
    if (res.ok) fetch_()
  }

  return { people, loading, createPerson, archivePerson, unarchivePerson, refetch: fetch_ }
}

export function usePerson(id: string) {
  const [person, setPerson] = useState<PersonWithRelations | null>(null)
  const [loading, setLoading] = useState(true)

  const fetch_ = useCallback(async () => {
    const res = await fetch(`/api/people/${id}`)
    if (res.ok) setPerson(await res.json())
    setLoading(false)
  }, [id])

  useEffect(() => { fetch_() }, [fetch_])

  const updatePerson = async (data: Record<string, unknown>) => {
    const res = await fetch(`/api/people/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    })
    if (res.ok) fetch_()
  }

  const syncContacts = async () => {
    const res = await fetch(`/api/people/${id}/sync-contacts`, { method: "POST" })
    if (res.ok) fetch_()
    return res
  }

  // Keep old name for backwards compat
  const syncGoogleContacts = syncContacts

  return { person, loading, updatePerson, syncContacts, syncGoogleContacts, refetch: fetch_ }
}
