"use client"

import { useState, useEffect, useCallback } from "react"
import type { RoutineWithRelations } from "@/types/routine"

type ArchiveFilter = "active" | "all" | "archived"

export function useRoutinesList(filter: ArchiveFilter = "active") {
  const [routines, setRoutines] = useState<RoutineWithRelations[]>([])
  const [loading, setLoading] = useState(true)

  const fetch_ = useCallback(async () => {
    const url =
      filter === "archived"
        ? "/api/routines?archived=true"
        : filter === "all"
          ? "/api/routines?archived=all"
          : "/api/routines"
    const res = await fetch(url)
    if (res.ok) setRoutines(await res.json())
    setLoading(false)
  }, [filter])

  useEffect(() => { fetch_() }, [fetch_])

  const createRoutine = async (data: {
    title: string
    description?: string
    important?: boolean
    startDate: string
    endDate?: string
    repeatType: string
    repeatInterval?: number
    repeatDays?: number[]
    repeatMonthBy?: string
    repeatFrom?: "SCHEDULE" | "COMPLETION"
    projectIds?: string[]
  }) => {
    const res = await fetch("/api/routines", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    })
    if (res.ok) {
      const r = await res.json()
      setRoutines((prev) => [r, ...prev])
      return r
    }
    return null
  }

  const unarchiveRoutine = async (id: string) => {
    const res = await fetch(`/api/routines/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "ACTIVE" }),
    })
    if (res.ok) fetch_()
  }

  return { routines, loading, createRoutine, unarchiveRoutine, refetch: fetch_ }
}

export function useRoutine(id: string) {
  const [routine, setRoutine] = useState<RoutineWithRelations | null>(null)
  const [loading, setLoading] = useState(true)

  const fetch_ = useCallback(async () => {
    const res = await fetch(`/api/routines/${id}`)
    if (res.ok) setRoutine(await res.json())
    setLoading(false)
  }, [id])

  useEffect(() => { fetch_() }, [fetch_])

  const updateRoutine = async (data: Record<string, unknown>) => {
    const res = await fetch(`/api/routines/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    })
    if (res.ok) fetch_()
  }

  const archiveRoutine = async () => {
    // Always archive future tasks — never leave orphan tasks behind
    await fetch(`/api/routines/${id}?archiveTasks=true`, { method: "DELETE" })
  }

  const generateTasks = async () => {
    const res = await fetch(`/api/routines/${id}/generate`, { method: "POST" })
    if (res.ok) fetch_()
  }

  return { routine, loading, updateRoutine, archiveRoutine, generateTasks, refetch: fetch_ }
}
