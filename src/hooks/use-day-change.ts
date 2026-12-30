"use client"

import { useEffect, useState } from "react"

function todayKey(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

// Returns the current local date as YYYY-MM-DD, and changes when the day turns
// over — a tab left open overnight would otherwise keep yesterday's columns.
// Checks on a timer and whenever the tab comes back to the foreground, so a
// laptop waking from sleep notices straight away.
export function useDayChange(): string {
  const [day, setDay] = useState(todayKey)

  useEffect(() => {
    const check = () => setDay((prev) => {
      const now = todayKey()
      return now === prev ? prev : now
    })
    const id = setInterval(check, 60_000)
    window.addEventListener("focus", check)
    document.addEventListener("visibilitychange", check)
    return () => {
      clearInterval(id)
      window.removeEventListener("focus", check)
      document.removeEventListener("visibilitychange", check)
    }
  }, [])

  return day
}
