import { describe, expect, test } from "bun:test"
import path from "node:path"
import { NavigationHistory } from "../src/lib/history"

describe("NavigationHistory", () => {
  test("pushes files, goes back and forward, and truncates forward stack on new navigation", () => {
    const history = new NavigationHistory()
    expect(history.current).toBeUndefined()
    expect(history.canGoBack).toBe(false)
    expect(history.canGoForward).toBe(false)

    expect(history.push("/tmp/a.md")).toBe(true)
    expect(history.current?.path).toBe(path.resolve("/tmp/a.md"))
    expect(history.canGoBack).toBe(false)
    expect(history.canGoForward).toBe(false)

    // Consecutive duplicate push is a no-op
    expect(history.push("/tmp/a.md")).toBe(false)
    expect(history.length).toBe(1)

    expect(history.push("/tmp/b.md")).toBe(true)
    expect(history.push("/tmp/c.md")).toBe(true)
    expect(history.canGoBack).toBe(true)
    expect(history.canGoForward).toBe(false)

    // Back: c -> b -> a
    expect(history.back()?.path).toBe(path.resolve("/tmp/b.md"))
    expect(history.canGoBack).toBe(true)
    expect(history.canGoForward).toBe(true)

    expect(history.back()?.path).toBe(path.resolve("/tmp/a.md"))
    expect(history.canGoBack).toBe(false)
    expect(history.canGoForward).toBe(true)
    expect(history.back()).toBeUndefined()

    // Forward: a -> b
    expect(history.forward()?.path).toBe(path.resolve("/tmp/b.md"))
    expect(history.canGoBack).toBe(true)
    expect(history.canGoForward).toBe(true)

    // Navigating to a new file drops forward entry c
    expect(history.push("/tmp/d.md")).toBe(true)
    expect(history.canGoForward).toBe(false)
    expect(history.forward()).toBeUndefined()
    expect(history.length).toBe(3)
    expect(history.back()?.path).toBe(path.resolve("/tmp/b.md"))
  })

  test("preserves scrollTop and page per history entry", () => {
    const history = new NavigationHistory()
    history.push("/tmp/readme.md")
    history.saveState({ scrollTop: 42 })

    history.push("/tmp/report.pdf")
    history.saveState({ page: 5 })

    history.push("/tmp/other.ts")
    history.saveState({ scrollTop: 12 })

    const backPdf = history.back()
    expect(backPdf?.path).toBe(path.resolve("/tmp/report.pdf"))
    expect(backPdf?.page).toBe(5)

    const backMd = history.back()
    expect(backMd?.path).toBe(path.resolve("/tmp/readme.md"))
    expect(backMd?.scrollTop).toBe(42)

    const fwdPdf = history.forward()
    expect(fwdPdf?.path).toBe(path.resolve("/tmp/report.pdf"))
    expect(fwdPdf?.page).toBe(5)
  })

  test("enforces maxEntries limit by dropping oldest entries", () => {
    const history = new NavigationHistory(3)
    history.push("/tmp/1.md")
    history.push("/tmp/2.md")
    history.push("/tmp/3.md")
    history.push("/tmp/4.md")

    expect(history.length).toBe(3)
    expect(history.current?.path).toBe(path.resolve("/tmp/4.md"))
    expect(history.back()?.path).toBe(path.resolve("/tmp/3.md"))
    expect(history.back()?.path).toBe(path.resolve("/tmp/2.md"))
    expect(history.back()).toBeUndefined()
  })
})
