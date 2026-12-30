import { describe, expect, it } from "vitest"
import { countNodes, markdownToTree, treeToMarkdown, type MapNode } from "@/lib/mindmap"

const CANONICAL = `Intro paragraph.

- Loose item

# Sales

Context for sales.

- Growth plan until December
  - 3 new fleets
    more about the fleets
- [ ] Call Ana
- [x] Send deck

## Pipeline

1. Eztec
2. Globex

# Product

- UX review @[Bruno](person:abc)
  - Terms v2`

describe("markdown ↔ mind map (NOT-19)", () => {
  it("headings become branches, list items nest under them", () => {
    const tree = markdownToTree(CANONICAL, "Weekly")
    expect(tree.topic).toBe("Weekly")
    expect(tree.note).toBe("Intro paragraph.")
    const [loose, sales, product] = tree.children!
    expect(loose.topic).toBe("Loose item")
    expect(sales.topic).toBe("Sales")
    expect(sales.note).toBe("Context for sales.")
    expect(sales.children!.map((c) => c.topic)).toEqual(["Growth plan until December", "Call Ana", "Send deck", "Pipeline"])
    expect(sales.children![0].children![0].note).toBe("more about the fleets")
    expect(sales.children![3].children!.map((c) => c.topic)).toEqual(["Eztec", "Globex"])
    expect(product.children![0].children![0].topic).toBe("Terms v2")
  })

  it("round-trips canonical Markdown unchanged", () => {
    expect(treeToMarkdown(markdownToTree(CANONICAL, "Weekly"))).toBe(CANONICAL)
  })

  it("normalises other Markdown once, then is stable", () => {
    const messy = "* a\n    * b\n\n\n#   Title  \ntext\n+ c"
    const once = treeToMarkdown(markdownToTree(messy))
    expect(once).toBe("- a\n  - b\n\n# Title\n\ntext\n\n- c")
    expect(treeToMarkdown(markdownToTree(once))).toBe(once)
  })

  it("writes nodes created in the map as list items", () => {
    const tree = markdownToTree("# Sales\n\n- Plan", "N")
    const sales = tree.children![0]
    sales.children!.push({ id: "x1", topic: "New idea", children: [{ id: "x2", topic: "Detail" }] } as MapNode)
    tree.children!.push({ id: "x3", topic: "Top level" } as MapNode)
    expect(treeToMarkdown(tree)).toBe("- Top level\n\n# Sales\n\n- Plan\n- New idea\n  - Detail")
  })

  it("keeps code blocks as the node's note", () => {
    const md = "# Code\n\n```\nconst a = 1\n\nconst b = 2\n```"
    const tree = markdownToTree(md)
    expect(tree.children![0].note).toContain("const b = 2")
    expect(treeToMarkdown(tree)).toBe(md)
  })

  it("counts nodes and handles an empty note", () => {
    expect(countNodes(markdownToTree(CANONICAL))).toBe(13)
    expect(treeToMarkdown(markdownToTree("", "Empty"))).toBe("")
  })
})
