import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import {
  installLocalLinkClickInterceptor,
  resolveLocalLinkPath,
  type LinkCapableRenderer,
  type MouseEventLike,
  type ResolvedLocalLink,
  type SelectionLike,
} from "../src/lib/local-link"

let tmpRoot: string
let docsDir: string
let fooMd: string
let spacedFile: string
let makefile: string
let homeFile: string

beforeAll(() => {
  tmpRoot = mkdtempSync(path.join(os.tmpdir(), "opencode-fv-local-link-"))
  docsDir = path.join(tmpRoot, "docs")
  mkdirSync(docsDir, { recursive: true })
  fooMd = path.join(docsDir, "foo.md")
  spacedFile = path.join(docsDir, "my notes file.md")
  makefile = path.join(tmpRoot, "Makefile")
  homeFile = path.join(tmpRoot, "home-note.md")
  writeFileSync(fooMd, "# Foo\nline 2\n")
  writeFileSync(spacedFile, "# Spaced\n")
  writeFileSync(makefile, "all:\n\techo hi\n")
  writeFileSync(homeFile, "# Home\n")
})

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true })
})

describe("resolveLocalLinkPath", () => {
  afterEach(() => {
    // ensure any spies are restored
  })

  test("resolves file:// URIs with and without line fragments", () => {
    const baseUrl = pathToFileURL(fooMd).href
    expect(resolveLocalLinkPath(baseUrl)).toEqual({ path: fooMd })
    expect(resolveLocalLinkPath(`${baseUrl}#L10`)).toEqual({ path: fooMd, line: 10 })
    expect(resolveLocalLinkPath(`${baseUrl}#L10-L20`)).toEqual({ path: fooMd, line: 10 })
    expect(resolveLocalLinkPath(`${baseUrl}#l12-24`)).toEqual({ path: fooMd, line: 12 })
    expect(resolveLocalLinkPath(`${baseUrl}#L15C3`)).toEqual({ path: fooMd, line: 15 })
    expect(resolveLocalLinkPath(`${baseUrl}#installation`)).toEqual({ path: fooMd })
    expect(resolveLocalLinkPath(`${baseUrl}:42`)).toEqual({ path: fooMd, line: 42 })
  })

  test("decodes percent-encoded file:// URIs", () => {
    const encodedUrl = pathToFileURL(spacedFile).href
    expect(encodedUrl).toContain("%20")
    expect(resolveLocalLinkPath(`${encodedUrl}#L5-L8`)).toEqual({
      path: spacedFile,
      line: 5,
    })
  })

  test("resolves relative, dot-relative, and percent-encoded local paths", () => {
    expect(resolveLocalLinkPath("docs/foo.md", tmpRoot)).toEqual({ path: fooMd })
    expect(resolveLocalLinkPath("./docs/foo.md", tmpRoot)).toEqual({ path: fooMd })
    expect(resolveLocalLinkPath("../docs/foo.md", docsDir)).toEqual({ path: fooMd })
    expect(resolveLocalLinkPath("docs/foo.md#L10-L20", tmpRoot)).toEqual({
      path: fooMd,
      line: 10,
    })
    expect(resolveLocalLinkPath("docs/foo.md#overview", tmpRoot)).toEqual({ path: fooMd })
    expect(resolveLocalLinkPath("docs/foo.md:25", tmpRoot)).toEqual({ path: fooMd, line: 25 })
    expect(resolveLocalLinkPath("docs/foo.md:25:4", tmpRoot)).toEqual({ path: fooMd, line: 25 })
    expect(resolveLocalLinkPath("docs/foo.md:25-30", tmpRoot)).toEqual({ path: fooMd, line: 25 })
    expect(resolveLocalLinkPath("docs/my%20notes%20file.md#L3", tmpRoot)).toEqual({
      path: spacedFile,
      line: 3,
    })
    expect(resolveLocalLinkPath("Makefile:2", tmpRoot)).toEqual({ path: makefile, line: 2 })
  })

  test("resolves home (~/) paths", () => {
    const spy = spyOn(os, "homedir").mockReturnValue(tmpRoot)
    try {
      expect(resolveLocalLinkPath("~/home-note.md")).toEqual({ path: homeFile })
      expect(resolveLocalLinkPath("~/home-note.md#L7")).toEqual({ path: homeFile, line: 7 })
      expect(resolveLocalLinkPath("~/docs/foo.md:3")).toEqual({ path: fooMd, line: 3 })
      expect(resolveLocalLinkPath("~")).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  test("resolves absolute paths", () => {
    expect(resolveLocalLinkPath(fooMd)).toEqual({ path: fooMd })
    expect(resolveLocalLinkPath(`${fooMd}#L10-L20`)).toEqual({ path: fooMd, line: 10 })
    expect(resolveLocalLinkPath(`${fooMd}:18`)).toEqual({ path: fooMd, line: 18 })
  })

  test("ignores non-file URL schemes", () => {
    expect(resolveLocalLinkPath("http://example.com/docs/foo.md", tmpRoot)).toBeNull()
    expect(resolveLocalLinkPath("https://example.com/docs/foo.md#L10", tmpRoot)).toBeNull()
    expect(resolveLocalLinkPath("mailto:user@example.com", tmpRoot)).toBeNull()
    expect(resolveLocalLinkPath("tel:+15551234567", tmpRoot)).toBeNull()
    expect(resolveLocalLinkPath("data:text/plain;base64,SGVsbG8=", tmpRoot)).toBeNull()
    expect(resolveLocalLinkPath("javascript:alert(1)", tmpRoot)).toBeNull()
    expect(resolveLocalLinkPath("ftp://files.example.com/foo.md", tmpRoot)).toBeNull()
    expect(resolveLocalLinkPath("vscode://file/tmp/foo.md", tmpRoot)).toBeNull()
    expect(resolveLocalLinkPath("custom:docs/foo.md", tmpRoot)).toBeNull()
  })

  test("returns null for non-existent paths, directories, empty input, and bare fragments", () => {
    expect(resolveLocalLinkPath("", tmpRoot)).toBeNull()
    expect(resolveLocalLinkPath("   ", tmpRoot)).toBeNull()
    expect(resolveLocalLinkPath("#L10", tmpRoot)).toBeNull()
    expect(resolveLocalLinkPath("#heading", tmpRoot)).toBeNull()
    expect(resolveLocalLinkPath("docs/missing.md", tmpRoot)).toBeNull()
    expect(resolveLocalLinkPath(path.join(tmpRoot, "does-not-exist.md"))).toBeNull()
    expect(resolveLocalLinkPath(pathToFileURL(path.join(tmpRoot, "missing.md")).href)).toBeNull()
    expect(resolveLocalLinkPath(docsDir)).toBeNull()
    expect(resolveLocalLinkPath("docs", tmpRoot)).toBeNull()
    expect(resolveLocalLinkPath(pathToFileURL(docsDir).href)).toBeNull()
  })
})

describe("installLocalLinkClickInterceptor", () => {
  function createMockRenderer(opts: {
    linkUrl?: string | null
    hasSelection?: boolean
    selection?: SelectionLike | null
  }) {
    const forwarded: MouseEventLike[] = []
    let selectionCleared = false

    class FakeRenderer implements LinkCapableRenderer {
      hasSelection = opts.hasSelection ?? false
      getSelection(): SelectionLike | null {
        return opts.selection ?? null
      }
      clearSelection(): void {
        selectionCleared = true
        this.hasSelection = false
      }
      getLinkAt(_x: number, _y: number): string | null {
        return opts.linkUrl ?? null
      }
      sendMouseEvent(_target: unknown, event: MouseEventLike): void {
        forwarded.push(event)
      }
    }

    const renderer = new FakeRenderer()
    const protoSend = FakeRenderer.prototype.sendMouseEvent
    return {
      renderer,
      forwarded,
      protoSend,
      wasSelectionCleared: () => selectionCleared,
    }
  }

  test("opens local file:// and relative links on plain left click and suppresses original mouse-up", () => {
    const opened: ResolvedLocalLink[] = []
    const { renderer, forwarded, protoSend } = createMockRenderer({
      linkUrl: `${pathToFileURL(fooMd).href}#L10-L20`,
    })

    const uninstall = installLocalLinkClickInterceptor(renderer, {
      getBaseDir: () => tmpRoot,
      onOpen: (resolved) => opened.push(resolved),
    })

    renderer.sendMouseEvent({}, { type: "down", button: 0, x: 10, y: 5 })
    renderer.sendMouseEvent({}, { type: "up", button: 0, x: 10, y: 5 })

    expect(opened).toEqual([{ path: fooMd, line: 10 }])
    expect(forwarded.map((e) => e.type)).toEqual(["down"])

    uninstall()
    expect(renderer.sendMouseEvent).toBe(protoSend)
  })

  test("handles plain click on OpenTUI selectable text where up has isDragging=true and click-start selection", () => {
    const opened: ResolvedLocalLink[] = []
    const { renderer, forwarded, wasSelectionCleared } = createMockRenderer({
      linkUrl: "docs/foo.md",
      hasSelection: true,
      selection: {
        isStart: true,
        behavior: "cell",
        anchor: { x: 10, y: 5 },
        focus: { x: 10, y: 5 },
        getSelectedText: () => "",
      },
    })

    const uninstall = installLocalLinkClickInterceptor(renderer, {
      getBaseDir: () => tmpRoot,
      onOpen: (resolved) => opened.push(resolved),
    })

    renderer.sendMouseEvent({}, { type: "down", button: 0, x: 10, y: 5 })
    renderer.sendMouseEvent({}, { type: "up", button: 0, x: 10, y: 5, isDragging: true })

    expect(opened).toEqual([{ path: fooMd }])
    expect(wasSelectionCleared()).toBe(true)
    expect(forwarded.map((e) => e.type)).toEqual(["down"])

    uninstall()
  })

  test("does NOT intercept drag selection or pointer movement > 1 cell", () => {
    const opened: ResolvedLocalLink[] = []
    const { renderer, forwarded } = createMockRenderer({
      linkUrl: "docs/foo.md",
      hasSelection: true,
      selection: {
        isStart: false,
        behavior: "cell",
        anchor: { x: 10, y: 5 },
        focus: { x: 15, y: 5 },
        getSelectedText: () => "foo.md",
      },
    })

    const uninstall = installLocalLinkClickInterceptor(renderer, {
      getBaseDir: () => tmpRoot,
      onOpen: (resolved) => opened.push(resolved),
    })

    // Drag sequence
    renderer.sendMouseEvent({}, { type: "down", button: 0, x: 10, y: 5 })
    renderer.sendMouseEvent({}, { type: "drag", button: 0, x: 12, y: 5, isDragging: true })
    renderer.sendMouseEvent({}, { type: "up", button: 0, x: 15, y: 5, isDragging: true })

    // Pointer moved > 1 cell without drag event
    renderer.sendMouseEvent({}, { type: "down", button: 0, x: 10, y: 5 })
    renderer.sendMouseEvent({}, { type: "up", button: 0, x: 12, y: 5 })

    expect(opened).toEqual([])
    expect(forwarded.map((e) => e.type)).toEqual(["down", "drag", "up", "down", "up"])

    uninstall()
  })

  test("does NOT intercept when event.isDragging or hasSelection is set without click-start selection", () => {
    const opened: ResolvedLocalLink[] = []
    const { renderer, forwarded } = createMockRenderer({
      linkUrl: "docs/foo.md",
      hasSelection: true,
      selection: {
        isStart: true,
        behavior: "word",
        anchor: { x: 10, y: 5 },
        focus: { x: 10, y: 5 },
        getSelectedText: () => "foo",
      },
    })

    const uninstall = installLocalLinkClickInterceptor(renderer, {
      getBaseDir: () => tmpRoot,
      onOpen: (resolved) => opened.push(resolved),
    })

    renderer.sendMouseEvent({}, { type: "down", button: 0, x: 10, y: 5 })
    renderer.sendMouseEvent({}, { type: "up", button: 0, x: 10, y: 5, isDragging: true })

    expect(opened).toEqual([])
    expect(forwarded.map((e) => e.type)).toEqual(["down", "up"])

    uninstall()
  })

  test("forwards https links, missing files, and right-clicks untouched", () => {
    const opened: ResolvedLocalLink[] = []
    const httpsMock = createMockRenderer({ linkUrl: "https://example.com" })
    const uninstallHttps = installLocalLinkClickInterceptor(httpsMock.renderer, {
      getBaseDir: () => tmpRoot,
      onOpen: (resolved) => opened.push(resolved),
    })
    httpsMock.renderer.sendMouseEvent({}, { type: "down", button: 0, x: 1, y: 1 })
    httpsMock.renderer.sendMouseEvent({}, { type: "up", button: 0, x: 1, y: 1 })
    uninstallHttps()

    const missingMock = createMockRenderer({ linkUrl: "docs/nope.md" })
    const uninstallMissing = installLocalLinkClickInterceptor(missingMock.renderer, {
      getBaseDir: () => tmpRoot,
      onOpen: (resolved) => opened.push(resolved),
    })
    missingMock.renderer.sendMouseEvent({}, { type: "down", button: 0, x: 1, y: 1 })
    missingMock.renderer.sendMouseEvent({}, { type: "up", button: 0, x: 1, y: 1 })
    uninstallMissing()

    const rightClickMock = createMockRenderer({ linkUrl: "docs/foo.md" })
    const uninstallRight = installLocalLinkClickInterceptor(rightClickMock.renderer, {
      getBaseDir: () => tmpRoot,
      onOpen: (resolved) => opened.push(resolved),
    })
    rightClickMock.renderer.sendMouseEvent({}, { type: "down", button: 2, x: 1, y: 1 })
    rightClickMock.renderer.sendMouseEvent({}, { type: "up", button: 2, x: 1, y: 1 })
    uninstallRight()

    expect(opened).toEqual([])
    expect(httpsMock.forwarded.map((e) => e.type)).toEqual(["down", "up"])
    expect(missingMock.forwarded.map((e) => e.type)).toEqual(["down", "up"])
    expect(rightClickMock.forwarded.map((e) => e.type)).toEqual(["down", "up"])
  })

  test("falls back to getFallbackBaseDirs for relative links inside nested viewed files", () => {
    const opened: ResolvedLocalLink[] = []
    const { renderer } = createMockRenderer({ linkUrl: "foo.md" })
    const uninstall = installLocalLinkClickInterceptor(renderer, {
      getBaseDir: () => tmpRoot,
      getFallbackBaseDirs: () => [docsDir],
      onOpen: (resolved) => opened.push(resolved),
    })

    renderer.sendMouseEvent({}, { type: "down", button: 0, x: 2, y: 2 })
    renderer.sendMouseEvent({}, { type: "up", button: 0, x: 2, y: 2 })

    expect(opened).toEqual([{ path: fooMd }])
    uninstall()
  })

  test("intercepts hardware mouse Back/Forward side buttons when handler returns true", () => {
    const navEvents: string[] = []
    const { renderer, forwarded } = createMockRenderer({ linkUrl: null })
    let panelOpen = true
    const uninstall = installLocalLinkClickInterceptor(renderer, {
      getBaseDir: () => tmpRoot,
      onOpen: () => {},
      onBack: () => {
        if (!panelOpen) return false
        navEvents.push("back")
        return true
      },
      onForward: () => {
        if (!panelOpen) return false
        navEvents.push("forward")
        return true
      },
    })

    renderer.sendMouseEvent({}, { type: "down", button: 128, x: 5, y: 5 })
    renderer.sendMouseEvent({}, { type: "up", button: 128, x: 5, y: 5 })
    renderer.sendMouseEvent({}, { type: "down", button: 9, x: 5, y: 5 })
    renderer.sendMouseEvent({}, { type: "up", button: 9, x: 5, y: 5 })
    expect(navEvents).toEqual(["back", "forward"])
    expect(forwarded).toEqual([])

    // When viewer panel is closed, side buttons pass through untouched
    panelOpen = false
    renderer.sendMouseEvent({}, { type: "down", button: 128, x: 5, y: 5 })
    renderer.sendMouseEvent({}, { type: "up", button: 128, x: 5, y: 5 })
    expect(forwarded.map((e) => e.type)).toEqual(["down", "up"])

    uninstall()
  })

  test("handles missing renderer methods gracefully", () => {
    const cleanupNull = installLocalLinkClickInterceptor(null, {
      getBaseDir: () => tmpRoot,
      onOpen: () => {},
    })
    const cleanupPartial = installLocalLinkClickInterceptor(
      { sendMouseEvent: () => {} },
      { getBaseDir: () => tmpRoot, onOpen: () => {} },
    )
    expect(() => cleanupNull()).not.toThrow()
    expect(() => cleanupPartial()).not.toThrow()
  })
})
