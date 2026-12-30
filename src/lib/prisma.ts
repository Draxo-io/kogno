import { PrismaClient } from "@/generated/prisma/client"
import { PrismaPg } from "@prisma/adapter-pg"

// Plain TCP Postgres driver (node-postgres): works against any Postgres —
// production's `db` service on the VPS or a self-hoster's docker-compose.
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

function createPrismaClient() {
  // A small pool: one Postgres serves the app, the MCP and the jobs, and a
  // burst (many parallel requests) should queue briefly, not exhaust it.
  const adapter = new PrismaPg({
    connectionString: process.env.DATABASE_URL!,
    max: 8,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  })
  return new PrismaClient({ adapter })
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient()

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma
