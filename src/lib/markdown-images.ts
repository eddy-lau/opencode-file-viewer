import { readFile } from "node:fs/promises"
import path from "node:path"
import * as mupdf from "mupdf"
import { decodeGifFirstFrame, decodeImageToPng, readPngDimensions } from "../handlers/image"
import type { InlineMarkdownImage } from "../handlers/types"
import { ensureDiagramRendererReady, renderDiagramToSvg, renderSvgToPngSync } from "./diagram"
import { resolveLocalLinkPath } from "./local-link"

export interface ExtractedMarkdownImage {
  /** Raw src string as written in the Markdown (used as lookup key). */
  readonly src: string
  readonly alt: string
  /** Optional pixel width attribute from an HTML <img> tag. */
  readonly htmlWidth?: number
  /** Full matched token span in the source block. */
  readonly raw: string
}

const SUPPORTED_IMAGE_EXTENSIONS = new Set(["png", "webp", "jpg", "jpeg", "bmp", "tif", "tiff", "gif", "svg"])
const NATIVE_IMAGE_EXTENSIONS = new Set(["png", "webp"])

/**
 * Masks fenced code blocks and inline code spans with spaces (preserving string
 * length and indices) so image syntax inside documentation examples is ignored.
 */
function maskCodeRegions(markdown: string): string {
  // Mask fenced code blocks (``` or ~~~)
  let masked = markdown.replace(
    /(^|\n)([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]*\3[ \t]*(?=\n|$)|$)/g,
    (match) => match.replace(/[^\n]/g, " "),
  )
  // Mask inline code spans (`...` or ``...``)
  masked = masked.replace(/(`+)([\s\S]*?)\1/g, (match) => match.replace(/[^\n]/g, " "))
  return masked
}

function parseMarkdownLinkTarget(inner: string): string {
  const trimmed = inner.trim()
  if (!trimmed) return ""
  if (trimmed.startsWith("<")) {
    const close = trimmed.indexOf(">")
    if (close > 1) return trimmed.slice(1, close).trim()
  }
  // Strip optional title ("..." or '...' or (...)) after whitespace
  const titleSplit = trimmed.match(/^(\S+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/)
  if (titleSplit) return titleSplit[1]!
  return trimmed
}

function parseHtmlAttr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i")
  const match = re.exec(attrs)
  return match ? (match[1] ?? match[2] ?? match[3]) : undefined
}

/**
 * Extracts Markdown images (`![alt](src)`, `[![alt](src)](href)`) and HTML
 * `<img src="...">` tags in document order, ignoring code fences/spans.
 */
export function extractMarkdownImages(raw: string): ExtractedMarkdownImage[] {
  const masked = maskCodeRegions(raw)
  const results: Array<{ index: number; image: ExtractedMarkdownImage }> = []

  // Combined pattern:
  // 1) Linked image: [![alt](target)](href)
  // 2) Standard image: ![alt](target)
  // 3) HTML <img> tag: <img ...>
  const combined =
    /\[!\[([^\]]*)\]\(([^)\n]+)\)\]\([^)\n]+\)|!\[([^\]]*)\]\(([^)\n]+)\)|<img\b([^>]*?)\/?\s*>/gi

  let match: RegExpExecArray | null
  while ((match = combined.exec(masked)) !== null) {
    const fullRaw = raw.slice(match.index, match.index + match[0].length)
    if (match[2] !== undefined) {
      const src = parseMarkdownLinkTarget(raw.slice(match.index, match.index + match[0].length).match(/!\[[^\]]*\]\(([^)\n]+)\)/)?.[1] ?? match[2])
      if (src) {
        results.push({ index: match.index, image: { src, alt: (match[1] ?? "").trim(), raw: fullRaw } })
      }
    } else if (match[4] !== undefined) {
      const src = parseMarkdownLinkTarget(match[4])
      if (src) {
        results.push({ index: match.index, image: { src, alt: (match[3] ?? "").trim(), raw: fullRaw } })
      }
    } else if (match[5] !== undefined) {
      const attrs = match[5]
      const src = parseHtmlAttr(attrs, "src")?.trim()
      if (src) {
        const alt = (parseHtmlAttr(attrs, "alt") ?? "").trim()
        const widthAttr = parseHtmlAttr(attrs, "width")
        const parsedWidth = widthAttr ? Number.parseInt(widthAttr, 10) : NaN
        results.push({
          index: match.index,
          image: {
            src,
            alt,
            htmlWidth: Number.isFinite(parsedWidth) && parsedWidth > 0 ? parsedWidth : undefined,
            raw: fullRaw,
          },
        })
      }
    }
  }

  results.sort((a, b) => a.index - b.index)
  return results.map((entry) => entry.image)
}

/**
 * Returns true if a Markdown paragraph/HTML block contains only image syntax
 * (plus optional HTML comments and whitespace) and no surrounding prose.
 */
export function isImageOnlyBlock(raw: string, images: readonly ExtractedMarkdownImage[]): boolean {
  if (images.length === 0) return false
  let remaining = raw.replace(/<!--[\s\S]*?-->/g, "")
  for (const image of images) {
    remaining = remaining.replace(image.raw, "")
  }
  return remaining.trim().length === 0
}

/** Resolves a local Markdown image target against `markdownDir` if it is a supported image file. */
export function resolveMarkdownImagePath(rawSrc: string, markdownDir: string): string | null {
  const resolved = resolveLocalLinkPath(rawSrc, markdownDir)
  if (!resolved) return null
  const ext = path.extname(resolved.path).slice(1).toLowerCase()
  if (!SUPPORTED_IMAGE_EXTENSIONS.has(ext)) return null
  return resolved.path
}

/** Reads WebP dimensions directly from RIFF/VP8/VP8L/VP8X headers. */
export function readWebpDimensions(buf: Uint8Array): { width: number; height: number } | null {
  if (buf.byteLength < 30) return null
  const ascii = (start: number, len: number) =>
    String.fromCharCode(...buf.subarray(start, start + len))
  if (ascii(0, 4) !== "RIFF" || ascii(8, 4) !== "WEBP") return null

  const chunk = ascii(12, 4)
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  if (chunk === "VP8X") {
    const width = 1 + (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16))
    const height = 1 + (buf[27]! | (buf[28]! << 8) | (buf[29]! << 16))
    return width > 0 && height > 0 ? { width, height } : null
  }
  if (chunk === "VP8 " && buf.byteLength >= 30) {
    const width = view.getUint16(26, true) & 0x3fff
    const height = view.getUint16(28, true) & 0x3fff
    return width > 0 && height > 0 ? { width, height } : null
  }
  if (chunk === "VP8L" && buf.byteLength >= 25 && buf[20] === 0x2f) {
    const bits = view.getUint32(21, true)
    const width = (bits & 0x3fff) + 1
    const height = ((bits >> 14) & 0x3fff) + 1
    return width > 0 && height > 0 ? { width, height } : null
  }
  return null
}

async function readNativeImageDimensions(file: string, ext: string): Promise<{ width: number; height: number }> {
  const buf = new Uint8Array(await readFile(file))
  const headerDims = ext === "png" ? readPngDimensions(buf) : readWebpDimensions(buf)
  if (headerDims) return headerDims

  // Fallback via mupdf if header layout is unusual.
  const img = new mupdf.Image(buf)
  try {
    const pixmap = img.toPixmap()
    try {
      return { width: Math.max(1, pixmap.getWidth()), height: Math.max(1, pixmap.getHeight()) }
    } finally {
      pixmap.destroy()
    }
  } finally {
    img.destroy()
  }
}

async function prepareOneImage(
  resolvedPath: string,
  longEdge: number,
): Promise<InlineMarkdownImage | null> {
  const ext = path.extname(resolvedPath).slice(1).toLowerCase()
  try {
    if (NATIVE_IMAGE_EXTENSIONS.has(ext)) {
      const dims = await readNativeImageDimensions(resolvedPath, ext)
      return { path: resolvedPath, width: dims.width, height: dims.height, originalPath: resolvedPath }
    }
    if (ext === "gif") {
      const frame = await decodeGifFirstFrame(resolvedPath)
      return { path: frame.path, width: frame.width, height: frame.height, originalPath: resolvedPath }
    }
    if (ext === "svg") {
      await ensureDiagramRendererReady()
      const svgText = await readFile(resolvedPath, "utf8")
      const rendered = renderDiagramToSvg("svg", svgText, "dark")
      if (!rendered) return null
      const png = renderSvgToPngSync(rendered.svg, { maxWidth: Math.max(1600, longEdge), background: "#11161d" })
      if (!png) return null
      return { path: png.path, width: png.width, height: png.height, originalPath: resolvedPath }
    }
    // JPEG / BMP / TIFF — decode safely via mupdf to cached PNG
    const decoded = await decodeImageToPng(resolvedPath, longEdge)
    return { path: decoded.path, width: decoded.width, height: decoded.height, originalPath: resolvedPath }
  } catch {
    return null
  }
}

/**
 * Scans a Markdown document for local image references, resolves them relative
 * to `markdownFile`, and asynchronously pre-decodes/caches any non-native images
 * so `<markdown>`'s synchronous `renderBlock` can mount them without stalling.
 */
export async function prepareMarkdownImages(
  markdown: string,
  markdownFile: string,
  longEdge = 1600,
): Promise<Map<string, InlineMarkdownImage>> {
  const extracted = extractMarkdownImages(markdown)
  const map = new Map<string, InlineMarkdownImage>()
  if (extracted.length === 0) return map

  const markdownDir = path.dirname(path.resolve(markdownFile))
  const uniqueSrcs = new Set(extracted.map((item) => item.src))
  const preparedByPath = new Map<string, InlineMarkdownImage | null>()

  await Promise.all(
    [...uniqueSrcs].map(async (rawSrc) => {
      const resolvedPath = resolveMarkdownImagePath(rawSrc, markdownDir)
      if (!resolvedPath) return
      let prepared = preparedByPath.get(resolvedPath)
      if (prepared === undefined) {
        prepared = await prepareOneImage(resolvedPath, longEdge)
        preparedByPath.set(resolvedPath, prepared)
      }
      if (prepared) map.set(rawSrc, prepared)
    }),
  )

  return map
}

export function markdownHasInlineSvgHtml(markdown: string): boolean {
  return /<svg\b/i.test(maskCodeRegions(markdown))
}

/**
 * Computes terminal cell dimensions `(cols, rows)` for a raster inline image
 * inside the scrollable Markdown panel, preserving aspect ratio and avoiding
 * blowing up small icons.
 */
export function computeInlineImageCellSize(input: {
  imageWidth: number
  imageHeight: number
  panelWidth: number
  terminalWidth?: number
  terminalHeight?: number
  resolution?: { width: number; height: number } | null
  htmlWidth?: number
  zoom?: number
  maxRows?: number
}): { width: number; height: number } {
  const availCols = Math.max(24, Math.floor(input.panelWidth) - 4)
  const hasPixelRes =
    Boolean(input.resolution) &&
    (input.resolution?.width ?? 0) > 0 &&
    (input.resolution?.height ?? 0) > 0 &&
    (input.terminalWidth ?? 0) > 0 &&
    (input.terminalHeight ?? 0) > 0

  let cellW = 10
  let cellAspectRatio = 2
  if (hasPixelRes) {
    const cw = input.resolution!.width / input.terminalWidth!
    const ch = input.resolution!.height / input.terminalHeight!
    if (cw > 0 && ch > 0) {
      cellW = cw
      cellAspectRatio = ch / cw
    }
  }

  const zoom = Math.max(0.5, Math.min(2.5, input.zoom ?? 1))
  // Respect an explicit HTML width attribute (in CSS px ≈ 2 physical px on Retina) if smaller.
  const targetPxWidth = input.htmlWidth
    ? Math.min(input.imageWidth, input.htmlWidth * (cellW >= 16 ? 2 : 1))
    : input.imageWidth

  const naturalCols = Math.ceil((targetPxWidth / cellW) * zoom)
  const displayCols = Math.max(8, Math.min(availCols, naturalCols))

  const maxRows = input.maxRows ?? 48
  const aspect = input.imageWidth > 0 ? input.imageHeight / input.imageWidth : 0.6
  const idealRows = Math.max(3, Math.ceil((aspect * displayCols) / cellAspectRatio))
  if (idealRows <= maxRows) {
    return { width: displayCols, height: idealRows }
  }
  const clampedCols = Math.max(8, Math.round((maxRows * cellAspectRatio) / aspect))
  return { width: Math.min(displayCols, clampedCols), height: maxRows }
}
