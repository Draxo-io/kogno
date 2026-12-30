import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  workspaceFindUnique: vi.fn(),
  workspaceUpdate: vi.fn(),
  logApiUsage: vi.fn(),
}))
vi.mock("@/lib/prisma", () => ({
  prisma: { workspace: { findUnique: m.workspaceFindUnique, update: m.workspaceUpdate } },
}))
vi.mock("@/lib/api-usage", () => ({ logApiUsage: m.logApiUsage }))
vi.mock("@/lib/session", () => ({ getWorkspaceId: vi.fn(async () => "ws1") }))

import { NextRequest } from "next/server"
import { POST } from "@/app/api/transcribe/route"
import { transcribeAudio, TRANSCRIPTIONS_URL } from "../services/transcribe"
import { resetRateLimits } from "../rate-limit"
import { audioFileName, insertDictation, isAudioMimeType, pickRecordingMimeType, recordingClock } from "@/lib/dictation"

const openai = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
  new Response(JSON.stringify({ text: " Olá, isto é um teste. ", usage: { type: "tokens", input_tokens: 120, output_tokens: 8 } }), { status: 200 }))

const audio = (type = "audio/webm", size = 2048) => new Blob([new Uint8Array(size)], { type })

function request(form?: FormData) {
  return new NextRequest("http://localhost/api/transcribe", { method: "POST", body: form ?? new FormData() })
}

function formWith(blob: Blob | null, name = "dictation.webm") {
  const f = new FormData()
  if (blob) f.append("audio", blob, name)
  f.append("durationSec", "7")
  return f
}

const sentForm = () => openai.mock.calls[0][1]!.body as FormData

beforeEach(() => {
  vi.clearAllMocks()
  resetRateLimits()
  vi.stubGlobal("fetch", openai)
  vi.stubEnv("OPENAI_API_KEY", "sk-test")
  vi.stubEnv("OPENAI_TRANSCRIBE_MODEL", "")
  m.workspaceFindUnique.mockResolvedValue({ dictationLanguage: "pt" })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("POST /api/transcribe (VOZ-02)", () => {
  it("transcribes with gpt-4o-transcribe in Portuguese by default and logs the usage, never the text", async () => {
    const res = await POST(request(formWith(audio())))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ text: "Olá, isto é um teste.", language: "pt" })

    expect(openai.mock.calls[0][0]).toBe(TRANSCRIPTIONS_URL)
    const init = openai.mock.calls[0][1]!
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-test")
    const form = sentForm()
    expect(form.get("model")).toBe("gpt-4o-transcribe")
    expect(form.get("language")).toBe("pt")
    expect((form.get("file") as File).name).toBe("dictation.webm")
    // Only the audio and the language: no prompt / context.
    expect([...form.keys()].sort()).toEqual(["file", "language", "model", "response_format"])

    expect(m.workspaceFindUnique.mock.calls[0][0].where).toEqual({ id: "ws1" })
    const usage = m.logApiUsage.mock.calls[0][0]
    expect(usage).toMatchObject({ workspaceId: "ws1", provider: "openai", model: "gpt-4o-transcribe", feature: "transcribe", inputTokens: 120, outputTokens: 8 })
    expect(usage.metadata).toMatchObject({ bytes: 2048, mimeType: "audio/webm", language: "pt", durationSec: 7 })
    expect(JSON.stringify(usage)).not.toContain("teste")
  })

  it("honours OPENAI_TRANSCRIBE_MODEL, English and auto-detection; iOS recordings go as .mp4", async () => {
    vi.stubEnv("OPENAI_TRANSCRIBE_MODEL", "gpt-4o-mini-transcribe")
    m.workspaceFindUnique.mockResolvedValue({ dictationLanguage: "auto" })
    await POST(request(formWith(audio("audio/mp4"), "dictation.mp4")))
    const form = sentForm()
    expect(form.get("model")).toBe("gpt-4o-mini-transcribe")
    expect(form.get("language")).toBeNull()
    expect((form.get("file") as File).name).toBe("dictation.mp4")

    openai.mockClear()
    m.workspaceFindUnique.mockResolvedValue({ dictationLanguage: "en" })
    await POST(request(formWith(audio())))
    expect(sentForm().get("language")).toBe("en")
  })

  it("503 with a clear message when OPENAI_API_KEY is missing", async () => {
    vi.stubEnv("OPENAI_API_KEY", "")
    const res = await POST(request(formWith(audio())))
    expect(res.status).toBe(503)
    expect((await res.json()).error).toBe("Dictation isn't set up (OPENAI_API_KEY)")
    expect(openai).not.toHaveBeenCalled()
  })

  it("400 without audio or with something that isn't audio", async () => {
    expect((await POST(request(formWith(null)))).status).toBe(400)
    expect((await POST(request(formWith(audio("text/plain"), "x.txt")))).status).toBe(400)
    expect(openai).not.toHaveBeenCalled()
  })

  it("rate-limits per workspace: 20 in a burst", async () => {
    for (let i = 0; i < 20; i++) expect((await POST(request(formWith(audio())))).status).toBe(200)
    const res = await POST(request(formWith(audio())))
    expect(res.status).toBe(429)
    expect(res.headers.get("Retry-After")).toBeTruthy()
  })

  it("maps OpenAI failures to clear errors", async () => {
    openai.mockResolvedValueOnce(new Response("bad key", { status: 401 }))
    let res = await POST(request(formWith(audio())))
    expect(res.status).toBe(503)
    openai.mockResolvedValueOnce(new Response("slow down", { status: 429 }))
    res = await POST(request(formWith(audio())))
    expect(res.status).toBe(429)
    openai.mockResolvedValueOnce(new Response("oops", { status: 500 }))
    res = await POST(request(formWith(audio())))
    expect(res.status).toBe(502)
    expect(m.logApiUsage).not.toHaveBeenCalled()
  })
})

