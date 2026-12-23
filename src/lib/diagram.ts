import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Resvg, initWasm } from "@resvg/resvg-wasm"
import { renderMermaidASCII, renderMermaidSVG, type RenderOptions } from "beautiful-mermaid"

export const DIAGRAM_LANGUAGES = ["mermaid", "mmd", "svg", "dot", "graphviz", "d2"] as const
export type DiagramLanguage = (typeof DIAGRAM_LANGUAGES)[number]

export type RenderedSvg = {
  svg: string
  width: number
  height: number
}

export type RenderedPng = {
  path: string
  width: number
  height: number
}

const DIAGRAM_CACHE_DIR = path.join(os.tmpdir(), "opencode-file-viewer", "diagrams")
const FENCE_DIAGRAM_RE = /(?:^|\n)[ \t]*`{3,}[ \t]*(?:mermaid|mmd|svg|dot|graphviz|d2)\b/i
const CJK_RE = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff]/

const DARK_THEME: RenderOptions = {
  bg: "#11161d",
  fg: "#f0f6fc",
  line: "#9da7b3",
  accent: "#58a6ff",
  muted: "#b1bac4",
  surface: "#1c232d",
  border: "#485463",
  font: "Arial",
  padding: 20,
}

const LIGHT_THEME: RenderOptions = {
  bg: "#ffffff",
  fg: "#1f2328",
  line: "#57606a",
  accent: "#0969da",
  muted: "#57606a",
  surface: "#f6f8fa",
  border: "#b8c1cc",
  font: "Arial",
  padding: 20,
}

/** Candidate system sans/mono TTF fonts across macOS, Linux, and Windows. */
const SYSTEM_FONT_PATHS = [
  // macOS
  "/System/Library/Fonts/Supplemental/Arial.ttf",
  "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
  "/System/Library/Fonts/Supplemental/Arial Italic.ttf",
  "/System/Library/Fonts/SFNSMono.ttf",
  // Linux
  "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
  "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
  "/usr/share/fonts/TTF/DejaVuSans.ttf",
  "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
  // Windows
  "C:\\Windows\\Fonts\\arial.ttf",
  "C:\\Windows\\Fonts\\arialbd.ttf",
  "C:\\Windows\\Fonts\\segoeui.ttf",
  "C:\\Windows\\Fonts\\segoeuib.ttf",
]

let wasmInitPromise: Promise<void> | null = null
let wasmReady = false
let cachedFontBuffers: Uint8Array[] | null = null
const pngMemoryCache = new Map<string, RenderedPng>()

export function isDiagramLanguage(lang: string): lang is DiagramLanguage {
  return (DIAGRAM_LANGUAGES as readonly string[]).includes(lang.toLowerCase())
}

export function markdownHasDiagrams(markdown: string): boolean {
  return FENCE_DIAGRAM_RE.test(markdown)
}

function loadFontBuffers(): Uint8Array[] {
  if (cachedFontBuffers !== null) return cachedFontBuffers
  const buffers: Uint8Array[] = []
  for (const fontPath of SYSTEM_FONT_PATHS) {
    try {
      if (existsSync(fontPath)) {
        buffers.push(new Uint8Array(readFileSync(fontPath)))
      }
    } catch {
      // skip unreadable system font
    }
  }
  cachedFontBuffers = buffers
  return buffers
}

function defaultFontFamily(): string {
  if (existsSync("/System/Library/Fonts/Supplemental/Arial.ttf") || existsSync("C:\\Windows\\Fonts\\arial.ttf")) {
    return "Arial"
  }
  if (existsSync("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf") || existsSync("/usr/share/fonts/TTF/DejaVuSans.ttf")) {
    return "DejaVu Sans"
  }
  if (existsSync("/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf")) {
    return "Liberation Sans"
  }
  return "sans-serif"
}

/**
 * Initializes the `@resvg/resvg-wasm` module and loads system font buffers once.
 * Safe to call repeatedly; after it settles, `renderSvgToPngSync` runs synchronously.
 */
export async function ensureDiagramRendererReady(): Promise<void> {
  if (wasmReady) return
  if (!wasmInitPromise) {
    wasmInitPromise = (async () => {
      try {
        const wasmUrl = import.meta.resolve("@resvg/resvg-wasm/index_bg.wasm")
        const wasmPath = fileURLToPath(wasmUrl)
        const bytes = readFileSync(wasmPath)
        try {
          await initWasm(bytes)
        } catch (err) {
          // initWasm throws if another module already initialized it in the same process.
          const msg = err instanceof Error ? err.message : String(err)
          if (!msg.toLowerCase().includes("already initialized")) throw err
        }
        loadFontBuffers()
        wasmReady = true
      } catch {
        wasmInitPromise = null
      }
    })()
  }
  await wasmInitPromise
}

export function isResvgReady(): boolean {
  return wasmReady
}

// Ordered from most-specific multi-character delimiters to single-character delimiters.
const LABELED_NODE_PATTERNS = [
  /\b([A-Za-z_][\w-]*)(\[\["(?:[^"\\]|\\.)*"\]\]|\[\[[^\]]+\]\])/g,
  /\b([A-Za-z_][\w-]*)(\(\["(?:[^"\\]|\\.)*"\]\)|\(\[[^\]]+\]\))/g,
  /\b([A-Za-z_][\w-]*)(\[\("(?:[^"\\]|\\.)*"\)\]|\[\([^)]+\)\])/g,
  /\b([A-Za-z_][\w-]*)(\(\("(?:[^"\\]|\\.)*"\)\)|\(\([^)]+\)\))/g,
  /\b([A-Za-z_][\w-]*)(\{\{"(?:[^"\\]|\\.)*"\}\}|\{\{[^}]+\}\})/g,
  /\b([A-Za-z_][\w-]*)(\["(?:[^"\\]|\\.)*"\]|\[[^\]\n]+\])/g,
  /\b([A-Za-z_][\w-]*)(\("(?:[^"\\]|\\.)*"\)|\([^)\n]+\))/g,
  /\b([A-Za-z_][\w-]*)(\{"(?:[^"\\]|\\.)*"\}|\{[^}\n]+\})/g,
  /\b([A-Za-z_][\w-]*)(>"(?:[^"\\]|\\.)*"\]|>[^\]\n]+\])/g,
]

const SKIP_FLOWCHART_LINE_RE =
  /^\s*(?:%%|flowchart\b|graph\b|subgraph\b|end\b|direction\b|style\b|classDef\b|class\b|linkStyle\b|click\b)/i

/**
 * Masks string literals (`"..."`), bracketed labels (`[...]`, `(...)`, `{...}`),
 * and edge labels (`|...|`) with spaces so bare-ID matching only touches node
 * identifier positions.
 */
function maskNonBareRegions(line: string): string {
  const chars = [...line]
  let i = 0
  while (i < chars.length) {
    const ch = chars[i]
    if (ch === '"') {
      chars[i++] = " "
      while (i < chars.length) {
        if (chars[i] === "\\" && i + 1 < chars.length) {
          chars[i++] = " "
          chars[i++] = " "
          continue
        }
        const c = chars[i]
        chars[i++] = " "
        if (c === '"') break
      }
      continue
    }
    if (ch === "|") {
      chars[i++] = " "
      while (i < chars.length) {
        const c = chars[i]
        chars[i++] = " "
        if (c === "|") break
      }
      continue
    }
    if (ch === "[" || ch === "(" || ch === "{") {
      const close = ch === "[" ? "]" : ch === "(" ? ")" : "}"
      let depth = 1
      chars[i++] = " "
      while (i < chars.length && depth > 0) {
        if (chars[i] === '"') {
          chars[i++] = " "
          while (i < chars.length) {
            if (chars[i] === "\\" && i + 1 < chars.length) {
              chars[i++] = " "
              chars[i++] = " "
              continue
            }
            const c = chars[i]
            chars[i++] = " "
            if (c === '"') break
          }
          continue
        }
        if (chars[i] === ch) depth++
        else if (chars[i] === close) depth--
        chars[i++] = " "
      }
      continue
    }
    i++
  }
  return chars.join("")
}

/**
 * Works around `beautiful-mermaid`'s first-mention-wins node registration:
 * when a flowchart references an ID bare (`V[...] --> RN`) before defining its
 * label (`KT --> RN["3. react-native..."]`), copy the labeled definition onto
 * the first bare reference while keeping subgraph membership intact.
 */
export function normalizeMermaidFlowchart(source: string): string {
  const trimmed = source.trim()
  if (!/^(?:flowchart|graph)\b/i.test(trimmed)) return source

  const lines = source.split("\n")
  const labeledDefs = new Map<string, string>()

  for (const line of lines) {
    if (SKIP_FLOWCHART_LINE_RE.test(line)) continue
    for (const pattern of LABELED_NODE_PATTERNS) {
      pattern.lastIndex = 0
      let match: RegExpExecArray | null
      while ((match = pattern.exec(line)) !== null) {
        const id = match[1]!
        const full = match[0]!
        if (!labeledDefs.has(id)) {
          labeledDefs.set(id, full)
        }
      }
    }
  }

  if (labeledDefs.size === 0) return source

  const defined = new Set<string>()
  const outLines = lines.map((line) => {
    if (SKIP_FLOWCHART_LINE_RE.test(line)) return line

    // Mark any already-labeled nodes on this line before checking bare tokens
    // to the left/right of them; we process tokens left-to-right on the line.
    const masked = maskNonBareRegions(line)
    const edits: Array<{ start: number; end: number; replacement: string }> = []
    const tokenRe = /\b([A-Za-z_][\w-]*)\b/g
    let match: RegExpExecArray | null
    while ((match = tokenRe.exec(masked)) !== null) {
      const id = match[1]!
      const def = labeledDefs.get(id)
      if (!def || defined.has(id)) continue

      const end = match.index + id.length
      const nextRawChar = line[end]
      // If followed in the original line by a shape opener, this occurrence IS already labeled.
      if (nextRawChar === "[" || nextRawChar === "(" || nextRawChar === "{" || nextRawChar === ">") {
        defined.add(id)
        continue
      }
      // Don't rewrite class shorthand (`:::foo`)
      if (match.index >= 3 && line.slice(match.index - 3, match.index) === ":::") {
        continue
      }
      defined.add(id)
      edits.push({ start: match.index, end, replacement: def })
    }

    if (edits.length === 0) return line
    let updated = line
    for (let i = edits.length - 1; i >= 0; i--) {
      const edit = edits[i]!
      updated = updated.slice(0, edit.start) + edit.replacement + updated.slice(edit.end)
    }
    return updated
  })

  return outLines.join("\n")
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "")
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ]
}

function mixHex(c1: string, pct: number, c2: string): string {
  const [r1, g1, b1] = hexToRgb(c1)
  const [r2, g2, b2] = hexToRgb(c2)
  const t = Math.max(0, Math.min(1, pct / 100))
  const r = Math.round(r1 * t + r2 * (1 - t))
  const g = Math.round(g1 * t + g2 * (1 - t))
  const b = Math.round(b1 * t + b2 * (1 - t))
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`
}

