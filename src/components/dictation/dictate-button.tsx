"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Loader2, Mic, Square, X } from "lucide-react"
import { toast } from "@/components/toaster"
import { cn } from "@/lib/utils"
import {
  MAX_AUDIO_BYTES, MAX_DICTATION_MS, audioFileName, insertDictation, pickRecordingMimeType, recordingClock,
} from "@/lib/dictation"

/**
 * VOZ-02 — dictation. A mic button: tap to start, tap again to stop (and on
 * phones, hold to talk: release sends). While recording it shows the time
 * and the input level, and a cancel. The audio goes to POST /api/transcribe
 * (OpenAI gpt-4o-transcribe), is never stored, and the text comes back
 * through `onText` — insert it at the cursor with `useDictationInsert`.
 * Stops by itself after 5 minutes.
 */

type Phase = "idle" | "starting" | "recording" | "transcribing"

/** A press longer than this on a touch screen is hold-to-talk: releasing sends. */
const HOLD_MS = 450

export function DictateButton({ onText, disabled, className, size = "sm", label = "Dictate" }: {
  onText: (text: string) => void
  disabled?: boolean
  className?: string
  size?: "xs" | "sm" | "md"
  label?: string
}) {
  const [phase, setPhase] = useState<Phase>("idle")
  const [elapsed, setElapsed] = useState(0)
  const [level, setLevel] = useState(0)

  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const cancelledRef = useRef(false)
  const startedAtRef = useRef(0)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const rafRef = useRef<number | null>(null)
  const touchRef = useRef(false)
  const phaseRef = useRef<Phase>("idle")
  const onTextRef = useRef(onText)
  useEffect(() => { onTextRef.current = onText }, [onText])

  const setPhaseBoth = (p: Phase) => { phaseRef.current = p; setPhase(p) }

  const cleanup = useCallback(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null }
    if (rafRef.current != null) { cancelAnimationFrame(rafRef.current); rafRef.current = null }
    audioCtxRef.current?.close().catch(() => {})
    audioCtxRef.current = null
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setLevel(0)
  }, [])

  // Leaving the page mid-recording drops the recording.
  useEffect(() => () => {
    cancelledRef.current = true
    try { recorderRef.current?.stop() } catch { /* already stopped */ }
    cleanup()
  }, [cleanup])

  const upload = useCallback(async (blob: Blob, durationMs: number) => {
    if (blob.size === 0) {
      setPhaseBoth("idle")
      return
    }
    if (blob.size > MAX_AUDIO_BYTES) {
      toast({ message: "That recording is too long to transcribe (max 25 MB)." })
      setPhaseBoth("idle")
      return
    }
    setPhaseBoth("transcribing")
    try {
      const form = new FormData()
      form.append("audio", blob, audioFileName(blob.type))
      form.append("durationSec", String(Math.round(durationMs / 1000)))
      const res = await fetch("/api/transcribe", { method: "POST", body: form })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({ message: data.error || "Couldn't transcribe. Try again." })
        return
      }
      const text = typeof data.text === "string" ? data.text.trim() : ""
      if (!text) {
        toast({ message: "Didn't catch anything. Try again, closer to the microphone." })
        return
      }
      onTextRef.current(text)
    } catch {
      toast({ message: "Couldn't transcribe. Check your connection." })
    } finally {
      setPhaseBoth("idle")
    }
  }, [])

  const stop = useCallback((cancel = false) => {
    const rec = recorderRef.current
    if (!rec || phaseRef.current !== "recording") return
    cancelledRef.current = cancel
    try { rec.stop() } catch { cleanup(); setPhaseBoth("idle") }
  }, [cleanup])

  const start = useCallback(async () => {
    if (phaseRef.current !== "idle") return
    if (typeof window === "undefined" || typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      toast({ message: "Dictation isn't supported in this browser." })
      return
    }
    setPhaseBoth("starting")
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (err) {
      setPhaseBoth("idle")
      const name = (err as { name?: string })?.name
      toast({ message: name === "NotAllowedError" || name === "SecurityError" ? "Allow microphone access to dictate." : "Couldn't start the microphone." })
      return
    }
    streamRef.current = stream
    const mimeType = pickRecordingMimeType((t) => MediaRecorder.isTypeSupported(t))
    let rec: MediaRecorder
    try {
      rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
    } catch {
      cleanup()
      setPhaseBoth("idle")
      toast({ message: "Dictation isn't supported in this browser." })
      return
    }
    recorderRef.current = rec
    chunksRef.current = []
    cancelledRef.current = false
    rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunksRef.current.push(e.data) }
    rec.onstop = () => {
      const duration = Date.now() - startedAtRef.current
      cleanup()
      recorderRef.current = null
      if (cancelledRef.current) {
        chunksRef.current = []
        setPhaseBoth("idle")
        return
      }
      const blob = new Blob(chunksRef.current, { type: rec.mimeType || mimeType || "audio/webm" })
      chunksRef.current = []
      void upload(blob, duration)
    }
    startedAtRef.current = Date.now()
    setElapsed(0)
    rec.start(1000)
    setPhaseBoth("recording")

    timerRef.current = setInterval(() => {
      const ms = Date.now() - startedAtRef.current
      setElapsed(ms)
      if (ms >= MAX_DICTATION_MS) {
        stop(false)
        toast({ message: "Dictation stops after 5 minutes. Transcribing what you said." })
      }
    }, 250)

    // Input level: RMS of the waveform, a few times a second.
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (Ctx) {
        const ctx = new Ctx()
        audioCtxRef.current = ctx
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 512
        ctx.createMediaStreamSource(stream).connect(analyser)
        const buf = new Uint8Array(analyser.fftSize)
        let last = 0
        const tick = (t: number) => {
          if (t - last > 90) {
            last = t
            analyser.getByteTimeDomainData(buf)
            let sum = 0
            for (const v of buf) sum += ((v - 128) / 128) ** 2
            setLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4))
          }
          rafRef.current = requestAnimationFrame(tick)
        }
        rafRef.current = requestAnimationFrame(tick)
      }
    } catch {
      // No level meter; recording still works.
    }
  }, [cleanup, stop, upload])

  const toggle = () => {
    if (phaseRef.current === "recording") stop(false)
    else if (phaseRef.current === "idle") void start()
  }

  // Touch: a tap toggles like a click; a long press is hold-to-talk. The
  // release is caught on the window: the button re-renders under the finger.
  const onPointerDown = (e: React.PointerEvent) => {
    // Keep the caret in the field being dictated into.
    e.preventDefault()
    if (e.pointerType !== "touch") { touchRef.current = false; return }
    if (disabled) return
    touchRef.current = true
    const startedHere = phaseRef.current === "idle"
    const at = Date.now()
    const release = () => {
      window.removeEventListener("pointerup", release)
      window.removeEventListener("pointercancel", release)
      if (!startedHere) stop(false) // a tap while recording: stop
      else if (Date.now() - at >= HOLD_MS) stop(false) // released after holding: send
      // A quick tap that started it: keep recording until the next tap.
    }
    window.addEventListener("pointerup", release)
    window.addEventListener("pointercancel", release)
    if (startedHere) void start()
    else if (phaseRef.current !== "recording") release()
  }
  const onClick = () => {
    if (touchRef.current) { touchRef.current = false; return }
    toggle()
  }

  const dim = size === "xs" ? "h-6 w-6" : size === "md" ? "h-9 w-9" : "h-7 w-7"
  const icon = size === "xs" ? "h-3 w-3" : size === "md" ? "h-4.5 w-4.5" : "h-3.5 w-3.5"
  const recording = phase === "recording"
  const busy = phase === "transcribing" || phase === "starting"
  const name = recording ? "Stop and transcribe" : phase === "transcribing" ? "Transcribing…" : label

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1",
        recording && "rounded-full border border-red-200 bg-red-50 py-0.5 pl-0.5 pr-0.5 text-[11.5px] text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200",
        className,
      )}
      data-testid={recording ? "dictation-recording" : undefined}
    >
      <button
        type="button"
        disabled={(disabled && !recording) || busy}
        onPointerDown={onPointerDown}
        onClick={onClick}
        onContextMenu={(e) => e.preventDefault()}
        aria-label={name}
        title={recording ? name : phase === "transcribing" ? name : `${label} (tap to start and stop; hold to talk on a phone)`}
        className={cn(
          "inline-flex shrink-0 select-none items-center justify-center rounded-md transition-colors disabled:opacity-60 [touch-action:manipulation]",
          dim,
          recording ? "rounded-full bg-red-600 text-white hover:bg-red-700" : "text-muted-foreground hover:bg-accent hover:text-foreground",
        )}
        data-testid="dictate-button"
      >
        {busy ? <Loader2 className={cn(icon, "animate-spin")} /> : recording ? <Square className="h-2.5 w-2.5 fill-current" /> : <Mic className={icon} />}
      </button>
      {recording && (
        <>
          <span className="flex h-3 w-5 items-end gap-[2px]" aria-hidden data-testid="dictation-level">
            {[0.6, 1, 0.75].map((k, n) => (
              <span key={n} className="w-[3px] rounded-sm bg-red-500" style={{ height: `${Math.round(25 + 75 * Math.min(1, level * k))}%` }} />
            ))}
          </span>
          <span className="tabular-nums" aria-live="polite">{recordingClock(elapsed)}</span>
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => stop(true)}
            aria-label="Cancel dictation"
            title="Cancel"
            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-red-700 hover:bg-red-100 dark:text-red-300 dark:hover:bg-red-900/40"
          >
            <X className="h-3 w-3" />
          </button>
        </>
      )}
    </span>
  )
}

/**
 * The `onText` of a DictateButton for a text field: inserts at the field's
 * cursor (replacing a selection), spacing it from the words around, and puts
 * the caret after it. A field never focused gets the text at its end.
 */
export function useDictationInsert<T extends HTMLInputElement | HTMLTextAreaElement>(
  ref: React.RefObject<T | null>,
  value: string,
  setValue: (next: string) => void,
) {
  const valueRef = useRef(value)
  useEffect(() => { valueRef.current = value }, [value])
  return useCallback((text: string) => {
    const el = ref.current
    const current = valueRef.current
    const focused = typeof document !== "undefined" && document.activeElement === el
    const hasCaret = !!el && (focused || (el.selectionStart ?? 0) > 0 || (el.selectionEnd ?? 0) > 0)
    const start = hasCaret ? el!.selectionStart ?? current.length : current.length
    const end = hasCaret ? el!.selectionEnd ?? start : current.length
    const next = insertDictation(current, start, end, text)
    valueRef.current = next.value
    setValue(next.value)
    requestAnimationFrame(() => {
      if (!el) return
      el.focus()
      try { el.setSelectionRange(next.caret, next.caret) } catch { /* inputs without selection */ }
    })
  }, [ref, setValue])
}
