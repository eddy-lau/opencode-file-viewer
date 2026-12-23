import { statSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { isMouseBackButton, isMouseForwardButton } from "./mouse-nav"

export type ResolvedLocalLink = {
  path: string
  line?: number
}

const KNOWN_NON_FILE_SCHEMES =
  /^(?:https?|mailto|tel|sms|data|javascript|vbscript|blob|about|ftp|ftps|ssh|git|ws|wss|urn|geo|magnet|chrome|edge|vscode|cursor|obsidian|slack|discord|zoommtg|itms-apps|opencode|conversation|sidecar):/i

const GENERIC_AUTHORITY_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//
const GENERIC_OPAQUE_SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]+):(.*)$/
const WINDOWS_DRIVE_PREFIX = /^[a-zA-Z]:[\\/]/
const LINE_FRAGMENT_RE = /^#L(\d+)(?:[C:]\d+)?(?:[-–]L?\d+(?:[C:]\d+)?)?$/i
const LINE_SUFFIX_RE = /:(\d+)(?:(?::\d+)|(?:-\d+))?$/
const LINE_ONLY_REST_RE = /^\d+(?:(?::\d+)|(?:-\d+))?$/

function parseLineFragment(hash: string): number | undefined {
  const match = LINE_FRAGMENT_RE.exec(hash)
  if (!match) return undefined
  const line = Number.parseInt(match[1]!, 10)
  return Number.isSafeInteger(line) && line > 0 ? line : undefined
}

function isRegularFile(candidate: string): boolean {
  try {
    return statSync(candidate).isFile()
  } catch {
    return false
  }
}

function expandHome(rawPath: string): string {
  if (rawPath === "~") return os.homedir()
  if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
    return path.join(os.homedir(), rawPath.slice(2))
  }
  return rawPath
}

function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

function buildResult(resolvedPath: string, line?: number): ResolvedLocalLink {
  return line !== undefined ? { path: resolvedPath, line } : { path: resolvedPath }
}

function resolveFileUri(raw: string): ResolvedLocalLink | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== "file:") return null

  const line = parseLineFragment(url.hash)
  url.hash = ""
  url.search = ""

  let candidate: string
  try {
    candidate = fileURLToPath(url)
  } catch {
    return null
  }

  const normalized = path.resolve(candidate)
  if (isRegularFile(normalized)) return buildResult(normalized, line)

  if (line === undefined) {
    const suffixMatch = LINE_SUFFIX_RE.exec(candidate)
    if (suffixMatch) {
      const stripped = path.resolve(candidate.slice(0, suffixMatch.index))
      const suffixLine = Number.parseInt(suffixMatch[1]!, 10)
      if (isRegularFile(stripped)) {
        return buildResult(stripped, Number.isSafeInteger(suffixLine) && suffixLine > 0 ? suffixLine : undefined)
      }
    }
  }

  return null
}

function resolveCandidatePath(rawPath: string, baseDir: string | undefined, line?: number): ResolvedLocalLink | null {
  if (!rawPath) return null
  const base = baseDir ?? process.cwd()

  const direct = path.resolve(base, expandHome(rawPath))
  if (isRegularFile(direct)) return buildResult(direct, line)

  if (rawPath.includes("%")) {
    const decoded = safeDecodeURIComponent(rawPath)
    if (decoded && decoded !== rawPath) {
      const decodedPath = path.resolve(base, expandHome(decoded))
      if (isRegularFile(decodedPath)) return buildResult(decodedPath, line)
    }
  }

  return null
}

/**
 * Resolves a clicked link target (`file://` URI, relative/home/absolute path,
 * optional `#L<n>` / `#L<n>-L<m>` / `:<n>` line suffix) to an existing regular
 * local file. Returns `null` for non-`file:` URL schemes or missing/non-file paths.
 */
export function resolveLocalLinkPath(rawUrl: string, baseDir?: string): ResolvedLocalLink | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) return null

  if (/^file:/i.test(trimmed)) {
    return resolveFileUri(trimmed)
  }

  if (KNOWN_NON_FILE_SCHEMES.test(trimmed) || GENERIC_AUTHORITY_SCHEME.test(trimmed)) {
    return null
  }

  if (!WINDOWS_DRIVE_PREFIX.test(trimmed)) {
    const opaqueMatch = GENERIC_OPAQUE_SCHEME.exec(trimmed)
    if (opaqueMatch && !LINE_ONLY_REST_RE.test(opaqueMatch[2]!)) {
      return null
    }
  }

  let pathPart = trimmed
  let line: number | undefined

  const hashIndex = pathPart.indexOf("#")
  if (hashIndex !== -1) {
    line = parseLineFragment(pathPart.slice(hashIndex))
    pathPart = pathPart.slice(0, hashIndex)
  }

  if (!pathPart) return null

  const exact = resolveCandidatePath(pathPart, baseDir, line)
  if (exact) return exact

  if (line === undefined) {
    const suffixMatch = LINE_SUFFIX_RE.exec(pathPart)
    if (suffixMatch) {
      const stripped = pathPart.slice(0, suffixMatch.index)
      const suffixLine = Number.parseInt(suffixMatch[1]!, 10)
      const parsedLine = Number.isSafeInteger(suffixLine) && suffixLine > 0 ? suffixLine : undefined
      return resolveCandidatePath(stripped, baseDir, parsedLine)
    }
  }

  return null
}

export type MouseEventLike = {
  type?: string
  button?: number
  x: number
  y: number
  isDragging?: boolean
}

