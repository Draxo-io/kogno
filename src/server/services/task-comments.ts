/**
 * TSK-20 — dated comments on a task. They replaced the single description
 * (20261209000001): each thing added later keeps the day it was written.
 * "me" writes from the app; "claude" through the MCP. Deleting archives.
 */

import { prisma } from "@/lib/prisma"
import { invalid, notFound } from "./errors"
import { taskInclude, withCounters } from "./tasks"

export type CommentAuthor = "me" | "claude"
const MAX = 20000

export function commentText(v: unknown): string {
  if (typeof v !== "string" || !v.trim()) throw invalid("The comment is empty")
  if (v.length > MAX) throw invalid(`A comment holds up to ${MAX} characters`)
  return v.trim()
}


async function ownTask(workspaceId: string, taskId: string) {
  const t = await prisma.task.findFirst({ where: { id: taskId, workspaceId }, select: { id: true } })
  if (!t) throw notFound()
}

async function taskResponse(workspaceId: string, taskId: string) {
  const t = await prisma.task.findFirst({ where: { id: taskId, workspaceId }, include: taskInclude })
  if (!t) throw notFound()
  return withCounters(t)
}

export async function addComment(workspaceId: string, taskId: string, text: unknown, author: CommentAuthor = "me") {
  await ownTask(workspaceId, taskId)
  await prisma.taskComment.create({ data: { taskId, text: commentText(text), author } })
  return taskResponse(workspaceId, taskId)
}

async function ownComment(workspaceId: string, taskId: string, commentId: string) {
  const c = await prisma.taskComment.findFirst({ where: { id: commentId, taskId, archivedAt: null, task: { workspaceId } }, select: { id: true } })
  if (!c) throw notFound()
}

export async function editComment(workspaceId: string, taskId: string, commentId: string, text: unknown) {
  await ownComment(workspaceId, taskId, commentId)
  await prisma.taskComment.update({ where: { id: commentId }, data: { text: commentText(text), editedAt: new Date() } })
  return taskResponse(workspaceId, taskId)
}

export async function deleteComment(workspaceId: string, taskId: string, commentId: string) {
  await ownComment(workspaceId, taskId, commentId)
  await prisma.taskComment.update({ where: { id: commentId }, data: { archivedAt: new Date() } })
  return taskResponse(workspaceId, taskId)
}