const COLOR_MIX_RE = /color-mix\(\s*in\s+srgb\s*,\s*(#[0-9a-fA-F]{3,6})\s+(\d+(?:\.\d+)?)%\s*,\s*(#[0-9a-fA-F]{3,6})\s*\)/gi

/**
 * Resolves CSS custom properties (`var(--...)`) and `color-mix(in srgb, ...)`
 * into literal hex colors and strips external `@import` font URLs so `resvg`
 * rasterizes `beautiful-mermaid` SVGs accurately offline.
 */
export function inlineSvgCssVars(svg: string): string {
  const vars = new Map<string, string>()

  const svgStyleMatch = svg.match(/<svg[^>]*\sstyle="([^"]*)"/)
  if (svgStyleMatch) {
    for (const m of svgStyleMatch[1]!.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) {
      vars.set(m[1]!, m[2]!.trim())
    }
  }

  for (const styleBlock of svg.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
    for (const m of styleBlock[1]!.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      if (!vars.has(m[1]!)) vars.set(m[1]!, m[2]!.trim())
    }
  }

  const resolveExpr = (expr: string, depth = 0): string => {
    if (depth > 8) return expr
    let out = expr.trim()
    for (let i = 0; i < 8; i++) {
      const next = out.replace(
        /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]+(?:\([^()]*\)[^()]*)*))?\)/g,
        (full, name: string, fallback: string | undefined) => {
          const val = vars.get(name)
          if (val !== undefined) return resolveExpr(val, depth + 1)
          if (fallback !== undefined) return resolveExpr(fallback, depth + 1)
          return full
        },
      )
      if (next === out) break
      out = next
    }
    return out.replace(COLOR_MIX_RE, (_m, c1: string, pct: string, c2: string) => mixHex(c1, Number.parseFloat(pct), c2))
  }

  const resolved = new Map<string, string>()
  for (const [key, value] of vars) {
    resolved.set(key, resolveExpr(value))
  }

  let output = svg.replace(/<style[^>]*>[\s\S]*?<\/style>/g, (block) => block.replace(/@import[^;]+;/g, ""))
  output = output.replace(
    /var\(\s*(--[\w-]+)\s*(?:,\s*[^)]+)?\)/g,
    (full, name: string) => resolved.get(name) ?? full,
  )
  output = output.replace(COLOR_MIX_RE, (_m, c1: string, pct: string, c2: string) =>
    mixHex(c1, Number.parseFloat(pct), c2),
  )
  return output
}

