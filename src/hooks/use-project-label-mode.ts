"use client"

import { useSyncExternalStore } from "react"

// How task cards label their projects:
//   "grouped" — parent shown once, sub-projects beside it (default)
//   "path"    — every project as "Parent › Child"
export type ProjectLabelMode = "grouped" | "path"

const KEY = "kogno.projectLabelMode"
const EVENT = "kogno:project-label-mode"

function read(): ProjectLabelMode {
  try {
    return localStorage.getItem(KEY) === "path" ? "path" : "grouped"
  } catch {
    return "grouped"
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange)
  window.addEventListener("storage", onChange)
  return () => {
    window.removeEventListener(EVENT, onChange)
    window.removeEventListener("storage", onChange)
  }
}

export function setProjectLabelMode(mode: ProjectLabelMode) {
  try { localStorage.setItem(KEY, mode) } catch {}
  window.dispatchEvent(new Event(EVENT))
}

export function useProjectLabelMode(): ProjectLabelMode {
  return useSyncExternalStore(subscribe, read, () => "grouped")
}
