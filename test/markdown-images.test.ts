import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import {
  computeInlineImageCellSize,
  extractMarkdownImages,
  isImageOnlyBlock,
  markdownHasInlineSvgHtml,
  prepareMarkdownImages,
  readWebpDimensions,
  resolveMarkdownImagePath,
} from "../src/lib/markdown-images"
import { markdownHandler } from "../src/handlers/markdown"
import { readPngDimensions } from "../src/handlers/image"

const REPO_ROOT = path.resolve(import.meta.dir, "..")
const REPO_SCREENSHOT = path.join(REPO_ROOT, "docs", "screenshot.jpg")

let tmpDir: string
let samplePng: string
let sampleSvg: string
let spacedPng: string

// Minimal valid 2x3 PNG (RGBA, IHDR width=2, height=3)
function makeMinimalPng(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(24)
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  buf.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8)
  const view = new DataView(buf.buffer)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  return buf
}

beforeAll(() => {
  tmpDir = mkdtempSync(path.join(os.tmpdir(), "opencode-fv-md-images-"))
  samplePng = path.join(tmpDir, "diagram.png")
  spacedPng = path.join(tmpDir, "my shot.png")
  sampleSvg = path.join(tmpDir, "icon.svg")
  writeFileSync(samplePng, makeMinimalPng(320, 180))
  writeFileSync(spacedPng, makeMinimalPng(640, 480))
  writeFileSync(
    sampleSvg,
    `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><rect width="240" height="120" fill="#1c232d"/><text x="20" y="65" fill="#f0f6fc">SVG</text></svg>`,
  )
})

afterAll(() => {
  rmSync(tmpDir, { recursive: true, force: true })
})

describe("extractMarkdownImages", () => {
  test("extracts standard, titled, angle-bracket, linked, and HTML img tags in order", () => {
    const md = [
      '![Shot](docs/screenshot.jpg "Preview")',
      "![Spaced](<my shot.png>)",
      "[![Badge](diagram.png)](https://example.com)",
      '<img src="icon.svg" alt="Icon" width="240" />',
    ].join("\n\n")

    const found = extractMarkdownImages(md)
    expect(found.map((i) => ({ src: i.src, alt: i.alt, htmlWidth: i.htmlWidth }))).toEqual([
      { src: "docs/screenshot.jpg", alt: "Shot", htmlWidth: undefined },
      { src: "my shot.png", alt: "Spaced", htmlWidth: undefined },
      { src: "diagram.png", alt: "Badge", htmlWidth: undefined },
      { src: "icon.svg", alt: "Icon", htmlWidth: 240 },
    ])
  })

  test("ignores image syntax inside fenced code blocks and inline code spans", () => {
    const md = [
      "Use `![ignored](diagram.png)` in Markdown.",
      "```md",
      "![also-ignored](diagram.png)",
      '<img src="icon.svg" />',
      "```",
      "![real](diagram.png)",
    ].join("\n")

    const found = extractMarkdownImages(md)
    expect(found.map((i) => i.src)).toEqual(["diagram.png"])
  })

  test("distinguishes image-only blocks from mixed prose paragraphs", () => {
    const solo = "![Preview](docs/screenshot.jpg)\n<!-- credit -->"
    const soloImgs = extractMarkdownImages(solo)
    expect(isImageOnlyBlock(solo, soloImgs)).toBe(true)

    const linked = "[![Preview](docs/screenshot.jpg)](https://example.com)"
    const linkedImgs = extractMarkdownImages(linked)
    expect(isImageOnlyBlock(linked, linkedImgs)).toBe(true)

    const mixed = "Look at this ![Preview](docs/screenshot.jpg) inline."
    const mixedImgs = extractMarkdownImages(mixed)
    expect(isImageOnlyBlock(mixed, mixedImgs)).toBe(false)
  })
})

describe("resolveMarkdownImagePath", () => {
  test("resolves relative, percent-encoded, and file:// image paths; rejects remote and non-images", () => {
    expect(resolveMarkdownImagePath("docs/screenshot.jpg", REPO_ROOT)).toBe(REPO_SCREENSHOT)
    expect(resolveMarkdownImagePath("my%20shot.png", tmpDir)).toBe(spacedPng)
    expect(resolveMarkdownImagePath(pathToFileURL(samplePng).href, tmpDir)).toBe(samplePng)
    expect(resolveMarkdownImagePath("https://example.com/a.png", tmpDir)).toBeNull()
    expect(resolveMarkdownImagePath("README.md", REPO_ROOT)).toBeNull()
    expect(resolveMarkdownImagePath("missing.png", tmpDir)).toBeNull()
  })
})

