import { readFile } from "node:fs/promises"
import { ensureDiagramRendererReady, renderMermaidToSvg, renderSvgToPngSync } from "../lib/diagram"
import type { ViewerHandler } from "./types"

const EXTENSIONS = ["mmd", "mermaid"] as const

export const mermaidHandler: ViewerHandler = {
  id: "mermaid",
  extensions: EXTENSIONS,
  async load(file, target) {
    const source = await readFile(file, "utf8")
    await ensureDiagramRendererReady()
    try {
      const rendered = renderMermaidToSvg(source, "dark")
      const png = renderSvgToPngSync(rendered.svg, {
        maxWidth: Math.max(1600, target?.longEdge ?? 2400),
        background: "#11161d",
      })
      if (png) return { kind: "image", path: png.path }
    } catch {
      // Unsupported Mermaid diagram type or syntax error: fall back to source view.
    }
    return { kind: "code", content: source, filetype: "mermaid" }
  },
}