describe("transcribeAudio", () => {
  it("refuses more than 25 MB without calling OpenAI", async () => {
    const big = { size: 26 * 1024 * 1024, type: "audio/webm" } as Blob
    await expect(transcribeAudio("ws1", big)).rejects.toMatchObject({ status: 413 })
    expect(openai).not.toHaveBeenCalled()
  })
})

describe("dictation helpers", () => {
  it("inserts at the cursor, spaced from the words around", () => {
    expect(insertDictation("", 0, 0, " hello ")).toEqual({ value: "hello", caret: 5 })
    expect(insertDictation("Call Ana", 8, 8, "tomorrow")).toEqual({ value: "Call Ana tomorrow", caret: 17 })
    expect(insertDictation("Call tomorrow", 5, 5, "Ana")).toEqual({ value: "Call Ana tomorrow", caret: 8 })
    expect(insertDictation("Call X tomorrow", 5, 6, "Ana")).toEqual({ value: "Call Ana tomorrow", caret: 8 })
    expect(insertDictation("Done", 4, 4, ", really.")).toEqual({ value: "Done, really.", caret: 13 })
  })

  it("picks the recording format and names the file for OpenAI", () => {
    expect(pickRecordingMimeType((t) => t === "audio/mp4")).toBe("audio/mp4") // iOS Safari
    expect(pickRecordingMimeType(() => true)).toBe("audio/webm;codecs=opus")
    expect(pickRecordingMimeType(() => false)).toBeNull()
    expect(audioFileName("audio/webm;codecs=opus")).toBe("dictation.webm")
    expect(audioFileName("audio/mp4")).toBe("dictation.mp4")
    expect(isAudioMimeType("video/webm")).toBe(true)
    expect(isAudioMimeType("image/png")).toBe(false)
    expect(recordingClock(67_000)).toBe("1:07")
  })
})
