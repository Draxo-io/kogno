/**
 * contact-input.ts
 * Works out what a single typed string actually is, so a phone number or an
 * email lands in its own field instead of becoming the contact's name.
 * Getting this right also feeds the duplicate check, which keys off email and
 * phone — a number stored as a name silently defeats it.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// Digits, spaces and the usual separators, optional leading + or area-code
// parenthesis — "(11) 98765-4321" is how a Brazilian number is normally typed.
const PHONE_RE = /^\+?[\d(][\d\s().-]{5,}$/

export interface ContactInput {
  name?: string
  email?: string
  phone?: string
}

export function classifyContactInput(raw: string): ContactInput {
  const value = raw.trim()
  if (!value) return {}

  if (EMAIL_RE.test(value)) return { email: value }

  if (PHONE_RE.test(value)) {
    const digits = value.replace(/\D/g, "")
    // Below 7 digits it's more likely a code or a house number than a phone.
    if (digits.length >= 7 && digits.length <= 15) {
      return { phone: value.replace(/[().\s-]/g, "") }
    }
  }

  return { name: value }
}
