import { readFile, stat } from "node:fs/promises"
import * as mupdf from "mupdf"
import { GifReader } from "omggif"
import { cachedFile, cacheDir, fileKey, pruneCache, writeCacheFile } from "../lib/cache"
import type { ViewContent, ViewerHandler } from "./types"

/** Formats OpenTUI's image pipeline can render from the file directly. PNG/WebP
 * proven stable; JPEG is NOT: pass-through (in contrast to BMP/TIFF) decodes
 * via mupdf instead — image renderables have stalled the TUI on some
 * JPEGs (300-DPI Photoshop metadata observed) and mupdf's decode is safe. */
const NATIVE = new Set(["png", "webp"])

/** Default pixel cap for the longest image edge when no target is given (~150dpi letter). */
const FALLBACK_LONG_EDGE = 1400
/** Safety cap so a pathological GIF can't stall the panel. */
const MAX_GIF_FRAMES = 240
/** GIFs commonly declare tiny delays; terminals playing faster than this strobe. */
const MIN_FRAME_DELAY_MS = 20

/**
 * BMP/TIFF decode fine in mupdf but terminals can't display them as-is —
 * convert to PNG once (capped at the panel's render target) and cache, same
 * pattern as the office → PDF pipeline. GIFs decode to per-frame PNGs via
 * omggif (mupdf has no frame API; OpenTUI's image component is static-only).
 * HEIC is not handled at all (mupdf can't decode it either; use `o` external open).
 */
const EXTENSIONS = [...NATIVE, "gif", "jpg", "jpeg", "bmp", "tif", "tiff"] as const

export const imageHandler: ViewerHandler = {
  id: "image",
  extensions: EXTENSIONS,
  async load(path, target) {
    const ext = path.split(".").pop()?.toLowerCase()
    if (ext !== undefined && NATIVE.has(ext)) return { kind: "image", path }
    const longEdge = target?.longEdge ?? FALLBACK_LONG_EDGE
    if (ext === "gif") return await gifFrames(path)
    return { kind: "image", path: (await decodeImageToPng(path, longEdge)).path }
  },
}

async function fileExists(file: string): Promise<boolean> {
  return await stat(file).then((info) => info.isFile(), () => false)
}

function frameFile(dir: string, index: number): string {
  return `${dir}/frame-${String(index + 1).padStart(4, "0")}.png`
}

/** Reads PNG width/height directly from the 24-byte IHDR header. */
export function readPngDimensions(buf: Uint8Array): { width: number; height: number } | null {
  if (
    buf.byteLength < 24 ||
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47
  ) {
    return null
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const width = view.getUint32(16, false)
  const height = view.getUint32(20, false)
  return width > 0 && height > 0 ? { width, height } : null
}

/**
 * Decodes JPEG/BMP/TIFF via mupdf into a cached PNG (capped at `longEdge`),
 * returning the cached PNG path and pixel dimensions.
 */
export async function decodeImageToPng(
  file: string,
  longEdge = FALLBACK_LONG_EDGE,
): Promise<{ path: string; width: number; height: number }> {
  const key = await fileKey(file)
  const cached = await cachedFile(key, "decoded.png")
  if (cached) {
    const dims = readPngDimensions(new Uint8Array(await readFile(cached)))
    if (dims) return { path: cached, ...dims }
  }
  void pruneCache()

  const image = new mupdf.Image(await readFile(file))
  try {
    const pixmap = image.toPixmap()
    try {
      const naturalW = pixmap.getWidth()
      const naturalH = pixmap.getHeight()
      const natural = Math.max(naturalW, naturalH) || longEdge
      const width = natural > longEdge ? Math.max(1, Math.round((naturalW * longEdge) / natural)) : naturalW
      const height = natural > longEdge ? Math.max(1, Math.round((naturalH * longEdge) / natural)) : naturalH
      const data = natural > longEdge ? await renderScaledPng(image, width, height) : pixmap.asPNG()
      const outPath = await writeCacheFile(key, "decoded.png", data)
      return { path: outPath, width, height }
    } finally {
      pixmap.destroy()
    }
  } finally {
    image.destroy()
  }
}

/** Decodes frame 0 of a GIF into a cached PNG for static inline previews. */
export async function decodeGifFirstFrame(
  file: string,
): Promise<{ path: string; width: number; height: number }> {
  const key = await fileKey(file)
  const cached = await cachedFile(key, "frame-0001.png")
  if (cached) {
    const dims = readPngDimensions(new Uint8Array(await readFile(cached)))
    if (dims) return { path: cached, ...dims }
  }
  void pruneCache()
  const reader = new GifReader(new Uint8Array(await readFile(file)))
  if (reader.numFrames() === 0) throw new Error("GIF has no frames")
  const { width, height } = reader
  const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, width, height], true)
  try {
    const pixels = new Uint8ClampedArray(width * height * 4)
    reader.decodeAndBlitFrameRGBA(0, pixels)
    pixmap.getPixels().set(pixels)
    const outPath = await writeCacheFile(key, "frame-0001.png", pixmap.asPNG())
    return { path: outPath, width, height }
  } finally {
    pixmap.destroy()
  }
}