describe("header dimension parsers", () => {
  test("readPngDimensions parses IHDR width and height", () => {
    expect(readPngDimensions(makeMinimalPng(1234, 567))).toEqual({ width: 1234, height: 567 })
    expect(readPngDimensions(new Uint8Array([1, 2, 3]))).toBeNull()
  })

  test("readWebpDimensions parses VP8X header", () => {
    const buf = new Uint8Array(30)
    buf.set(Buffer.from("RIFF"), 0)
    buf.set(Buffer.from("WEBPVP8X"), 8)
    // width - 1 = 799 (0x031f), height - 1 = 599 (0x0257)
    buf[24] = 0x1f
    buf[25] = 0x03
    buf[26] = 0x00
    buf[27] = 0x57
    buf[28] = 0x02
    buf[29] = 0x00
    expect(readWebpDimensions(buf)).toEqual({ width: 800, height: 600 })
  })
})

describe("prepareMarkdownImages & markdownHandler", () => {
  test("prepares PNG pass-through, JPEG mupdf-decoded PNG, and SVG resvg-rasterized PNG", async () => {
    const mdFile = path.join(tmpDir, "doc.md")
    const md = [
      "# Mixed Media",
      "![png](diagram.png)",
      `![jpg](${REPO_SCREENSHOT})`,
      "![svg](icon.svg)",
      "![remote](https://example.com/badge.png)",
      "![missing](nope.png)",
    ].join("\n\n")
    writeFileSync(mdFile, md)

    const map = await prepareMarkdownImages(md, mdFile, 1400)
    expect(map.size).toBe(3)

    // PNG pass-through keeps original file path
    const pngEntry = map.get("diagram.png")!
    expect(pngEntry.path).toBe(samplePng)
    expect(pngEntry.width).toBe(320)
    expect(pngEntry.height).toBe(180)

    // JPEG decoded to cached PNG (not original .jpg)
    const jpgEntry = map.get(REPO_SCREENSHOT)!
    expect(jpgEntry.path).not.toBe(REPO_SCREENSHOT)
    expect(jpgEntry.path.endsWith(".png")).toBe(true)
    expect(jpgEntry.width).toBe(1400)
    expect(jpgEntry.height).toBe(881)
    expect(readPngDimensions(new Uint8Array(readFileSync(jpgEntry.path)))).toEqual({ width: 1400, height: 881 })

    // SVG rasterized to cached PNG
    const svgEntry = map.get("icon.svg")!
    expect(svgEntry.path.endsWith(".png")).toBe(true)
    expect(svgEntry.width).toBeGreaterThan(200)
    expect(svgEntry.height).toBeGreaterThan(100)
  })

  test("markdownHandler attaches preloaded images for repo README.md", async () => {
    const readmePath = path.join(REPO_ROOT, "README.md")
    const loaded = await markdownHandler.load(readmePath, { longEdge: 1400 })
    expect(loaded.kind).toBe("markdown")
    if (loaded.kind !== "markdown") throw new Error("expected markdown")
    expect(loaded.images?.has("docs/screenshot.jpg")).toBe(true)
    const img = loaded.images!.get("docs/screenshot.jpg")!
    expect(img.width).toBe(1400)
    expect(img.height).toBe(881)
  })

  test("markdownHasInlineSvgHtml ignores code blocks and detects raw <svg>", () => {
    expect(markdownHasInlineSvgHtml("```html\n<svg></svg>\n```")).toBe(false)
    expect(markdownHasInlineSvgHtml("<svg width='10' height='10'></svg>")).toBe(true)
  })
})

describe("computeInlineImageCellSize", () => {
  test("sizes Retina screenshots naturally, avoids upscaling tiny icons, and clamps wide images", () => {
    const screenshot = computeInlineImageCellSize({
      imageWidth: 1400,
      imageHeight: 881,
      panelWidth: 100,
      terminalWidth: 160,
      terminalHeight: 45,
      resolution: { width: 3200, height: 1800 }, // cell 20x40, aspect 2.0
    })
    expect(screenshot.width).toBe(70)
    expect(screenshot.height).toBe(23)

    const zoomed = computeInlineImageCellSize({
      imageWidth: 1400,
      imageHeight: 881,
      panelWidth: 100,
      terminalWidth: 160,
      terminalHeight: 45,
      resolution: { width: 3200, height: 1800 },
      zoom: 1.5,
    })
    expect(zoomed.width).toBe(96) // clamped to panelWidth - 4

    const tinyIcon = computeInlineImageCellSize({
      imageWidth: 64,
      imageHeight: 64,
      panelWidth: 100,
      terminalWidth: 160,
      terminalHeight: 45,
      resolution: { width: 3200, height: 1800 },
    })
    expect(tinyIcon.width).toBe(8)
    expect(tinyIcon.height).toBe(4)
  })
})
