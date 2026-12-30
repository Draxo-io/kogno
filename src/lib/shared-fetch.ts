"use client"

import { useEffect, useState } from "react"

/**
 * A tiny shared client cache for lists many components need at once (the
 * project and people pickers): one request for every mounted consumer
 * (concurrent calls share the in-flight promise), the last result served
 * instantly on the next mount, refreshed in the background when older than
 * `maxAgeMs`.
 */
export interface SharedResource<T> {
  get(): T | undefined
  load(force?: boolean): Promise<T | undefined>
  subscribe(fn: (value: T) => void): () => void
  /** Drop the cached copy (e.g. after creating a project) and reload for the mounted consumers. */
  invalidate(): void
}

export function createSharedResource<T>(fetcher: () => Promise<T>, maxAgeMs = 30_000): SharedResource<T> {
  let value: T | undefined
  let at = 0
  let inflight: Promise<T | undefined> | null = null
  const listeners = new Set<(value: T) => void>()

  const load = (force = false): Promise<T | undefined> => {
    if (!force && value !== undefined && Date.now() - at < maxAgeMs) return Promise.resolve(value)
    if (inflight) return inflight
    inflight = fetcher()
      .then((v) => {
        value = v
        at = Date.now()
        for (const fn of listeners) fn(v)
        return v
      })
      .catch(() => value)
      .finally(() => { inflight = null })
    return inflight
  }

  return {
    get: () => value,
    load,
    subscribe(fn) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    invalidate() {
      at = 0
      if (listeners.size) void load(true)
    },
  }
}

/** The resource's value for a component: cached copy first, then fresh data. */
export function useSharedResource<T>(resource: SharedResource<T>, initial: T): T {
  const [state, setState] = useState<T>(() => resource.get() ?? initial)
  useEffect(() => {
    const unsubscribe = resource.subscribe(setState)
    resource.load().then((v) => { if (v !== undefined) setState(v) })
    return unsubscribe
  }, [resource])
  return state
}
