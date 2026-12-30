"use client"

/**
 * The Google Picker for Drive folders (PRJ-02), shared by the project page
 * and the new-project dialog (UNI-09). Resolves with the picked folders, or
 * [] when the picker is closed. A folder picked here is one Kogno may write
 * in afterwards (drive.file). Throws "no_token" when Google is not connected.
 */
export async function pickDriveFolders(opts: { multiple?: boolean; title?: string } = {}): Promise<{ id: string; name: string; url: string }[]> {
  // 404: Google not linked; 403: linked, but without Drive access.
  const tokenRes = await fetch("/api/auth/google-token?need=drive")
  if (!tokenRes.ok) throw new Error("no_token")
  const { accessToken } = await tokenRes.json()

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const w = window as any
  if (!w.gapi) {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script")
      script.src = "https://apis.google.com/js/api.js"
      script.onload = () => resolve()
      script.onerror = reject
      document.head.appendChild(script)
    })
  }
  await new Promise<void>((resolve) => w.gapi.load("picker", { callback: resolve }))

  const { picker } = w.google
  const view = new picker.DocsView(picker.ViewId.FOLDERS)
    .setMimeTypes("application/vnd.google-apps.folder")
    .setSelectFolderEnabled(true)

  return new Promise((resolve) => {
    const builder = new picker.PickerBuilder().addView(view)
    if (opts.multiple !== false) builder.enableFeature(picker.Feature.MULTISELECT_ENABLED)
    if (opts.title) builder.setTitle(opts.title)
    // UNI-09: with the Cloud project number set, a folder picked here is
    // granted to the app's drive.file scope (Kogno may then write in it).
    if (process.env.NEXT_PUBLIC_GOOGLE_APP_ID) builder.setAppId(process.env.NEXT_PUBLIC_GOOGLE_APP_ID)
    builder
      .setOAuthToken(accessToken)
      .setDeveloperKey(process.env.NEXT_PUBLIC_GOOGLE_API_KEY!)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .setCallback((data: any) => {
        if (data.action === picker.Action.PICKED) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          resolve((data.docs ?? []).map((d: any) => ({ id: d.id, name: d.name, url: `https://drive.google.com/drive/folders/${d.id}` })))
        } else if (data.action === picker.Action.CANCEL) {
          resolve([])
        }
      })
      .build()
      .setVisible(true)
  })
}
