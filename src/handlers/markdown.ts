import { readFile } from "node:fs/promises"
import { ensureDiagramRendererReady, markdownHasDiagrams } from "../lib/diagram"
import type { ViewerHandler } from "./types"

const EXTENSIONS = ["md", "markdown", "mdx"] as const

export const markdownHandler: ViewerHandler = {
  id: "markdown",
  extensions: EXTENSIONS,
  async load(path) {
    const content = await readFile(path, "utf8")
    if (markdownHasDiagrams(content)) {
      await ensureDiagramRendererReady()
    }
    return { kind: "markdown", content }
  },
}
