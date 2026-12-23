import { readdir, stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Plugin, usePlugin } from "@opencode/plugin/tui"
import type { PanelInput } from "@opencode/plugin/tui/context"
import {
  BoxRenderable,
  ImageRenderable,
  SyntaxStyle,
  TextRenderable,
  resolveImageRenderProtocol,
  type Renderable,
  type ScrollBoxRenderable,
} from "@opentui/core"
import { For, Match, Show, Switch, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { knownExtensions, pickHandler } from "./handlers/registry"
import { FileViewerRpc } from "./rpc"
import {
  computeDiagramCellSize,
  ensureDiagramRendererReady,
  isDiagramLanguage,
  renderDiagramAscii,
  renderDiagramToSvg,
  renderSvgToPngSync,
} from "./lib/diagram"
import {
  computeInlineImageCellSize,
  extractMarkdownImages,
  isImageOnlyBlock,
  markdownHasInlineSvgHtml,
} from "./lib/markdown-images"
import { registerGrammars } from "./lib/grammars"
import { NavigationHistory } from "./lib/history"
import { installLocalLinkClickInterceptor } from "./lib/local-link"
import { createMouseNavigator } from "./lib/mouse-nav"
import type { InlineMarkdownImage, ViewContent } from "./handlers/types"

const PANEL_NAME = "fileviewer.view"
const COMMAND_PREFIX = "fileviewer."

// Runtime tree-sitter grammars (python/rust/c/cpp/go/java/kotlin/swift/objc/json/yaml/toml).
// Top level: the worker snapshots default parsers at first client init, before any panel.
registerGrammars(import.meta.dir)

// Warm up @resvg/resvg-wasm in the background so inline Mermaid/SVG diagrams render synchronously.
void ensureDiagramRendererReady()

function expandPath(raw: string, base: string | undefined): string {
  const expanded = raw.startsWith("~") ? path.join(os.homedir(), raw.slice(1)) : raw
  return path.resolve(base ?? process.cwd(), expanded)
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

/** Validates and opens a file in the viewer panel; toasts on failure. */
async function requestOpen(context: ReturnType<typeof usePlugin>, file: string): Promise<void> {
  if (!(await isFile(file))) {
    context.ui.toast.show({ title: "File viewer", message: `${file}: not found`, variant: "error" })
    return
  }
  const resolved = path.resolve(file)
  saveActiveViewport?.()
  history.push(resolved)
  pendingRestore = undefined
  setHistoryTick((n) => n + 1)
  setCurrentFile(resolved)
  const opened = context.ui.panel.open(PANEL_NAME)
  if (!opened) {
    context.ui.toast.show({
      title: "File viewer",
      message: "Open a session first — the viewer panel is session-scoped",
      variant: "warning",
    })
  }
}

/** File picker over the current location, limited to formats with a dedicated handler. */
async function pickFile(
  directory: string | undefined,
  context: ReturnType<typeof usePlugin>,
): Promise<string | undefined> {
  const dir = directory ?? process.cwd()
  const entries = await readdir(dir, { withFileTypes: true })
  const options = entries
    .filter((entry) => {
      if (!entry.isFile()) return false
      const ext = entry.name.split(".").pop()?.toLowerCase()
      return ext !== undefined && knownExtensions.includes(ext)
    })
    .slice(0, 500)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((entry) => ({ title: entry.name, value: path.join(dir, entry.name) }))
  if (options.length === 0) {
    context.ui.toast.show({ title: "File viewer", message: `No viewable files in ${dir}`, variant: "warning" })
    return undefined
  }
  return context.ui.dialog.select({ title: "View file", options })
}

export default Plugin.define({
  id: "opencode.file-viewer.tui",
  setup(context) {
    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: `${COMMAND_PREFIX}view`,
          title: "View file",
          group: "File viewer",
          description: "Open a file in the inline viewer (PNG, PDF, EPUB, PPTX, DOCX, Markdown, CSV, …)",
          palette: true,
          slash: { name: "view", arguments: true },
          suggested: true,
          run: async (input) => {
            const raw = input?.trim()
            const file = raw
              ? expandPath(raw, context.location?.directory)
              : await pickFile(context.location?.directory, context)
            if (!file) return
            await requestOpen(context, file)
          },
        },
      ],
    }))

    context.ui.slot({
      append: "session.panel",
      render: (panel) => (
        <Show when={panel.name === PANEL_NAME}>
          <Viewer panel={panel} />
        </Show>
      ),
    })

    // Intercept left clicks on local file links (file://, relative, home, absolute)
    // and hardware mouse Back/Forward side buttons while the viewer panel is open.
    const uninstallLinkInterceptor = installLocalLinkClickInterceptor(context.renderer, {
      getBaseDir: () => context.location?.directory,
      getFallbackBaseDirs: () => {
        const active = currentFile()
        return active ? [path.dirname(active)] : []
      },
      onOpen: (resolved) => {
        void requestOpen(context, resolved.path)
      },
      onBack: () => (context.ui.panel.current()?.name === PANEL_NAME ? (activeHistoryNav?.back() ?? false) : false),
      onForward: () =>
        context.ui.panel.current()?.name === PANEL_NAME ? (activeHistoryNav?.forward() ?? false) : false,
    })

    // Agent-side `view` tool → server RPC event → open the panel here.
    const fileViewer = context.client.rpc(FileViewerRpc)
    const unsubscribeRpc = fileViewer.events.on("requested", async (event) => {
      const here = context.location?.directory
      if (here && event.location?.directory && event.location.directory !== here) return
      const file = (event.data as { path: string }).path
      if (await isFile(file)) await requestOpen(context, file)
    })

    return () => {
      uninstallLinkInterceptor()
      unsubscribeRpc()
    }
  },
})

