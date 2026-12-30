/**
 * mailer.ts
 * Outgoing email (sign-in links for now), configured from the environment.
 *
 * - SMTP_URL: a nodemailer connection URL, e.g.
 *   smtps://user:pass@smtp.example.com:465 or smtp://localhost:1025.
 *   "console" prints each message to the server log instead of sending it
 *   (local development, or trying a self-hosted install before SMTP is set up).
 *   Unset = no email: the login page hides the email form.
 * - MAIL_FROM: the From header. Default "Kogno <noreply@<APP_URL host>>".
 */

import nodemailer, { type Transporter } from "nodemailer"
import { appUrl } from "./app-url"

export type MailMessage = {
  to: string
  subject: string
  text: string
  html: string
}

export function smtpUrl(): string {
  return (process.env.SMTP_URL ?? "").trim()
}

/** Email can be sent (or logged): the email sign-in is offered. */
export function isEmailEnabled(): boolean {
  return smtpUrl() !== ""
}

export function mailFrom(): string {
  const from = (process.env.MAIL_FROM ?? "").trim()
  if (from) return from
  return `Kogno <noreply@${new URL(appUrl()).hostname}>`
}

let transporter: Transporter | null = null
let transporterUrl = ""

function getTransporter(url: string): Transporter {
  if (!transporter || transporterUrl !== url) {
    transporter = nodemailer.createTransport(url)
    transporterUrl = url
  }
  return transporter
}

export async function sendMail(message: MailMessage): Promise<void> {
  const url = smtpUrl()
  if (!url) throw new Error("Email is not configured: set SMTP_URL.")
  if (url === "console") {
    console.info(`[mail] to ${message.to}: ${message.subject}\n${message.text}`)
    return
  }
  await getTransporter(url).sendMail({ from: mailFrom(), ...message })
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

/** The sign-in email. `minutes` is how long the link stays valid. */
export function magicLinkMessage(to: string, url: string, minutes: number): MailMessage {
  const host = new URL(appUrl()).host
  const subject = `Sign in to Kogno`
  const text = [
    `Use this link to sign in to Kogno (${host}):`,
    "",
    url,
    "",
    `It works once and expires in ${minutes} minutes.`,
    "If you didn't ask for it, you can ignore this email.",
  ].join("\n")
  const href = escapeHtml(url)
  const html = `<!doctype html>
<html><body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#1a1a1a;line-height:1.5">
<p>Use this link to sign in to Kogno (${escapeHtml(host)}):</p>
<p><a href="${href}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#1a1a1a;color:#fff;text-decoration:none">Sign in</a></p>
<p style="font-size:13px;color:#666">It works once and expires in ${minutes} minutes. If you didn't ask for it, you can ignore this email.</p>
<p style="font-size:12px;color:#999;word-break:break-all">${href}</p>
</body></html>`
  return { to, subject, text, html }
}

/** L12: "your place in the beta is ready", sent by prisma/waitlist.ts invite. */
export function betaInviteMessage(to: string): MailMessage {
  const host = new URL(appUrl()).host
  const login = `${appUrl()}/login`
  const subject = "Your Kogno beta invite"
  const text = [
    "Your place in the Kogno beta is ready.",
    "",
    `Sign in with this email address at ${login}`,
    "",
    "Then add Kogno as a connector in Claude: the app shows you how on the first screen.",
    "Reply to this email if anything gets in the way.",
  ].join("\n")
  const href = escapeHtml(login)
  const html = `<!doctype html>
<html><body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#1a1a1a;line-height:1.5">
<p>Your place in the Kogno beta is ready.</p>
<p><a href="${href}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#1a1a1a;color:#fff;text-decoration:none">Sign in to ${escapeHtml(host)}</a></p>
<p>Use this email address. Then add Kogno as a connector in Claude: the app shows you how on the first screen.</p>
<p style="font-size:13px;color:#666">Reply to this email if anything gets in the way.</p>
</body></html>`
  return { to, subject, text, html }
}
