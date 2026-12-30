/**
 * Note body autosave rule (note-detail): a body snapshot is written, and the
 * pending body (plus its local-draft copy) is only forgotten when the server
 * confirmed the snapshot that is *still* the latest. A keystroke that arrived
 * while the request was in flight stays pending and is saved next.
 */
export async function persistSnapshot(
  pending: { current: string | null },
  bodyMd: string,
  save: (bodyMd: string) => Promise<boolean>,
  onConfirmed: () => void,
): Promise<boolean> {
  const ok = await save(bodyMd)
  if (ok && pending.current === bodyMd) {
    pending.current = null
    onConfirmed()
  }
  return ok
}
