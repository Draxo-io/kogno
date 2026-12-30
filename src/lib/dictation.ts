/**
 * dictation.ts (VOZ-02) — pure helpers shared by the dictate button (client)
 * and POST /api/transcribe (server). No database, no DOM.
 */

/** OpenAI's upload limit for audio transcriptions. */
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024
/** A dictation stops by itself after this long. */
export const MAX_DICTATION_MS = 5 * 60_000

export type DictationLanguage = "pt" | "en" | "auto"
export const DICTATION_LANGUAGES: { value: DictationLanguage; label: string }[] = [
  { value: "pt", label: "Portuguese" },
  { value: "en", label: "English" },
  { value: "auto", label: "Detect automatically" },
]

export function isDictationLanguage(v: unknown): v is DictationLanguage {
  return v === "pt" || v === "en" || v === "auto"
}

/**
 * The recording formats to try, best first: WebM/Opus (Chrome, Firefox,
 * Android), then MP4/AAC (iOS Safari, which records nothing else).
 */
export const RECORDING_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/aac",
  "audio/ogg;codecs=opus",
]

export function pickRecordingMimeType(isSupported: (type: string) => boolean): string | null {
  for (const t of RECORDING_MIME_TYPES) {
    try {
      if (isSupported(t)) return t
    } catch {
      // A browser that throws on a type simply doesn't support it.
    }
  }
  return null
}

/** The file name OpenAI needs: it reads the format from the extension. */
export function audioFileName(mimeType: string | null | undefined): string {
  const t = (mimeType ?? "").toLowerCase()
  if (t.includes("webm")) return "dictation.webm"
  if (t.includes("mp4") || t.includes("m4a") || t.includes("aac")) return "dictation.mp4"
  if (t.includes("ogg")) return "dictation.ogg"
  if (t.includes("wav")) return "dictation.wav"
  if (t.includes("mpeg") || t.includes("mp3")) return "dictation.mp3"
  return "dictation.webm"
}

/** Audio (or the WebM / MP4 containers browsers record into). */
export function isAudioMimeType(mimeType: string | null | undefined): boolean {
  const t = (mimeType ?? "").toLowerCase().split(";")[0].trim()
  return t === "" || t.startsWith("audio/") || t === "video/webm" || t === "video/mp4" || t === "application/octet-stream"
}

/** "0:07" · "4:59". */
export function recordingClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

/**
 * Inserts dictated text into a field's value at the selection, with a space
 * on each side when the neighbouring text needs one. Returns the new value
 * and where the caret goes (right after the inserted text).
 */
export function insertDictation(value: string, start: number, end: number, text: string): { value: string; caret: number } {
  const clean = text.trim()
  const s = Math.max(0, Math.min(start, value.length))
  const e = Math.max(s, Math.min(end, value.length))
  if (!clean) return { value, caret: e }
  const before = value.slice(0, s)
  const after = value.slice(e)
  const lead = before && !/\s$/.test(before) && !/^[,.;:!?)]/.test(clean) ? " " : ""
  const trail = after && !/^\s/.test(after) && !/^[,.;:!?)]/.test(after) ? " " : ""
  const inserted = `${lead}${clean}${trail}`
  return { value: `${before}${inserted}${after}`, caret: before.length + lead.length + clean.length }
}

/** The three views of a note (NOT-19/20), kept local to avoid a client import. */
export type DictationNoteView = "text" | "markdown" | "map"

/** Where a note's header mic sends its text. */
export type DictationTarget = "body" | "comment" | null

/**
 * VOZ-03 — a note always offers dictation, but a protected note (a past date)
 * must not have its body rewritten: the text goes to a new comment instead,
 * which is what the protection notice tells the user to use. The Map view has
 * no text cursor, so it offers no mic.
 */
export function noteDictationTarget({ view, editable }: { view: DictationNoteView; editable: boolean }): DictationTarget {
  if (view === "map") return null
  return editable ? "body" : "comment"
}

/**
 * Sends dictated text to the right place. A protected note focuses its
 * comment box and fills it — it never submits the comment, the user does.
 */
export function routeDictation(
  text: string,
  target: DictationTarget,
  handlers: { body: (text: string) => void; comment: (text: string) => void; focusComment?: () => void },
): DictationTarget {
  if (!text.trim() || !target) return null
  if (target === "comment") {
    handlers.focusComment?.()
    handlers.comment(text)
    return "comment"
  }
  handlers.body(text)
  return "body"
}