export function extractSvgDimensions(svg: string): { width: number; height: number } {
  const openTag = svg.match(/<svg\b[^>]*>/i)?.[0] ?? ""
  const wMatch = openTag.match(/\bwidth="([0-9.]+)/i)
  const hMatch = openTag.match(/\bheight="([0-9.]+)/i)
  if (wMatch && hMatch) {
    const w = Number.parseFloat(wMatch[1]!)
    const h = Number.parseFloat(hMatch[1]!)
    if (w > 0 && h > 0) return { width: w, height: h }
  }
  const vbMatch = openTag.match(/\bviewBox="[-\d.]+\s+[-\d.]+\s+([0-9.]+)\s+([0-9.]+)"/i)
  if (vbMatch) {
    const w = Number.parseFloat(vbMatch[1]!)
    const h = Number.parseFloat(vbMatch[2]!)
    if (w > 0 && h > 0) return { width: w, height: h }
  }
  return { width: 800, height: 450 }
}

export function renderMermaidToSvg(source: string, themeMode: "dark" | "light" = "dark"): RenderedSvg {
  const normalized = normalizeMermaidFlowchart(source)
  const baseTheme = themeMode === "light" ? LIGHT_THEME : DARK_THEME
  const rawSvg = renderMermaidSVG(normalized, {
    ...baseTheme,
    font: defaultFontFamily(),
  })
  const svg = inlineSvgCssVars(rawSvg)
  const { width, height } = extractSvgDimensions(svg)
  return { svg, width, height }
}

function renderExternalCliSvg(command: string[], input: string): RenderedSvg | null {
  try {
    const proc = Bun.spawnSync(command, {
      stdin: new TextEncoder().encode(input),
      stdout: "pipe",
      stderr: "ignore",
      timeout: 5000,
    })
    if (proc.exitCode !== 0) return null
    const rawSvg = new TextDecoder().decode(proc.stdout)
    if (!rawSvg.includes("<svg")) return null
    const svg = inlineSvgCssVars(rawSvg)
    const { width, height } = extractSvgDimensions(svg)
    return { svg, width, height }
  } catch {
    return null
  }
}

/**
 * Renders a fenced diagram block (`mermaid`, `mmd`, `svg`, `dot`/`graphviz`, `d2`)
 * into a self-contained SVG + dimensions, or `null` if unsupported or invalid.
 */
export function renderDiagramToSvg(
  language: string,
  source: string,
  themeMode: "dark" | "light" = "dark",
): RenderedSvg | null {
  const lang = language.trim().toLowerCase()
  const trimmed = source.trim()
  if (!trimmed) return null

  if (lang === "mermaid" || lang === "mmd") {
    try {
      return renderMermaidToSvg(trimmed, themeMode)
    } catch {
      return null
    }
  }

  if (lang === "svg") {
    if (!/<svg\b/i.test(trimmed)) return null
    const svg = inlineSvgCssVars(trimmed)
    const { width, height } = extractSvgDimensions(svg)
    return { svg, width, height }
  }

  if (lang === "dot" || lang === "graphviz") {
    const dot = Bun.which("dot")
    if (!dot) return null
    return renderExternalCliSvg([dot, "-Tsvg"], trimmed)
  }

  if (lang === "d2") {
    const d2 = Bun.which("d2")
    if (!d2) return null
    const themeFlag = themeMode === "light" ? "--theme=0" : "--theme=200"
    return renderExternalCliSvg([d2, themeFlag, "-", "-"], trimmed)
  }

  return null
}

/** Renders a Mermaid diagram to Unicode box-drawing art for non-pixel terminals. */
export function renderDiagramAscii(language: string, source: string): string | null {
  const lang = language.trim().toLowerCase()
  if (lang !== "mermaid" && lang !== "mmd") return null
  const trimmed = source.trim()
  if (!trimmed) return null
  try {
    const normalized = normalizeMermaidFlowchart(trimmed)
    const ascii = renderMermaidASCII(normalized, { colorMode: "none" })
    return ascii.trim().length > 0 ? ascii : null
  } catch {
    return null
  }
}

function rasterizeWithRsvgConvert(svg: string, targetWidth: number, background: string): Uint8Array | null {
  const bin = Bun.which("rsvg-convert")
  if (!bin) return null
  try {
    const proc = Bun.spawnSync(
      [bin, "--format=png", `--width=${targetWidth}`, "--keep-aspect-ratio", `--background-color=${background}`],
      {
        stdin: new TextEncoder().encode(svg),
        stdout: "pipe",
        stderr: "ignore",
        timeout: 5000,
      },
    )
    if (proc.exitCode !== 0 || proc.stdout.byteLength === 0) return null
    return new Uint8Array(proc.stdout)
  } catch {
    return null
  }
}

/**
 * Synchronously rasterizes an SVG string to a cached PNG file on disk.
 * Uses `@resvg/resvg-wasm` in-process (fast, zero-subprocess) and falls back to
 * `rsvg-convert` when CJK glyphs are present or WASM is not yet initialized.
 */
export function renderSvgToPngSync(
  svg: string,
  options: { maxWidth?: number; background?: string } = {},
): RenderedPng | null {
  const { width, height } = extractSvgDimensions(svg)
  const background = options.background ?? "#11161d"
  const maxWidth = options.maxWidth ?? 2400
  // Render at up to 2.5x native SVG width (capped at maxWidth) for razor-sharp text on Retina displays.
  const targetWidth = Math.max(400, Math.min(maxWidth, Math.round(width * 2.5)))
  const targetHeight = Math.max(1, Math.round((height / width) * targetWidth))

  const hash = createHash("sha1")
    .update(svg)
    .update(String(targetWidth))
    .update(background)
    .digest("hex")
    .slice(0, 20)

  const memHit = pngMemoryCache.get(hash)
  if (memHit && existsSync(memHit.path)) return memHit

  const outPath = path.join(DIAGRAM_CACHE_DIR, `${hash}.png`)
  try {
    if (statSync(outPath).isFile()) {
      const entry: RenderedPng = { path: outPath, width: targetWidth, height: targetHeight }
      pngMemoryCache.set(hash, entry)
      return entry
    }
  } catch {
    // not cached yet
  }

  let pngBytes: Uint8Array | null = null

  // Prefer rsvg-convert for CJK text so native OS fallback fonts render glyphs cleanly.
  if (CJK_RE.test(svg)) {
    pngBytes = rasterizeWithRsvgConvert(svg, targetWidth, background)
  }

  if (!pngBytes && wasmReady) {
    try {
      const resvg = new Resvg(svg, {
        background,
        fitTo: { mode: "width", value: targetWidth },
        font: {
          fontBuffers: loadFontBuffers(),
          loadSystemFonts: false,
          defaultFontFamily: defaultFontFamily(),
        },
      })
      const rendered = resvg.render()
      pngBytes = rendered.asPng()
    } catch {
      pngBytes = null
    }
  }

  if (!pngBytes) {
    pngBytes = rasterizeWithRsvgConvert(svg, targetWidth, background)
  }

  if (!pngBytes || pngBytes.byteLength === 0) return null

  try {
    mkdirSync(DIAGRAM_CACHE_DIR, { recursive: true })
    writeFileSync(outPath, pngBytes)
    const entry: RenderedPng = { path: outPath, width: targetWidth, height: targetHeight }
    pngMemoryCache.set(hash, entry)
    return entry
  } catch {
    return null
  }
}

/**
 * Computes terminal cell dimensions `(cols, rows)` for an inline diagram image
 * inside a scrollable Markdown panel.
 *
 * Scales SVG units relative to terminal cell height (DPI-independent, so Retina
 * 2x pixel backing stores never shrink diagrams to half size): ~14 SVG units
 * (roughly one 13px label line) maps to ~1 terminal row at zoom 1.0, clamped to
 * the available panel width.
 */
export function computeDiagramCellSize(input: {
  svgWidth: number
  svgHeight: number
  panelWidth: number
  terminalWidth?: number
  terminalHeight?: number
  resolution?: { width: number; height: number } | null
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

  let cellAspectRatio = 2
  if (hasPixelRes) {
    const cellW = input.resolution!.width / input.terminalWidth!
    const cellH = input.resolution!.height / input.terminalHeight!
    if (cellW > 0 && cellH > 0) {
      cellAspectRatio = cellH / cellW
    }
  }

  const zoom = Math.max(0.5, Math.min(2.5, input.zoom ?? 1))
  // 14 SVG units per terminal row matches the terminal's body font size on both 1x and Retina displays.
  const svgUnitsPerRow = 14 / zoom
  const naturalCols = Math.ceil((input.svgWidth / svgUnitsPerRow) * cellAspectRatio)
  const displayCols = Math.max(28, Math.min(availCols, naturalCols))

  const maxRows = input.maxRows ?? 72
  const aspect = input.svgWidth > 0 ? input.svgHeight / input.svgWidth : 0.5
  const idealRows = Math.max(8, Math.ceil((aspect * displayCols) / cellAspectRatio))
  if (idealRows <= maxRows) {
    return { width: displayCols, height: idealRows }
  }
  // If height hits maxRows, shrink width proportionally so aspect ratio stays clean.
  const clampedCols = Math.max(24, Math.round((maxRows * cellAspectRatio) / aspect))
  return { width: Math.min(displayCols, clampedCols), height: maxRows }
}
