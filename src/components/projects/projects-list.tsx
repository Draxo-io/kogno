"use client"

import { createContext, useContext, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Plus, FolderOpen, FolderPlus, ChevronRight, Star, TrendingUp } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { NewProjectDialog, type CreatedProject } from "./new-project-dialog"
import { Avatars } from "@/components/people/person-avatar"
import { useProjectsList } from "@/hooks/use-projects"
import { cn } from "@/lib/utils"
import type { ProjectWithRelations } from "@/types/project"

type ArchiveFilter = "active" | "all" | "archived"

/** FOC-03: projectId → "own" (its target) or "parent" (its parent's target); absent = out of focus. */
type FocusMarks = Record<string, "own" | "parent"> | null
const FocusMarksContext = createContext<FocusMarks>(null)

export function ProjectsList() {
  const router = useRouter()
  const [filter, setFilter] = useState<ArchiveFilter>("active")
  const { projects: allProjects, loading, unarchiveProject, toggleFavorite, refetch } = useProjectsList(filter)
  const [marks, setMarks] = useState<FocusMarks>(null)
  const [outOnly, setOutOnly] = useState(false)
  useEffect(() => {
    fetch("/api/focus/marks").then((r) => (r.ok ? r.json() : null)).then((d) => setMarks(d && typeof d === "object" ? d : {})).catch(() => setMarks({}))
  }, [])
  // "Out of focus": the projects no focus covers (a group counts when any of its sub-projects is uncovered).
  const projects = outOnly && marks
    ? allProjects.filter((p) => !marks[p.id] || ((p as ProjectWithRelations & { children?: { id: string }[] }).children ?? []).some((c) => !marks[c.id]))
    : allProjects
  // UNI-09: one dialog for projects and groups, with "Where do the files live?".
  const [dialogKind, setDialogKind] = useState<"project" | "group" | null>(null)
  const onCreated = (p: CreatedProject | null) => {
    setDialogKind(null)
    if (!p) return
    refetch()
    router.push(`/projects/${p.id}`)
  }

  if (loading) {
    return <div className="flex items-center justify-center p-12 text-muted-foreground">Loading projects...</div>
  }

  // Build parent name map for breadcrumbs
  const parentNameMap = new Map(projects.filter((p) => !p.parentId).map((p) => [p.id, p.name]))

  // Separate root projects (no parent) from orphaned sub-projects
  const rootProjectsRaw = projects.filter((p) => !p.parentId && !p.archivedAt)
  // Sub-projects whose parent is not in the current list (e.g. parent is archived)
  const orphanSubs = projects.filter((p) => p.parentId && !projects.some((r) => r.id === p.parentId))

  // Prioritized: favorited projects (root + sub-project shortcuts)
  const prioritizedRoots = rootProjectsRaw.filter((p) => p.isFavorite)
  const prioritizedSubs = projects.filter((p) => p.parentId && p.isFavorite && !p.archivedAt)
  const prioritized = [...prioritizedRoots, ...prioritizedSubs]

  // Most Used: top 6 non-prioritized projects by total tasks+notes (excluding already prioritized)
  const prioritizedIds = new Set(prioritized.map((p) => p.id))
  const allActive = [...rootProjectsRaw, ...orphanSubs].filter((p) => !prioritizedIds.has(p.id))
  const mostUsed = [...allActive]
    .map((p) => {
      const children = (p as ProjectWithRelations & { children?: ProjectWithRelations[] }).children ?? []
      const total = (p._count?.tasks ?? 0) + (p._count?.notes ?? 0)
        + children.reduce((sum, c) => sum + (c._count?.tasks ?? 0) + (c._count?.notes ?? 0), 0)
      return { ...p, _usageScore: total }
    })
    .filter((p) => p._usageScore > 0)
    .sort((a, b) => b._usageScore - a._usageScore)
    .slice(0, 6)
  const mostUsedIds = new Set(mostUsed.map((p) => p.id))

  // Other: remaining projects not in prioritized or most used
  const otherProjects = [...rootProjectsRaw, ...orphanSubs]
    .filter((p) => !prioritizedIds.has(p.id) && !mostUsedIds.has(p.id))


  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 md:px-6">
        <h1 className="page-title text-[1.75rem] font-medium tracking-tight leading-none">Projects</h1>
        <div className="flex items-center gap-2">
          <div className="flex rounded-md border overflow-hidden text-xs">
            {(["active", "all", "archived"] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setFilter(opt)}
                className={cn(
                  "px-2.5 py-1 transition-colors capitalize",
                  filter === opt ? "bg-muted text-foreground font-medium" : "text-muted-foreground hover:bg-muted/50"
                )}
              >
                {opt === "active" ? "Active" : opt === "all" ? "All" : "Archived"}
              </button>
            ))}
          </div>
          {filter !== "archived" && marks && (
            <button type="button" data-testid="filter-out-of-focus" aria-pressed={outOnly} onClick={() => setOutOnly((v) => !v)}
              title="Projects that are in no focus: the ones most likely to stall"
              className={cn("inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs", outOnly ? "border-[var(--warning)] bg-[var(--postponed-tint)] font-medium text-[var(--warning)]" : "text-muted-foreground hover:bg-muted/50")}>
              <span className="inline-block h-2 w-2 rounded-full border-[1.5px] border-dashed border-[var(--warning)]" /> Out of focus
            </button>
          )}
          {filter !== "archived" && (
            <>
              <Button size="sm" variant="outline" aria-label="New Group" onClick={() => setDialogKind("group")}>
                <FolderPlus className="h-4 w-4 sm:mr-1" />
                <span className="hidden sm:inline">New Group</span>
              </Button>
              <Button size="sm" aria-label="New Project" onClick={() => setDialogKind("project")} className="shadow-[0_1px_2px_rgba(99,102,241,0.30),_0_4px_12px_rgba(99,102,241,0.20)] hover:shadow-[0_2px_4px_rgba(99,102,241,0.35),_0_6px_16px_rgba(99,102,241,0.25)] hover:-translate-y-px transition-all duration-150">
                <Plus className="h-4 w-4 sm:mr-1" />
                <span className="hidden sm:inline">New Project</span>
              </Button>
            </>
          )}
        </div>
      </div>

      <FocusMarksContext.Provider value={marks}>
      <div className="flex-1 overflow-auto p-4 md:p-6">
        {projects.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-4 py-12 text-muted-foreground">
            <FolderOpen className="h-12 w-12" />
            <p>{filter === "archived" ? "No archived projects." : "No projects yet. Create your first project."}</p>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Prioritized */}
            {prioritized.length > 0 && (
              <section>
                <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-500">
                  <Star className="h-3.5 w-3.5" />
                  Prioritized
                </h2>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {prioritized.map((p) => (
                    <ProjectCard
                      key={`prio-${p.id}`}
                      project={p}
                      filter={filter}
                      onUnarchive={unarchiveProject}
                      onToggleFavorite={toggleFavorite}
                      parentName={p.parentId ? parentNameMap.get(p.parentId) ?? undefined : undefined}
                      isShortcut={!!p.parentId}
                    />
                  ))}
                </div>
              </section>
            )}

            {/* Most Used */}
            {mostUsed.length > 0 && (
              <section>
                <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <TrendingUp className="h-3.5 w-3.5" />
                  Most Used
                </h2>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {mostUsed.map((p) => (
                    <ProjectCard key={`used-${p.id}`} project={p} filter={filter} onUnarchive={unarchiveProject} onToggleFavorite={toggleFavorite} />
                  ))}
                </div>
              </section>
            )}

            {/* Other Projects */}
            {otherProjects.length > 0 && (
              <section>
                <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <FolderOpen className="h-3.5 w-3.5" />
                  Other Projects
                </h2>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {otherProjects.map((p) => (
                    <ProjectCard key={p.id} project={p} filter={filter} onUnarchive={unarchiveProject} onToggleFavorite={toggleFavorite} />
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      </FocusMarksContext.Provider>
      <NewProjectDialog open={dialogKind !== null} kind={dialogKind ?? "project"} onClose={onCreated} />
    </div>
  )
}

function ProjectCard({ project: p, filter, onUnarchive, onToggleFavorite, parentName, isShortcut }: { project: ProjectWithRelations; filter: ArchiveFilter; onUnarchive: (id: string) => void; onToggleFavorite: (id: string, isFavorite: boolean) => void; parentName?: string; isShortcut?: boolean }) {
  const router = useRouter()
  const marks = useContext(FocusMarksContext)
  const mark = marks?.[p.id]
  const children = (p as ProjectWithRelations & { children?: ProjectWithRelations[] }).children ?? []
  const hasChildren = children.length > 0

  // Aggregate counts from children
  const totalTasks = (p._count?.tasks ?? 0) + children.reduce((sum, c) => sum + (c._count?.tasks ?? 0), 0)
  const totalNotes = (p._count?.notes ?? 0) + children.reduce((sum, c) => sum + (c._count?.notes ?? 0), 0)
  // PRJ-04: the members' avatars instead of a "0 people" count (group + sub-projects, once each).
  const memberMap = new Map<string, { id: string; name: string; avatarUrl?: string | null }>()
  for (const m of [...(p.people ?? []), ...children.flatMap((c) => c.people ?? [])]) {
    if (m.person && !memberMap.has(m.personId)) memberMap.set(m.personId, { id: m.personId, name: m.person.name, avatarUrl: m.person.avatarUrl })
  }
  const members = [...memberMap.values()]

  return (
    <div>
      <Card
        className={cn("cursor-pointer transition-colors hover:bg-accent/50", isShortcut && "border-amber-200 dark:border-amber-800")}
        onClick={() => router.push(`/projects/${p.id}`)}
      >
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium flex items-center gap-1.5">
            {isShortcut ? (
              <ChevronRight className="h-3 w-3 text-muted-foreground shrink-0" />
            ) : hasChildren ? (
              <FolderOpen className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            ) : p.parentId ? (
              <ChevronRight className="h-3 w-3 text-muted-foreground shrink-0" />
            ) : null}
            <span className="flex-1 min-w-0">
              {isShortcut && parentName && (
                <span className="block text-[10px] font-normal text-muted-foreground leading-none mb-0.5 truncate">{parentName}</span>
              )}
              <span className="flex items-center gap-1.5">
                {/* FOC-03: filled dot = has a focus target (hollow when through its parent); dashed ring = none */}
                {marks && filter !== "archived" && (mark
                  ? <Link href="/goals" onClick={(e) => e.stopPropagation()} title={mark === "own" ? "Has a goal" : "Goal through its parent"} data-testid="project-focus-mark"
                      className={cn("inline-block h-2 w-2 shrink-0 rounded-full border-[1.5px] border-[var(--brand)]", mark === "own" && "bg-[var(--brand)]")} />
                  : <span title="No goal" data-testid="project-no-focus-mark" className="inline-block h-2 w-2 shrink-0 rounded-full border-[1.5px] border-dashed border-[var(--warning)]" />)}
                <span className="truncate block">{p.name}</span>
              </span>
            </span>
            <button
              type="button"
              title={p.isFavorite ? "Remove from prioritized" : "Prioritize"}
              onClick={(e) => { e.stopPropagation(); onToggleFavorite(p.id, !p.isFavorite) }}
              className="shrink-0 rounded p-0.5 transition-colors hover:bg-accent"
            >
              <Star className={cn(
                "h-3.5 w-3.5 transition-colors",
                p.isFavorite
                  ? "fill-amber-400 text-amber-400"
                  : "text-muted-foreground/30 hover:text-amber-400"
              )} />
            </button>
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="flex items-center justify-between">
            <div className="flex gap-3 text-xs text-muted-foreground">
              <span>{totalTasks} tasks</span>
              <span>{totalNotes} notes</span>
            </div>
            {members.length > 0 && <Avatars people={members} max={4} size={20} />}
            {filter === "archived" && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={(e) => { e.stopPropagation(); onUnarchive(p.id) }}
              >
                Unarchive
              </Button>
            )}
          </div>
          {hasChildren && (
            <div className="mt-2 flex flex-wrap gap-1">
              {children.map((c) => (
                <span
                  key={c.id}
                  className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground bg-muted pl-1.5 pr-0.5 py-0.5 rounded"
                >
                  <span
                    className="cursor-pointer hover:text-foreground transition-colors"
                    onClick={(e) => { e.stopPropagation(); router.push(`/projects/${c.id}`) }}
                  >
                    {c.name}
                  </span>
                  <button
                    type="button"
                    title={c.isFavorite ? "Remove from prioritized" : "Prioritize"}
                    onClick={(e) => { e.stopPropagation(); onToggleFavorite(c.id, !c.isFavorite) }}
                    className="rounded p-0.5 transition-colors hover:bg-accent/80"
                  >
                    <Star className={cn(
                      "h-2.5 w-2.5 transition-colors",
                      c.isFavorite ? "fill-amber-400 text-amber-400 opacity-100" : "text-muted-foreground/50"
                    )} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
