import { readFile } from "node:fs/promises"
import { ensureDiagramRendererReady, markdownHasDiagrams } from "../lib/diagram"
import { markdownHasInlineSvgHtml, prepareMarkdownImages } from "../lib/markdown-images"
import type { ViewerHandler } from "./types"

const EXTENSIONS = ["md", "markdown", "mdx"] as const

export const markdownHandler: ViewerHandler = {
  id: "markdown",
  extensions: EXTENSIONS,
  async load(path, target) {
    const content = await readFile(path, "utf8")
    const needsResvg = markdownHasDiagrams(content) || markdownHasInlineSvgHtml(content)
    const [, images] = await Promise.all([
      needsResvg ? ensureDiagramRendererReady() : Promise.resolve(),
      prepareMarkdownImages(content, path, target?.longEdge),
    ])
    return { kind: "markdown", content, images: images.size > 0 ? images : undefined }
  },
}
