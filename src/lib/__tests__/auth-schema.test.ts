import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { diffSchema, getExpectedSchema, type IntrospectedTable } from "@better-auth/core/db/internal"
import { authSchema } from "../auth-schema"

/**
 * Better Auth's own schema diff, run against prisma/schema.prisma: every
 * column Better Auth writes must exist under the mapped name, and every
 * column it doesn't write must be nullable or have a default (otherwise its
 * inserts fail). This is the check Better Auth runs at startup, done here
 * without a database.
 */

function introspectSchema(): IntrospectedTable[] {
  const src = readFileSync(path.resolve(__dirname, "../../../prisma/schema.prisma"), "utf8")
  const blocks = [...src.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)]
  const models = new Set(blocks.map((b) => b[1]))
  return blocks.map(([, name, body]) => ({
    name: name.charAt(0).toLowerCase() + name.slice(1),
    columns: body
      .split("\n")
      .map((line) => line.replace(/\/\/.*$/, "").trim())
      .filter((line) => line && !line.startsWith("@@"))
      .map((line) => {
        const [field, type, ...attrs] = line.split(/\s+/)
        return { field, type, attrs: attrs.join(" ") }
      })
      .filter(({ type }) => !models.has(type.replace(/[?[\]]/g, "")))
      .map(({ field, type, attrs }) => ({
        name: field,
        nullable: type.endsWith("?"),
        hasDefault: /@default\(|@updatedAt/.test(attrs),
      })),
  }))
}

describe("Better Auth on the Auth.js tables", () => {
  it("maps every Better Auth table and column onto prisma/schema.prisma", () => {
    const expected = getExpectedSchema({
      user: authSchema.user,
      session: authSchema.session,
      account: authSchema.account,
      verification: authSchema.verification,
    })
    expect(Object.keys(expected).sort()).toEqual(["account", "session", "user", "verificationToken"])
    expect(diffSchema(expected, introspectSchema())).toEqual([])
  })

  it("would catch an unmapped column (the check is not vacuous)", () => {
    const withoutAccountMap = diffSchema(
      getExpectedSchema({ ...authSchema, account: { modelName: "account" } }),
      introspectSchema(),
    )
    expect(withoutAccountMap).toEqual(
      expect.arrayContaining([
        { kind: "missing-column", table: "account", column: "accountId" },
        { kind: "unexpected-required-column", table: "account", column: "providerAccountId" },
      ]),
    )
  })

  it("keeps the Auth.js columns that hold existing Google grants", () => {
    expect(authSchema.account.fields).toMatchObject({
      accountId: "providerAccountId",
      providerId: "provider",
      refreshToken: "refresh_token",
      accessToken: "access_token",
    })
    expect(authSchema.session.fields.token).toBe("sessionToken")
    // The diff compares names, not types: Better Auth's boolean must not land
    // in the Auth.js "emailVerified" timestamp column.
    expect(authSchema.user.fields.emailVerified).toBe("isEmailVerified")
  })
})