/** Cross-setup handoff: the /view command and link clicks set it, the panel reads it. */
const history = new NavigationHistory()
const [currentFile, setCurrentFile] = createSignal<string>()
const [historyTick, setHistoryTick] = createSignal(0)
let pendingRestore: { scrollTop?: number; page?: number } | undefined
let saveActiveViewport: (() => void) | undefined
let activeHistoryNav: { back: () => boolean; forward: () => boolean } | undefined

function Viewer(props: { panel: PanelInput }) {
  const context = usePlugin()
  const [status, setStatus] = createSignal<"loading" | "ready" | "error">("loading")
  const [content, setContent] = createSignal<ViewContent>()
  const [error, setError] = createSignal("")
  const [handlerId, setHandlerId] = createSignal("")
  const [page, setPage] = createSignal(0)
  const [pageCount, setPageCount] = createSignal(0)
  const [pageImage, setPageImage] = createSignal<string>()
  const [pageBusy, setPageBusy] = createSignal(false)
  const [fileLabel, setFileLabel] = createSignal("")
  const [rawDiagrams, setRawDiagrams] = createSignal(false)
  const [diagramZoom, setDiagramZoom] = createSignal(1)
  const [markdownEl, setMarkdownEl] = createSignal<unknown>()
  let scrollbox: ScrollBoxRenderable | undefined
  let style: SyntaxStyle | undefined
  let loadSeq = 0

  const canGoBack = () => {
    historyTick()
    return history.canGoBack
  }
  const canGoForward = () => {
    historyTick()
    return history.canGoForward
  }

  function snapshotViewport(): void {
    history.saveState({
      scrollTop: scrollbox?.scrollTop,
      page: isPaged() ? page() : undefined,
    })
  }

  function navigateHistory(direction: "back" | "forward"): boolean {
    snapshotViewport()
    const entry = direction === "back" ? history.back() : history.forward()
    if (!entry) return false
    pendingRestore = { scrollTop: entry.scrollTop, page: entry.page }
    setHistoryTick((n) => n + 1)
    setCurrentFile(entry.path)
    return true
  }

  function goBack(): boolean {
    return navigateHistory("back")
  }

  function goForward(): boolean {
    return navigateHistory("forward")
  }

  function zoomIn(): void {
    if (content()?.kind === "markdown") setDiagramZoom((z) => Math.min(2.5, Math.round((z + 0.25) * 100) / 100))
  }

  function zoomOut(): void {
    if (content()?.kind === "markdown") setDiagramZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))
  }

  const mouseNav = createMouseNavigator({
    isPaged: () => isPaged(),
    canZoom: () => content()?.kind === "markdown",
    onBack: goBack,
    onForward: goForward,
    onPrevPage: () => setPage((p) => Math.max(0, p - 1)),
    onNextPage: () => setPage((p) => p + 1),
    onZoomIn: zoomIn,
    onZoomOut: zoomOut,
  })

  onMount(() => {
    // SyntaxStyle is a native resource owned by the host scene.
    style = SyntaxStyle.fromStyles(
      {
        default: { fg: "#d4d4d4" },
        // code tokens
        keyword: { fg: "#ff7b72", bold: true },
        string: { fg: "#a5d6ff" },
        comment: { fg: "#8b949e", italic: true },
        number: { fg: "#79c0ff" },
        boolean: { fg: "#79c0ff" },
        constant: { fg: "#79c0ff" },
        function: { fg: "#d2a8ff" },
        "function.call": { fg: "#d2a8ff" },
        type: { fg: "#ffa657" },
        constructor: { fg: "#ffa657" },
        variable: { fg: "#d4d4d4" },
        "variable.member": { fg: "#79c0ff" },
        property: { fg: "#79c0ff" },
        operator: { fg: "#ff7b72" },
        punctuation: { fg: "#f0f6fc" },
        "punctuation.bracket": { fg: "#f0f6fc" },
        "punctuation.delimiter": { fg: "#c9d1d9" },
        // markdown tokens
        "markup.heading": { fg: "#58a6ff", bold: true },
        "markup.heading.1": { fg: "#58a6ff", bold: true, underline: true },
        "markup.heading.2": { fg: "#79c0ff", bold: true },
        "markup.heading.3": { fg: "#79c0ff", bold: true },
        bold: { fg: "#f0f6fc", bold: true },
        "markup.bold": { fg: "#f0f6fc", bold: true },
        "markup.strong": { fg: "#f0f6fc", bold: true },
        "markup.italic": { fg: "#f0f6fc", italic: true },
        "markup.list": { fg: "#ff7b72" },
        "markup.quote": { fg: "#8b949e", italic: true },
        "markup.raw": { fg: "#a5d6ff" },
        "markup.raw.block": { fg: "#a5d6ff" },
        "markup.link": { fg: "#58a6ff", underline: true },
        "markup.link.url": { fg: "#58a6ff", underline: true },
      },
      context.renderer.nativeScene,
    )
    const historyNav = { back: goBack, forward: goForward }
    saveActiveViewport = snapshotViewport
    activeHistoryNav = historyNav
    onCleanup(() => {
      if (saveActiveViewport === snapshotViewport) saveActiveViewport = undefined
      if (activeHistoryNav === historyNav) activeHistoryNav = undefined
      void context.renderer.idle().then(() => style?.destroy())
    })

    context.keymap.layer(() => ({
      mode: "global",
      priority: 20,
      commands: [
        { id: `${COMMAND_PREFIX}page.next`, title: "Next page", bind: "l", run: () => setPage((p) => p + 1) },
        { id: `${COMMAND_PREFIX}page.next.alt`, title: "Next page", bind: "n", run: () => setPage((p) => p + 1) },
        {
          id: `${COMMAND_PREFIX}page.prev`,
          title: "Previous page",
          bind: "h",
          run: () => setPage((p) => Math.max(0, p - 1)),
        },
        {
          id: `${COMMAND_PREFIX}page.prev.alt`,
          title: "Previous page",
          bind: "p",
          run: () => setPage((p) => Math.max(0, p - 1)),
        },
        {
          id: `${COMMAND_PREFIX}page.next.arrow`,
          title: "Next page / Forward",
          bind: "right",
          run: () => {
            if (isPaged()) setPage((p) => p + 1)
            else goForward()
          },
        },
        {
          id: `${COMMAND_PREFIX}page.prev.arrow`,
          title: "Previous page / Back",
          bind: "left",
          run: () => {
            if (isPaged()) setPage((p) => Math.max(0, p - 1))
            else goBack()
          },
        },
        {
          id: `${COMMAND_PREFIX}page.pgdn`,
          title: "Page down",
          bind: "pagedown",
          run: () => {
            if (isPaged()) setPage((p) => p + 1)
            else scrollbox?.scrollBy(1, "viewport")
          },
        },
        {
          id: `${COMMAND_PREFIX}page.pgup`,
          title: "Page up",
          bind: "pageup",
          run: () => {
            if (isPaged()) setPage((p) => Math.max(0, p - 1))
            else scrollbox?.scrollBy(-1, "viewport")
          },
        },
        {
          id: `${COMMAND_PREFIX}page.space`,
          title: "Page down",
          bind: "space",
          run: () => {
            if (isPaged()) setPage((p) => p + 1)
            else scrollbox?.scrollBy(1, "viewport")
          },
        },
        {
          id: `${COMMAND_PREFIX}page.shift.space`,
          title: "Page up",
          bind: "shift+space",
          run: () => {
            if (isPaged()) setPage((p) => Math.max(0, p - 1))
            else scrollbox?.scrollBy(-1, "viewport")
          },
        },
        { id: `${COMMAND_PREFIX}scroll.down`, bind: "j", run: () => scrollbox?.scrollBy(3) },
        { id: `${COMMAND_PREFIX}scroll.up`, bind: "k", run: () => scrollbox?.scrollBy(-3) },
        {
          id: `${COMMAND_PREFIX}scroll.down.arrow`,
          title: "Scroll down",
          bind: "down",
          run: () => {
            if (isPaged()) setPage((p) => p + 1)
            else scrollbox?.scrollBy(3)
          },
        },
        {
          id: `${COMMAND_PREFIX}scroll.up.arrow`,
          title: "Scroll up",
          bind: "up",
          run: () => {
            if (isPaged()) setPage((p) => Math.max(0, p - 1))
            else scrollbox?.scrollBy(-3)
          },
        },
        { id: `${COMMAND_PREFIX}scroll.top`, bind: "g", run: () => scrollbox?.scrollTo(0) },
        {
          id: `${COMMAND_PREFIX}scroll.bottom`,
          bind: "shift+g",
          run: () => scrollbox?.scrollBy(Number.MAX_SAFE_INTEGER),
        },
        { id: `${COMMAND_PREFIX}history.back`, title: "Back", bind: "b", run: () => void goBack() },
        { id: `${COMMAND_PREFIX}history.back.bs`, title: "Back", bind: "backspace", run: () => void goBack() },
        { id: `${COMMAND_PREFIX}history.back.bracket`, title: "Back", bind: "[", run: () => void goBack() },
        { id: `${COMMAND_PREFIX}history.back.alt`, title: "Back", bind: "alt+left", run: () => void goBack() },
        { id: `${COMMAND_PREFIX}history.back.super.bracket`, title: "Back", bind: "super+[", run: () => void goBack() },
        { id: `${COMMAND_PREFIX}history.back.super.arrow`, title: "Back", bind: "super+left", run: () => void goBack() },
        { id: `${COMMAND_PREFIX}history.back.vim`, title: "Back", bind: "ctrl+o", run: () => void goBack() },
        { id: `${COMMAND_PREFIX}history.forward`, title: "Forward", bind: "shift+b", run: () => void goForward() },
        { id: `${COMMAND_PREFIX}history.forward.bracket`, title: "Forward", bind: "]", run: () => void goForward() },
        { id: `${COMMAND_PREFIX}history.forward.alt`, title: "Forward", bind: "alt+right", run: () => void goForward() },
        {
          id: `${COMMAND_PREFIX}history.forward.super.bracket`,
          title: "Forward",
          bind: "super+]",
          run: () => void goForward(),
        },
        {
          id: `${COMMAND_PREFIX}history.forward.super.arrow`,
          title: "Forward",
          bind: "super+right",
          run: () => void goForward(),
        },
        { id: `${COMMAND_PREFIX}fullscreen`, title: "Toggle fullscreen", bind: "f", run: () => props.panel.toggleFullscreen() },
        {
          id: `${COMMAND_PREFIX}diagrams.raw`,
          title: "Toggle raw diagram source",
          bind: "r",
          run: () => {
            if (content()?.kind === "markdown") setRawDiagrams((value) => !value)
          },
        },
        { id: `${COMMAND_PREFIX}diagrams.zoom.in`, title: "Zoom diagrams in", bind: "+", run: zoomIn },
        { id: `${COMMAND_PREFIX}diagrams.zoom.in.eq`, title: "Zoom diagrams in", bind: "=", run: zoomIn },
        { id: `${COMMAND_PREFIX}diagrams.zoom.out`, title: "Zoom diagrams out", bind: "-", run: zoomOut },
        {
          id: `${COMMAND_PREFIX}diagrams.zoom.reset`,
          title: "Reset diagram zoom",
          bind: "0",
          run: () => {
            if (content()?.kind === "markdown") setDiagramZoom(1)
          },
        },
        {
          id: `${COMMAND_PREFIX}open`,
          title: "Open externally",
          bind: "o",
          run: () => {
            const file = currentFile()
            if (!file) return
            const command =
              process.platform === "darwin"
                ? ["open", file]
                : process.platform === "win32"
                  ? ["cmd", "/c", "start", "", file]
                  : ["xdg-open", file]
            Bun.spawn(command, { stdout: "ignore", stderr: "ignore" })
          },
        },
        { id: `${COMMAND_PREFIX}close`, title: "Close viewer", bind: "escape", run: () => props.panel.close() },
      ],
    }))
  })

  async function loadFile(file: string | undefined): Promise<void> {
    const seq = ++loadSeq
    const restore = pendingRestore
    pendingRestore = undefined
    if (!file) {
      setContent(undefined)
      setHandlerId("")
      setPageCount(0)
      setPageImage(undefined)
      setPageBusy(false)
      setFileLabel("")
      setStatus("error")
      setError("no file selected — use /view <path>")
      return
    }
    setFileLabel(path.basename(file))
    setStatus("loading")
    setContent(undefined)
    setError("")
    setPage(0)
    setPageCount(0)
    setPageImage(undefined)
    setPageBusy(false)
    setRawDiagrams(false)
    setDiagramZoom(1)
    setMarkdownEl(undefined)
    scrollbox?.scrollTo(0)
    try {
      const handler = pickHandler(file)
      setHandlerId(handler.id)
      // Cap decoded images (BMP/TIFF) at the terminal's pixel geometry so
      // sources never render larger than the panel can show; falls back
      // inside the handler to a fixed ~150dpi target when unknown.
      const resolution = context.renderer.resolution
      const longEdge = resolution ? Math.max(resolution.width, resolution.height) : undefined
      const loaded = await handler.load(file, longEdge ? { longEdge: Math.min(longEdge, 1400) } : undefined)
      if (seq !== loadSeq) return
      setContent(loaded)
      const count = loaded.kind === "pages" ? loaded.count : loaded.kind === "animation" ? loaded.frames.length : undefined
      if (count !== undefined) {
        setPageCount(count)
        if (restore?.page !== undefined && count > 0) {
          setPage(Math.min(Math.max(0, restore.page), count - 1))
        }
      }
      setStatus("ready")
      if (
        (loaded.kind === "markdown" || loaded.kind === "code") &&
        restore?.scrollTop !== undefined &&
        restore.scrollTop > 0
      ) {
        const targetTop = restore.scrollTop
        queueMicrotask(() => {
          if (seq === loadSeq) scrollbox?.scrollTo(targetTop)
        })
      }
    } catch (cause) {
      if (seq !== loadSeq) return
      setStatus("error")
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  // Reload immediately whenever currentFile() changes, including when the panel is already open.
  createEffect(() => {
    void loadFile(currentFile())
  })

  // Render pages lazily: pagePath may convert a whole page on first visit.
  createEffect(() => {
    const loaded = content()
    if (loaded?.kind === "pages") {
      const index = Math.min(Math.max(page(), 0), loaded.count - 1)
      setPageBusy(true)
      loaded
        .pagePath(index)
        .then((image) => {
          // ignore stale renders after rapid paging or file switch
          if (content() === loaded && page() === index) {
            setPageImage(image)
            setPageBusy(false)
          }
        })
        .catch((cause) => {
          if (content() !== loaded) return
          setStatus("error")
          setError(cause instanceof Error ? cause.message : String(cause))
        })
    } else if (loaded?.kind === "animation") {
      const index = Math.min(Math.max(page(), 0), loaded.frames.length - 1)
      setPageImage(loaded.frames[index]!.path)
    }
  })

  // Animated GIFs: the handler decoded every frame; advance on its own delays.
  createEffect(() => {
    const loaded = content()
    if (loaded?.kind !== "animation") return
    const delayMs = Math.max(
      20,
      (loaded.frames[Math.min(Math.max(page(), 0), loaded.frames.length - 1)]?.delayMs) ?? 100,
    )
    const timer = setTimeout(() => {
      setPage((pageValue) => (pageValue + 1) % loaded.frames.length)
    }, delayMs)
    onCleanup(() => clearTimeout(timer))
  })

  const isPaged = (): boolean => {
    const kind = content()?.kind
    return kind === "pages" || kind === "animation"
  }

  const markdownRenderBlock = createMemo(() => {
    if (rawDiagrams()) return undefined
    const loaded = content()
    const images: ReadonlyMap<string, InlineMarkdownImage> | undefined =
      loaded?.kind === "markdown" ? loaded.images : undefined
    const hasInlineSvg = loaded?.kind === "markdown" && markdownHasInlineSvgHtml(loaded.content)
    const needsNonCodeBlocks = Boolean((images && images.size > 0) || hasInlineSvg)

    const panelWidth = props.panel.width
    const zoom = diagramZoom()
    const themeMode = context.themeMode === "light" ? "light" : "dark"
    const renderer = context.renderer
    const hasResolution = Boolean(
      renderer.resolution && renderer.resolution.width > 0 && renderer.resolution.height > 0,
    )
    const protocol = resolveImageRenderProtocol("auto", renderer.capabilities, hasResolution)
    const supportsPixelImages = protocol !== "blocks"
    const background = themeMode === "light" ? "#ffffff" : "#11161d"
    const mutedFg = themeMode === "light" ? "#57606a" : "#8b949e"

    // Works across both @opentui/core 0.9+ (renderBlock: block.kind)
    // and 0.6.x (renderNode: token.type).
    const renderBlock = (
      block: { kind?: string; type?: string; lang?: string; text?: string; raw?: string },
      blockCtx?: { defaultRender?: () => Renderable | null },
    ): Renderable | undefined => {
      const kind = block.kind ?? block.type

      if (kind === "code") {
        const lang = (block.lang ?? "").trim().split(/\s+/)[0]?.toLowerCase()
        if (!lang || !isDiagramLanguage(lang)) return undefined
        const source = block.text ?? ""
        if (!source.trim()) return undefined

        if (supportsPixelImages) {
          const rendered = renderDiagramToSvg(lang, source, themeMode)
          if (rendered) {
            const png = renderSvgToPngSync(rendered.svg, { maxWidth: 2400, background })
            if (png) {
              const size = computeDiagramCellSize({
                svgWidth: rendered.width,
                svgHeight: rendered.height,
                panelWidth,
                terminalWidth: renderer.terminalWidth,
                terminalHeight: renderer.terminalHeight,
                resolution: renderer.resolution,
                zoom,
              })
              return new ImageRenderable(renderer, {
                source: png.path,
                fit: "fit",
                protocol: "auto",
                flexShrink: 0,
                width: size.width,
                height: size.height,
                marginTop: 1,
                marginBottom: 1,
              })
            }
          }
        }

        const ascii = renderDiagramAscii(lang, source)
        if (ascii) {
          return new TextRenderable(renderer, {
            content: ascii,
            fg: themeMode === "light" ? "#1f2328" : "#d4d4d4",
            flexShrink: 0,
            wrapMode: "none",
            marginTop: 1,
            marginBottom: 1,
          })
        }
        return undefined
      }

      if (kind !== "paragraph" && kind !== "html") return undefined
      const raw = block.raw ?? ""
      if (!raw) return undefined

      // Raw inline <svg>...</svg> HTML block
      if (kind === "html" && /<svg\b/i.test(raw) && supportsPixelImages) {
        const rendered = renderDiagramToSvg("svg", raw, themeMode)
        if (rendered) {
          const png = renderSvgToPngSync(rendered.svg, { maxWidth: 2400, background })
          if (png) {
            const size = computeDiagramCellSize({
              svgWidth: rendered.width,
              svgHeight: rendered.height,
              panelWidth,
              terminalWidth: renderer.terminalWidth,
              terminalHeight: renderer.terminalHeight,
              resolution: renderer.resolution,
              zoom,
            })
            return new ImageRenderable(renderer, {
              source: png.path,
              fit: "fit",
              protocol: "auto",
              flexShrink: 0,
              width: size.width,
              height: size.height,
              marginTop: 1,
              marginBottom: 1,
            })
          }
        }
      }

      if (!images || images.size === 0) return undefined
      const extracted = extractMarkdownImages(raw)
      if (extracted.length === 0) return undefined

      const matched = extracted
        .map((item) => ({ item, resolved: images.get(item.src) }))
        .filter((entry): entry is { item: (typeof extracted)[number]; resolved: InlineMarkdownImage } =>
          Boolean(entry.resolved),
        )
      if (matched.length === 0) return undefined

      const imageNodes: Renderable[] = []
      for (const { item, resolved } of matched) {
        if (supportsPixelImages) {
          const size = computeInlineImageCellSize({
            imageWidth: resolved.width,
            imageHeight: resolved.height,
            panelWidth,
            terminalWidth: renderer.terminalWidth,
            terminalHeight: renderer.terminalHeight,
            resolution: renderer.resolution,
            htmlWidth: item.htmlWidth,
            zoom,
          })
          imageNodes.push(
            new ImageRenderable(renderer, {
              source: resolved.path,
              fit: "fit",
              protocol: "auto",
              flexShrink: 0,
              width: size.width,
              height: size.height,
              marginTop: 1,
              marginBottom: item.alt ? 0 : 1,
            }),
          )
          if (item.alt) {
            imageNodes.push(
              new TextRenderable(renderer, {
                content: item.alt,
                fg: mutedFg,
                flexShrink: 0,
                marginBottom: 1,
              }),
            )
          }
        } else {
          const filename = path.basename(resolved.originalPath)
          const label = item.alt ? `[image: ${item.alt} — ${filename}]` : `[image: ${filename}]`
          imageNodes.push(
            new TextRenderable(renderer, {
              content: label,
              fg: mutedFg,
              flexShrink: 0,
              marginTop: 1,
              marginBottom: 1,
            }),
          )
        }
      }

      const imageOnly = matched.length === extracted.length && isImageOnlyBlock(raw, extracted)
      if (imageOnly) {
        if (imageNodes.length === 1) return imageNodes[0]
        const container = new BoxRenderable(renderer, { flexDirection: "column", flexShrink: 0 })
        for (const node of imageNodes) container.add(node)
        return container
      }

      // Mixed prose + inline image(s): preserve native prose renderable above the images.
      const base = blockCtx?.defaultRender?.()
      const container = new BoxRenderable(renderer, { flexDirection: "column", flexShrink: 0 })
      if (base) container.add(base)
      for (const node of imageNodes) container.add(node)
      return container
    }

    if (!needsNonCodeBlocks) {
      ;(renderBlock as { codeBlockOnly?: boolean }).codeBlockOnly = true
    }
    return renderBlock
  })

  // Attach renderBlock (@opentui/core 0.9+) / renderNode (0.6.x) reactively.
  createEffect(() => {
    const target = markdownEl() as { renderBlock?: unknown; renderNode?: unknown } | undefined
    if (!target) return
    const fn = markdownRenderBlock()
    if ("renderBlock" in target) target.renderBlock = fn
    if ("renderNode" in target) target.renderNode = fn
  })

  const pageInfo = () => {
    const loaded = content()
    if (loaded?.kind === "pages") return `${Math.min(page(), loaded.count - 1) + 1}/${loaded.count}`
    if (loaded?.kind === "animation") return `${Math.min(page(), loaded.frames.length - 1) + 1}/${loaded.frames.length}`
    return undefined
  }

  return (
    <box
      flexDirection="column"
      width="100%"
      height="100%"
      onMouseDown={(event) => {
        if (mouseNav.handleMouseDown(event)) {
          event.stopPropagation()
          event.preventDefault()
        }
      }}
      onMouseScroll={(event) => {
        if (mouseNav.handleScroll(event)) {
          event.stopPropagation()
          event.preventDefault()
        }
      }}
    >
      <box flexGrow={1} flexDirection="column">
        <Switch>
          <Match when={status() === "loading"}>
            <box justifyContent="center" alignItems="center" flexGrow={1}>
              <text fg="#8b949e">{handlerId() === "office" ? "converting with LibreOffice…" : "loading…"}</text>
            </box>
          </Match>
          <Match when={status() === "error"}>
            <box justifyContent="center" alignItems="center" flexGrow={1} flexDirection="column" gap={1}>
              <text fg="#ff7b72">{fileLabel()}</text>
              <text fg="#8b949e">{error()}</text>
            </box>
          </Match>
          <Match when={content()?.kind === "image"}>
            <image
              source={(content() as { kind: "image"; path: string }).path}
              fit="fit"
              protocol="auto"
              style={{ width: "100%", height: "100%" }}
            />
          </Match>
          <Match when={content()?.kind === "pages" || content()?.kind === "animation"}>
            <Show
              when={pageImage()}
              fallback={
                <box justifyContent="center" alignItems="center" flexGrow={1}>
                  <text fg="#8b949e">{pageBusy() ? "rendering page…" : ""}</text>
                </box>
              }
            >
              <image
                source={pageImage()}
                fit="fit"
                protocol="auto"
                style={{ width: "100%", height: "100%" }}
              />
            </Show>
          </Match>
          <Match when={content()?.kind === "markdown"}>
            <scrollbox ref={scrollbox} width="100%" height="100%">
              <markdown
                ref={setMarkdownEl}
                content={(content() as { kind: "markdown"; content: string }).content}
                syntaxStyle={style!}
                conceal
                paddingLeft={2}
                paddingRight={2}
              />
            </scrollbox>
          </Match>
          <Match when={content()?.kind === "code"}>
            <scrollbox ref={scrollbox} width="100%" height="100%">
              <code
                content={(content() as { kind: "code"; content: string }).content}
                filetype={(content() as { kind: "code"; filetype?: string }).filetype}
                syntaxStyle={style!}
              />
            </scrollbox>
          </Match>
        </Switch>
      </box>
      <box flexDirection="row" gap={2} paddingLeft={1}>
        <Show when={canGoBack() || canGoForward()}>
          <box flexDirection="row" gap={1}>
            <text
              fg={canGoBack() ? "#58a6ff" : "#484f58"}
              selectable={false}
              onMouseUp={(event) => {
                if (event.button === 0 && canGoBack()) {
                  event.stopPropagation()
                  goBack()
                }
              }}
            >
              {"[←]"}
            </text>
            <text
              fg={canGoForward() ? "#58a6ff" : "#484f58"}
              selectable={false}
              onMouseUp={(event) => {
                if (event.button === 0 && canGoForward()) {
                  event.stopPropagation()
                  goForward()
                }
              }}
            >
              {"[→]"}
            </text>
          </box>
        </Show>
        <text fg="#8b949e">{fileLabel()}</text>
        <Show when={handlerId()}>
          <text fg="#58a6ff">{handlerId()}</text>
        </Show>
        <Show when={pageInfo()}>
          <text fg="#f0f6fc">{pageInfo()}</text>
        </Show>
        <text fg="#484f58">
          {content()?.kind === "markdown"
            ? `${canGoBack() || canGoForward() ? "b/[/] hist · " : ""}↑↓/j-k scroll · pgup/dn · +/- zoom · r ${rawDiagrams() ? "rich" : "raw"} · f full · o open · esc close`
            : `${canGoBack() || canGoForward() ? "b/[/] hist · " : ""}←→ page · ↑↓/j-k scroll · pgup/dn · f full · o open · esc close`}
        </text>
      </box>
    </box>
  )
}