export type SelectionLike = {
  isStart?: boolean
  behavior?: string
  anchor?: { x: number; y: number }
  focus?: { x: number; y: number }
  getSelectedText?: () => string
}

export type LinkCapableRenderer = {
  sendMouseEvent?: (target: unknown, event: MouseEventLike) => void
  getLinkAt?: (x: number, y: number) => string | null
  hasSelection?: boolean
  getSelection?: () => SelectionLike | null
  clearSelection?: () => void
}

function isSelectionClickStart(renderer: LinkCapableRenderer): boolean {
  if (typeof renderer.getSelection !== "function") return false
  const selection = renderer.getSelection()
  if (!selection) return false
  // OpenTUI starts a Selection (with isDragging=true, isStart=true) on left
  // mouse-down over any selectable renderable (e.g. markdown/text), and sets
  // event.isDragging=true on the subsequent mouse-up before finishSelection().
  // A plain single click leaves isStart=true, behavior="cell", anchor===focus,
  // and no selected text.
  if (!selection.isStart) return false
  if (selection.behavior && selection.behavior !== "cell") return false
  if (selection.anchor && selection.focus) {
    if (selection.anchor.x !== selection.focus.x || selection.anchor.y !== selection.focus.y) {
      return false
    }
  }
  if (typeof selection.getSelectedText === "function") {
    try {
      if (selection.getSelectedText().length > 0) return false
    } catch {
      return false
    }
  }
  return true
}

export function installLocalLinkClickInterceptor(
  rawRenderer: unknown,
  options: {
    getBaseDir: () => string | undefined
    /** Optional ordered list of fallback base directories (e.g. active viewed file's dir). */
    getFallbackBaseDirs?: () => readonly (string | undefined)[]
    onOpen: (resolved: ResolvedLocalLink) => void
    /** Optional hardware mouse Back/Forward button handlers (buttons 8/128 and 9/129). */
    onBack?: () => boolean
    onForward?: () => boolean
  },
): () => void {
  const renderer = rawRenderer as LinkCapableRenderer | null | undefined
  if (
    !renderer ||
    typeof renderer.sendMouseEvent !== "function" ||
    typeof renderer.getLinkAt !== "function"
  ) {
    return () => {}
  }

  const hadOwn = Object.prototype.hasOwnProperty.call(renderer, "sendMouseEvent")
  const originalSendMouseEvent = renderer.sendMouseEvent
  const getLinkAt = renderer.getLinkAt

  let leftDown: { x: number; y: number } | null = null
  let dragged = false
  let consumedSideButton: number | null = null

  function wrappedSendMouseEvent(this: unknown, target: unknown, event: MouseEventLike): void {
    if (!event || typeof event.x !== "number" || typeof event.y !== "number") {
      return originalSendMouseEvent.call(this, target, event)
    }

    // Hardware mouse side buttons (X1 Back: 8/128, X2 Forward: 9/129).
    if (isMouseBackButton(event.button)) {
      if (event.type === "down" && options.onBack?.()) {
        consumedSideButton = event.button!
        return
      }
      if (event.type === "up" && consumedSideButton === event.button) {
        consumedSideButton = null
        return
      }
    }
    if (isMouseForwardButton(event.button)) {
      if (event.type === "down" && options.onForward?.()) {
        consumedSideButton = event.button!
        return
      }
      if (event.type === "up" && consumedSideButton === event.button) {
        consumedSideButton = null
        return
      }
    }

    if (event.type === "down" && event.button === 0) {
      leftDown = { x: event.x, y: event.y }
      dragged = false
      return originalSendMouseEvent.call(this, target, event)
    }

    if (event.type === "drag" || event.type === "drag-end") {
      if (leftDown !== null) dragged = true
      return originalSendMouseEvent.call(this, target, event)
    }

    if (event.type === "up" && event.button === 0) {
      const down = leftDown
      const wasDragged = dragged
      leftDown = null
      dragged = false

      const moved =
        down === null || Math.abs(event.x - down.x) > 1 || Math.abs(event.y - down.y) > 1
      const hasSelectionOrDrag = Boolean(event.isDragging || renderer!.hasSelection)
      const isClickStartOnly = hasSelectionOrDrag && isSelectionClickStart(renderer!)
      const blockedBySelection = hasSelectionOrDrag && !isClickStartOnly

      if (!wasDragged && !moved && !blockedBySelection) {
        let url: string | null = null
        try {
          url = getLinkAt.call(renderer, event.x, event.y)
        } catch {
          url = null
        }

        if (typeof url === "string" && url.length > 0) {
          let resolved = resolveLocalLinkPath(url, options.getBaseDir())
          if (!resolved && options.getFallbackBaseDirs) {
            for (const dir of options.getFallbackBaseDirs()) {
              if (!dir) continue
              resolved = resolveLocalLinkPath(url, dir)
              if (resolved) break
            }
          }
          if (resolved) {
            if (isClickStartOnly && typeof renderer!.clearSelection === "function") {
              try {
                renderer!.clearSelection()
              } catch {
                // ignore selection cleanup errors
              }
            }
            options.onOpen(resolved)
            return
          }
        }
      }
    }

    return originalSendMouseEvent.call(this, target, event)
  }

  renderer.sendMouseEvent = wrappedSendMouseEvent

  return () => {
    if (renderer.sendMouseEvent !== wrappedSendMouseEvent) return
    if (hadOwn) renderer.sendMouseEvent = originalSendMouseEvent
    else delete renderer.sendMouseEvent
  }
}