/**
 * Renders the image at the exact target size. Image unit space is 1×1, so the
 * draw matrix maps it (stretched) onto the target pixmap — the aspect is
 * preserved by computing target dimensions from the source's.
 */
async function renderScaledPng(image: mupdf.Image, width: number, height: number): Promise<Uint8Array> {
  const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, width, height], true)
  try {
    const device = new mupdf.DrawDevice(mupdf.Matrix.identity, pixmap)
    try {
      device.fillImage(image, mupdf.Matrix.scale(width, height), 1)
      device.close()
    } finally {
      device.destroy()
    }
    return pixmap.asPNG()
  } finally {
    pixmap.destroy()
  }
}

async function gifFrames(file: string): Promise<ViewContent> {
  const key = await fileKey(file)
  const meta = await cachedFile(key, "frames.json")
  const dir = await cacheDir(key)
  if (meta) {
    try {
      const delays = JSON.parse(await readFile(meta, "utf8")) as number[]
      const frames = await frameContent(dir, delays, true)
      if (frames) return frames
    } catch {
      // unreadable cache redo below
    }
  }

  const reader = new GifReader(new Uint8Array(await readFile(file)))
  void pruneCache()
  const count = Math.min(reader.numFrames(), MAX_GIF_FRAMES)
  if (count === 0) throw new Error("GIF has no frames")

  const { width, height } = reader
  // asPNG() copies, so one reused pixmap serves the whole decode loop.
  const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, width, height], true)
  const delays: number[] = []
  try {
    for (let index = 0; index < count; index++) {
      const pixels = new Uint8ClampedArray(width * height * 4)
      // decodeAndBlit composites the frame (handling disposal) into raw RGBA.
      reader.decodeAndBlitFrameRGBA(index, pixels)
      pixmap.getPixels().set(pixels)
      // omggif reports display time in hundredths of a second (the GIF spec unit).
      delays.push(Math.max(MIN_FRAME_DELAY_MS, reader.frameInfo(index).delay * 10))
      await writeCacheFile(key, `frame-${String(index + 1).padStart(4, "0")}.png`, pixmap.asPNG())
    }
  } finally {
    pixmap.destroy()
  }

  if (count === 1) return { kind: "image", path: frameFile(dir, 0) }
  await writeCacheFile(key, "frames.json", new TextEncoder().encode(JSON.stringify(delays)))
  const frames = await frameContent(dir, delays, false)
  if (!frames) throw new Error("failed to build decoded GIF frame list")
  return frames
}

async function frameContent(
  dir: string,
  delays: readonly number[],
  verifyFiles: boolean,
): Promise<{ kind: "animation"; frames: { path: string; delayMs: number }[] } | undefined> {
  const frames = []
  for (let index = 0; index < delays.length; index++) {
    const file = frameFile(dir, index)
    if (verifyFiles && !(await fileExists(file))) return undefined // partial cache — decode again
    frames.push({ path: file, delayMs: delays[index]! })
  }
  if (delays.length <= 1) return undefined // single-frame GIFs render as plain images
  return { kind: "animation", frames }
}
