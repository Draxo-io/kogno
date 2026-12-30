import type { Prisma } from "@/generated/prisma/client"
import { prisma } from "@/lib/prisma"

/** The Prisma client or an interactive-transaction client: services accept either. */
export type Db = Prisma.TransactionClient

export const defaultDb: Db = prisma
