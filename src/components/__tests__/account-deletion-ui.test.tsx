// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { DeleteAccount } from "../account/delete-account"
import { DeletionPending } from "../account/deletion-pending"

const fetchMock = vi.fn(async () => new Response("{}"))
const assign = vi.fn()

beforeEach(() => {
  fetchMock.mockClear(); assign.mockClear()
  vi.stubGlobal("fetch", fetchMock)
  Object.defineProperty(window, "location", { value: { ...window.location, assign }, writable: true })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("Delete account (L13)", () => {
  it("only deletes once the email is typed, then leaves for the pending screen", async () => {
    render(<DeleteAccount email="ana@example.com" graceDays={30} />)
    fireEvent.click(screen.getByRole("button", { name: "Delete account…" }))
    expect(screen.getByText(/deleted for good in 30 days/)).toBeTruthy()
    const go = screen.getByRole("button", { name: "Delete my account" }) as HTMLButtonElement
    expect(go.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText("Type your email to confirm"), { target: { value: "ANA@example.com" } })
    expect(go.disabled).toBe(false)
    fireEvent.click(go)
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/today"))
    expect(fetchMock).toHaveBeenCalledWith("/api/account/deletion", expect.objectContaining({ method: "POST", body: JSON.stringify({ confirmEmail: "ANA@example.com" }) }))
  })

  it("the pending screen offers the export and cancels the deletion", async () => {
    render(<DeletionPending purgeAt="2026-11-18T10:00:00.000Z" onSignOut={vi.fn(async () => {})} />)
    expect(screen.getByText("18 November 2026")).toBeTruthy()
    expect(screen.getByRole("link", { name: "Download my data" }).getAttribute("href")).toBe("/api/export")
    fireEvent.click(screen.getByRole("button", { name: "Cancel deletion" }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/settings#account"))
    expect(fetchMock).toHaveBeenCalledWith("/api/account/deletion", { method: "DELETE" })
  })
})
