"use client"

import { useEffect, useState } from "react"
import { TASKS_CHANGED_EVENT } from "@/lib/tasks-changed"
import { FOCUS_CHANGED, loadFocusDay } from "./focus-api"

/** TDY-02, the Tasks page: which tasks today's focus holds ("In Acme focus"), by task id. */
export function useFocusLabels(): Record<string, string> {
  const [labels, setLabels] = useState<Record<string, string>>({})
  useEffect(() => {
    let live = true
    const load = () => void loadFocusDay().then((d) => {
      if (!live) return
      setLabels(Object.fromEntries((d?.blocks ?? []).flatMap((b) => (b.todayTasks ?? []).map((t) => [t.id, `In ${b.project.name} focus`]))))
    })
    load()
    window.addEventListener(FOCUS_CHANGED, load)
    window.addEventListener(TASKS_CHANGED_EVENT, load)
    return () => { live = false; window.removeEventListener(FOCUS_CHANGED, load); window.removeEventListener(TASKS_CHANGED_EVENT, load) }
  }, [])
  return labels
}
