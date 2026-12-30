"use client"

import type { TaskWithRelations } from "@/types/task"
import { localDayString, type ReviewDecision } from "./follow-ups"

/**
 * Client calls for the task actions (POST /api/tasks/<id>/actions) and the
 * overdue review. Every call sends the user's calendar day as `today`, so
 * defaults ("today", "remind in 3 days", the star) follow the user's clock.
 */

export type TaskAction =
  | "worked_on" | "postpone" | "star" | "unstar"
  | "deliver" | "snooze" | "nudge" | "follow_up_task" | "convert" | "cancel"

export async function taskAction(
  id: string,
  action: TaskAction,
  extra: { date?: string; note?: string; channel?: string; routineMode?: string } = {},
): Promise<TaskWithRelations | { task: TaskWithRelations } | { archived: true }> {
  const res = await fetch(`/api/tasks/${id}/actions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, today: localDayString(), ...extra }),
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(body.error ?? `Action failed (${res.status})`)
  }
  return res.json()
}

export type { ReviewAction, ReviewDecision } from "./follow-ups"

export async function applyReview(decisions: ReviewDecision[]): Promise<{ applied: number; results: { id: string; ok: boolean; error?: string }[] }> {
  const res = await fetch("/api/tasks/review", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ decisions, today: localDayString() }),
  })
  if (!res.ok) throw new Error(`Review failed (${res.status})`)
  return res.json()
}

export async function fetchHistory(id: string): Promise<{ at: string; label: string }[]> {
  const res = await fetch(`/api/tasks/${id}/history?today=${localDayString()}`)
  if (!res.ok) return []
  return (await res.json()).events ?? []
}

export async function patchTask(id: string, body: Record<string, unknown>): Promise<TaskWithRelations> {
  const res = await fetch(`/api/tasks/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.error ?? `Save failed (${res.status})`)
  }
  return res.json()
}

// ─── TSK-20: comments (each call returns the task with its comments) ───

async function commentCall(url: string, method: string, body?: unknown): Promise<TaskWithRelations> {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.error ?? `Couldn't save the comment (${res.status})`)
  }
  return res.json()
}

export const addTaskComment = (taskId: string, text: string) => commentCall(`/api/tasks/${taskId}/comments`, "POST", { text })
export const editTaskComment = (taskId: string, commentId: string, text: string) => commentCall(`/api/tasks/${taskId}/comments/${commentId}`, "PATCH", { text })
export const deleteTaskComment = (taskId: string, commentId: string) => commentCall(`/api/tasks/${taskId}/comments/${commentId}`, "DELETE")
