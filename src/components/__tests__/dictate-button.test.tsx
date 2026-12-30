// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useRef, useState } from "react"

const toastMock = vi.fn()
vi.mock("@/components/toaster", () => ({ toast: (t: unknown) => toastMock(t) }))

import { DictateButton, useDictationInsert } from "../dictation/dictate-button"

// A fake MediaRecorder: start() records, stop() hands one chunk and fires onstop.
class FakeRecorder {
  static isTypeSupported = vi.fn((t: string) => t === "audio/mp4")
  static last: FakeRecorder | null = null
  mimeType: string
  state = "inactive"
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  constructor(_stream: unknown, opts?: { mimeType?: string }) {
    this.mimeType = opts?.mimeType ?? "audio/webm"
    FakeRecorder.last = this
  }
  start() { this.state = "recording" }
  stop() {
    this.state = "inactive"
    this.ondataavailable?.({ data: new Blob([new Uint8Array(1000)], { type: this.mimeType }) })
    this.onstop?.()
  }
}

const track = { stop: vi.fn() }
const getUserMedia = vi.fn(async () => ({ getTracks: () => [track] }))
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ text: "dictated words" })))

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal("MediaRecorder", FakeRecorder)
  vi.stubGlobal("fetch", fetchMock)
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function Field({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial)
  const ref = useRef<HTMLTextAreaElement>(null)
  const onText = useDictationInsert(ref, value, setValue)
  return (
    <>
      <textarea aria-label="field" ref={ref} value={value} onChange={(e) => setValue(e.target.value)} />
      <DictateButton onText={onText} />
    </>
  )
}

describe("DictateButton (VOZ-02)", () => {
  it("tap to start, tap to stop: records MP4 on iOS, sends it and inserts the text at the cursor", async () => {
    render(<Field initial="Call  tomorrow" />)
    const field = screen.getByLabelText("field") as HTMLTextAreaElement
    field.focus()
    field.setSelectionRange(5, 5)

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Dictate" })) })
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true })
    expect(await screen.findByTestId("dictation-recording")).toBeTruthy()
    expect(FakeRecorder.last!.mimeType).toBe("audio/mp4")

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Stop and transcribe" })) })
    await waitFor(() => expect(field.value).toBe("Call dictated words tomorrow"))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("/api/transcribe")
    const form = init!.body as FormData
    expect((form.get("audio") as Blob).type).toBe("audio/mp4")
    expect(track.stop).toHaveBeenCalled() // the microphone is released
  })

  it("cancel throws the recording away", async () => {
    render(<Field />)
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Dictate" })) })
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Cancel dictation" })) })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Dictate" })).toBeTruthy()
  })

  it("shows the server's error", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "Dictation isn't set up (OPENAI_API_KEY)" }), { status: 503 }))
    const onText = vi.fn()
    render(<DictateButton onText={onText} />)
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Dictate" })) })
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Stop and transcribe" })) })
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith({ message: "Dictation isn't set up (OPENAI_API_KEY)" }))
    expect(onText).not.toHaveBeenCalled()
  })

  it("asks for the microphone when it's refused", async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error("no"), { name: "NotAllowedError" }))
    render(<DictateButton onText={vi.fn()} />)
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Dictate" })) })
    expect(toastMock).toHaveBeenCalledWith({ message: "Allow microphone access to dictate." })
  })

  it("hold to talk on a touch screen: releasing sends", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const onText = vi.fn()
    render(<DictateButton onText={onText} />)
    const button = screen.getByRole("button", { name: "Dictate" })
    await act(async () => { fireEvent.pointerDown(button, { pointerType: "touch" }) })
    expect(await screen.findByTestId("dictation-recording")).toBeTruthy()
    vi.setSystemTime(Date.now() + 1500)
    await act(async () => { window.dispatchEvent(new PointerEvent("pointerup", { pointerType: "touch" })) })
    vi.useRealTimers()
    await waitFor(() => expect(onText).toHaveBeenCalledWith("dictated words"))
  })
})
