/**
 * L12: manage the cloud beta waitlist (FEATURE_WAITLIST_ACCESS).
 *
 *   npx tsx prisma/waitlist.ts list [pending|invited]
 *   npx tsx prisma/waitlist.ts invite <email> [<email>...]
 *   npx tsx prisma/waitlist.ts revoke <email>
 *
 * invite lets the address sign up (adding it to the list if it wasn't there)
 * and, with SMTP_URL set, emails the invitation. revoke puts it back to
 * pending: that account loses access on its next request.
 * In a deployment, run it in the migrator image (it has prisma/ and the env).
 */
import "dotenv/config"
import { PrismaClient } from "../src/generated/prisma/client"
import { PrismaPg } from "@prisma/adapter-pg"
import { betaInviteMessage, isEmailEnabled, sendMail, type MailMessage } from "../src/lib/mailer"

type Entry = { email: string; status: string; useCase: string | null; source: string | null; createdAt: Date; invitedAt: Date | null }

export type WaitlistDb = {
  waitlistEntry: {
    findMany(args: { where?: { status?: string }; orderBy: { createdAt: "asc" } }): Promise<Entry[]>
    upsert(args: {
      where: { email: string }
      create: { email: string; status: string; source: string; invitedAt: Date }
      update: { status: string; invitedAt: Date }
    }): Promise<Entry>
    updateMany(args: { where: { email: string }; data: { status: string; invitedAt: null } }): Promise<{ count: number }>
  }
}

export type Deps = { db: WaitlistDb; log: (line: string) => void; mail?: (m: MailMessage) => Promise<void>; now?: () => Date }

const USAGE = "usage: waitlist.ts list [pending|invited] | invite <email>... | revoke <email>"

export async function runWaitlist(argv: string[], { db, log, mail, now = () => new Date() }: Deps): Promise<number> {
  const [command, ...args] = argv
  const emails = args.map((a) => a.trim().toLowerCase()).filter(Boolean)
  if (command === "list") {
    const status = args[0]
    const rows = await db.waitlistEntry.findMany({ where: status ? { status } : {}, orderBy: { createdAt: "asc" } })
    for (const r of rows) {
      log([r.createdAt.toISOString().slice(0, 10), r.status.padEnd(8), r.email, r.useCase ? `· ${r.useCase.replace(/\s+/g, " ")}` : ""].join("  ").trimEnd())
    }
    log(`${rows.length} entr${rows.length === 1 ? "y" : "ies"}`)
    return 0
  }
  if (command === "invite" && emails.length) {
    for (const email of emails) {
      const at = now()
      await db.waitlistEntry.upsert({
        where: { email },
        create: { email, status: "invited", source: "manual", invitedAt: at },
        update: { status: "invited", invitedAt: at },
      })
      if (mail) {
        await mail(betaInviteMessage(email))
        log(`invited ${email} (email sent)`)
      } else {
        log(`invited ${email} (no SMTP_URL: tell them yourself)`)
      }
    }
    return 0
  }
  if (command === "revoke" && emails.length === 1) {
    const { count } = await db.waitlistEntry.updateMany({ where: { email: emails[0] }, data: { status: "pending", invitedAt: null } })
    log(count ? `revoked ${emails[0]}` : `${emails[0]} is not on the waitlist`)
    return count ? 0 : 1
  }
  log(USAGE)
  return 2
}

// Run only as a script, so tests can import runWaitlist.
if (process.argv[1] && /waitlist\.ts$/.test(process.argv[1])) {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) })
  runWaitlist(process.argv.slice(2), {
    db: prisma as unknown as WaitlistDb,
    log: (l) => console.log(l),
    mail: isEmailEnabled() ? sendMail : undefined,
  })
    .then((code) => prisma.$disconnect().then(() => process.exit(code)))
    .catch(async (e) => {
      console.error(e)
      await prisma.$disconnect()
      process.exit(1)
    })
}
