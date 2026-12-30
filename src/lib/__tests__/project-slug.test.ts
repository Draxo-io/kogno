import { describe, expect, it } from "vitest"
import { baseSlug, nameKey, normaliseEmailDomain, normaliseSlug, slugPart, uniqueSlug } from "@/lib/project-slug"
import { detectResourceType, driveFolderId } from "@/lib/project-resources"

describe("project slugs (UNI-01)", () => {
  it("strips accents and punctuation, the same for both Unicode forms", () => {
    expect(slugPart("Educação / Marta")).toBe("educacao-marta")
    expect(slugPart("Educação / Marta")).toBe("educacao-marta")
    expect(slugPart("  ***  ")).toBe("project")
    expect(slugPart("x".repeat(80))).toHaveLength(60)
    expect(slugPart("Fabrikam.app")).toBe("fabrikam-app")
  })

  it("prefixes sub-projects with their group", () => {
    expect(baseSlug("Geral", "acme")).toBe("acme/geral")
    expect(baseSlug("Geral", "acme/old")).toBe("acme/geral")
    expect(baseSlug("Acme")).toBe("acme")
  })

  it("picks the first free suffix", () => {
    expect(uniqueSlug("a", new Set())).toBe("a")
    expect(uniqueSlug("a", new Set(["a", "a-2"]))).toBe("a-3")
  })

  it("normalises typed slugs and compares names in NFC", () => {
    expect(normaliseSlug(" Acme / Geral ")).toBe("acme/geral")
    expect(normaliseSlug("a/b/c")).toBeNull()
    expect(nameKey("Educação")).toBe(nameKey("EDUCAÇÃO"))
  })

  it("normalises email domains (UNI-03)", () => {
    expect(normaliseEmailDomain("@Acme.PT")).toBe("acme.pt")
    expect(normaliseEmailDomain("ana@lawfirm.example")).toBe("lawfirm.example")
    expect(normaliseEmailDomain("https://www.acme.pt/contact")).toBe("acme.pt")
    expect(normaliseEmailDomain("not a domain")).toBeNull()
    expect(normaliseEmailDomain("localhost")).toBeNull()
  })
})

describe("project resources (UNI-02)", () => {
  it("detects the type of a link", () => {
    expect(detectResourceType("https://drive.google.com/drive/folders/abcdefghijkl")).toBe("DRIVE_FOLDER")
    expect(detectResourceType("https://1drv.ms/f/s!abc")).toBe("CLOUD_FOLDER")
    expect(detectResourceType("https://gitlab.com/a/b")).toBe("GIT_REPO")
    expect(detectResourceType("https://chat.whatsapp.com/XYZ")).toBe("WHATSAPP_GROUP")
    expect(detectResourceType("https://grist.example.com/doc/1")).toBe("GRIST_DOC")
    expect(detectResourceType("/Users/me/code")).toBe("LOCAL_FOLDER")
    expect(detectResourceType("https://acme.pt")).toBe("URL")
  })

  it("reads the Drive folder id", () => {
    expect(driveFolderId("https://drive.google.com/drive/u/0/folders/1ExampleFolderId?usp=x")).toBe("1ExampleFolderId")
    expect(driveFolderId("https://drive.google.com/open?id=1ExampleFolderId")).toBe("1ExampleFolderId")
    expect(driveFolderId("https://example.com")).toBeNull()
  })
})
