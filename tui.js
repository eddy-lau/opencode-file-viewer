// @bun
// src/tui.tsx
import { createTextNode as _$createTextNode } from "@opentui/solid";
import { use as _$use } from "@opentui/solid";
import { effect as _$effect } from "@opentui/solid";
import { insertNode as _$insertNode } from "@opentui/solid";
import { insert as _$insert } from "@opentui/solid";
import { memo as _$memo } from "@opentui/solid";
import { setProp as _$setProp } from "@opentui/solid";
import { createElement as _$createElement } from "@opentui/solid";
import { createComponent as _$createComponent } from "@opentui/solid";
import { readdir as readdir2, stat as stat6 } from "fs/promises";
import os4 from "os";
import path8 from "path";
import { Plugin, usePlugin } from "@opencode/plugin/tui";
import { BoxRenderable, ImageRenderable, SyntaxStyle, TextRenderable, resolveImageRenderProtocol } from "@opentui/core";
import { Match, Show, Switch, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";

// src/handlers/code.ts
import { readFile, stat } from "fs/promises";

// src/lib/binary.ts
var CHUNK = 4096;
function looksBinary(buf) {
  const view = buf.subarray(0, CHUNK);
  let suspicious = 0;
  for (const byte of view) {
    if (byte === 0)
      return true;
    if (byte < 7 || byte > 13 && byte < 32)
      suspicious++;
  }
  return suspicious / view.length > 0.1;
}

// src/handlers/code.ts
var FILETYPES = {
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascriptreact",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "typescriptreact",
  md: "markdown",
  zig: "zig",
  py: "python",
  rs: "rust",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hh: "cpp",
  hxx: "cpp",
  go: "go",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  swift: "swift",
  m: "objc",
  mm: "objc",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml"
};
function hexdump(buf, limit = 4096) {
  const view = buf.subarray(0, limit);
  const rows = [];
  for (let offset = 0;offset < view.length; offset += 16) {
    const slice = view.subarray(offset, offset + 16);
    const hex = Array.from(slice, (b) => b.toString(16).padStart(2, "0")).join(" ");
    const ascii = Array.from(slice, (b) => b >= 32 && b < 127 ? String.fromCharCode(b) : ".").join("");
    rows.push(offset.toString(16).padStart(8, "0") + "  " + hex.padEnd(47) + "  " + ascii);
  }
  if (buf.length > limit)
    rows.push(`\u2026 (${buf.length - limit} more bytes \u2014 press o to open externally)`);
  return rows.join(`
`);
}
var codeHandler = {
  id: "code",
  extensions: [],
  async load(path) {
    const info = await stat(path);
    if (info.isDirectory())
      throw new Error("not a file");
    const buf = await readFile(path);
    if (looksBinary(buf)) {
      return { kind: "code", content: hexdump(buf) };
    }
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    return { kind: "code", content: buf.toString("utf8"), filetype: FILETYPES[ext] };
  }
};

// src/handlers/data.ts
import { readFile as readFile2 } from "fs/promises";
var EXTENSIONS = ["csv", "tsv", "json"];
var MAX_CELL = 60;
function parseDelimited(text, delimiter) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0;i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(cell);
      cell = "";
    } else if (char === `
`) {
      row.push(cell.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell.replace(/\r$/, ""));
    rows.push(row);
  }
  return rows;
}
function formatTable(rows) {
  if (rows.length === 0)
    return "(empty)";
  const width = Math.max(...rows.map((row) => row.length));
  const columnWidths = Array.from({ length: width }, (_, column) => Math.min(MAX_CELL, Math.max(...rows.map((row) => (row[column] ?? "").slice(0, MAX_CELL).length))));
  const lines = rows.map((row, index) => {
    const line = columnWidths.map((w, column) => (row[column] ?? "").slice(0, MAX_CELL).padEnd(w)).join("  |  ");
    return index === 0 ? line + `
` + columnWidths.map((w) => "-".repeat(w)).join("--|---") : line;
  });
  return lines.join(`
`);
}
var dataHandler = {
  id: "data",
  extensions: EXTENSIONS,
  async load(path) {
    const text = await readFile2(path, "utf8");
    const ext = path.split(".").pop()?.toLowerCase();
    if (ext === "json") {
      try {
        return { kind: "code", content: JSON.stringify(JSON.parse(text), null, 2), filetype: "json" };
      } catch {
        return { kind: "code", content: text };
      }
    }
    const delimiter = ext === "tsv" ? "\t" : ",";
    return { kind: "code", content: formatTable(parseDelimited(text, delimiter)) };
  }
};

// src/handlers/document.ts
import { readFile as readFile3, stat as stat3 } from "fs/promises";
import * as mupdf from "mupdf";

// src/lib/cache.ts
import { createHash } from "crypto";
import { mkdir, readdir, rm, stat as stat2, writeFile } from "fs/promises";
import os from "os";
import path from "path";
var ROOT = path.join(os.tmpdir(), "opencode-file-viewer");
async function fileKey(file) {
  const info = await stat2(file);
  const hash = createHash("sha1").update(path.resolve(file)).update(String(info.mtimeMs)).update(String(info.size));
  return hash.digest("hex").slice(0, 16);
}
async function cacheDir(key) {
  const dir = path.join(ROOT, key);
  await mkdir(dir, { recursive: true });
  return dir;
}
async function cachedFile(key, name) {
  const file = path.join(ROOT, key, name);
  try {
    await stat2(file);
    return file;
  } catch {
    return;
  }
}
async function writeCacheFile(key, name, data) {
  const dir = await cacheDir(key);
  const file = path.join(dir, name);
  await writeFile(file, data);
  return file;
}
async function pruneCache(maxAgeMs = 7 * 24 * 60 * 60 * 1000) {
  try {
    const now = Date.now();
    for (const entry of await readdir(ROOT)) {
      const dir = path.join(ROOT, entry);
      const info = await stat2(dir).catch(() => {
        return;
      });
      if (info?.isDirectory() && now - info.mtimeMs > maxAgeMs)
        await rm(dir, { recursive: true, force: true });
    }
  } catch {}
}

// src/handlers/document.ts
var EXTENSIONS2 = ["pdf", "epub", "cbz"];
var MAGIC = {
  pdf: "application/pdf",
  epub: "application/epub+zip",
  cbz: "application/vnd.comicbook+zip"
};
var TARGET_LONG_EDGE = 1400;
async function renderPage(file, key, index) {
  const name = `page-${index + 1}.png`;
  const cached = await cachedFile(key, name);
  if (cached)
    return cached;
  const doc = mupdf.Document.openDocument(await readFile3(file), magicFor(file));
  try {
    const page = doc.loadPage(index);
    try {
      const [x0, y0, x1, y1] = page.getBounds();
      const longEdge = Math.max(x1 - x0, y1 - y0) || 612;
      const scale = TARGET_LONG_EDGE / longEdge;
      const pixmap = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true);
      try {
        return await writeCacheFile(key, name, pixmap.asPNG());
      } finally {
        pixmap.destroy();
      }
    } finally {
      page.destroy();
    }
  } finally {
    doc.destroy();
  }
}
function magicFor(file) {
  const ext = extension(file);
  return MAGIC[ext] ?? MAGIC.pdf;
}
function extension(file) {
  return file.split(".").pop()?.toLowerCase() ?? "";
}
var documentHandler = {
  id: "document",
  extensions: EXTENSIONS2,
  async load(path) {
    const key = await fileKey(path);
    pruneCache();
    await stat3(path);
    const probe = mupdf.Document.openDocument(await readFile3(path), magicFor(path));
    const count = probe.countPages();
    probe.destroy();
    return {
      kind: "pages",
      count,
      pagePath: (index) => renderPage(path, key, index)
    };
  }
};

// src/handlers/image.ts
import { readFile as readFile4, stat as stat4 } from "fs/promises";
import * as mupdf2 from "mupdf";
import { GifReader } from "omggif";
var NATIVE = new Set(["png", "webp"]);
var FALLBACK_LONG_EDGE = 1400;
var MAX_GIF_FRAMES = 240;
var MIN_FRAME_DELAY_MS = 20;
var EXTENSIONS3 = [...NATIVE, "gif", "jpg", "jpeg", "bmp", "tif", "tiff"];
var imageHandler = {
  id: "image",
  extensions: EXTENSIONS3,
  async load(path, target) {
    const ext = path.split(".").pop()?.toLowerCase();
    if (ext !== undefined && NATIVE.has(ext))
      return { kind: "image", path };
    const longEdge = target?.longEdge ?? FALLBACK_LONG_EDGE;
    if (ext === "gif")
      return await gifFrames(path);
    return { kind: "image", path: (await decodeImageToPng(path, longEdge)).path };
  }
};
async function fileExists(file) {
  return await stat4(file).then((info) => info.isFile(), () => false);
}
function frameFile(dir, index) {
  return `${dir}/frame-${String(index + 1).padStart(4, "0")}.png`;
}
function readPngDimensions(buf) {
  if (buf.byteLength < 24 || buf[0] !== 137 || buf[1] !== 80 || buf[2] !== 78 || buf[3] !== 71) {
    return null;
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  return width > 0 && height > 0 ? { width, height } : null;
}
async function decodeImageToPng(file, longEdge = FALLBACK_LONG_EDGE) {
  const key = await fileKey(file);
  const cached = await cachedFile(key, "decoded.png");
  if (cached) {
    const dims = readPngDimensions(new Uint8Array(await readFile4(cached)));
    if (dims)
      return { path: cached, ...dims };
  }
  pruneCache();
  const image = new mupdf2.Image(await readFile4(file));
  try {
    const pixmap = image.toPixmap();
    try {
      const naturalW = pixmap.getWidth();
      const naturalH = pixmap.getHeight();
      const natural = Math.max(naturalW, naturalH) || longEdge;
      const width = natural > longEdge ? Math.max(1, Math.round(naturalW * longEdge / natural)) : naturalW;
      const height = natural > longEdge ? Math.max(1, Math.round(naturalH * longEdge / natural)) : naturalH;
      const data = natural > longEdge ? await renderScaledPng(image, width, height) : pixmap.asPNG();
      const outPath = await writeCacheFile(key, "decoded.png", data);
      return { path: outPath, width, height };
    } finally {
      pixmap.destroy();
    }
  } finally {
    image.destroy();
  }
}
async function decodeGifFirstFrame(file) {
  const key = await fileKey(file);
  const cached = await cachedFile(key, "frame-0001.png");
  if (cached) {
    const dims = readPngDimensions(new Uint8Array(await readFile4(cached)));
    if (dims)
      return { path: cached, ...dims };
  }
  pruneCache();
  const reader = new GifReader(new Uint8Array(await readFile4(file)));
  if (reader.numFrames() === 0)
    throw new Error("GIF has no frames");
  const { width, height } = reader;
  const pixmap = new mupdf2.Pixmap(mupdf2.ColorSpace.DeviceRGB, [0, 0, width, height], true);
  try {
    const pixels = new Uint8ClampedArray(width * height * 4);
    reader.decodeAndBlitFrameRGBA(0, pixels);
    pixmap.getPixels().set(pixels);
    const outPath = await writeCacheFile(key, "frame-0001.png", pixmap.asPNG());
    return { path: outPath, width, height };
  } finally {
    pixmap.destroy();
  }
}
async function renderScaledPng(image, width, height) {
  const pixmap = new mupdf2.Pixmap(mupdf2.ColorSpace.DeviceRGB, [0, 0, width, height], true);
  try {
    const device = new mupdf2.DrawDevice(mupdf2.Matrix.identity, pixmap);
    try {
      device.fillImage(image, mupdf2.Matrix.scale(width, height), 1);
      device.close();
    } finally {
      device.destroy();
    }
    return pixmap.asPNG();
  } finally {
    pixmap.destroy();
  }
}
async function gifFrames(file) {
  const key = await fileKey(file);
  const meta = await cachedFile(key, "frames.json");
  const dir = await cacheDir(key);
  if (meta) {
    try {
      const delays = JSON.parse(await readFile4(meta, "utf8"));
      const frames = await frameContent(dir, delays, true);
      if (frames)
        return frames;
    } catch {}
  }
  const reader = new GifReader(new Uint8Array(await readFile4(file)));
  pruneCache();
  const count = Math.min(reader.numFrames(), MAX_GIF_FRAMES);
  if (count === 0)
    throw new Error("GIF has no frames");
  const { width, height } = reader;
  const pixmap = new mupdf2.Pixmap(mupdf2.ColorSpace.DeviceRGB, [0, 0, width, height], true);
  const delays = [];
  try {
    for (let index = 0;index < count; index++) {
      const pixels = new Uint8ClampedArray(width * height * 4);
      reader.decodeAndBlitFrameRGBA(index, pixels);
      pixmap.getPixels().set(pixels);
      delays.push(Math.max(MIN_FRAME_DELAY_MS, reader.frameInfo(index).delay * 10));
      await writeCacheFile(key, `frame-${String(index + 1).padStart(4, "0")}.png`, pixmap.asPNG());
    }
  } finally {
    pixmap.destroy();
  }
  if (count === 1)
    return { kind: "image", path: frameFile(dir, 0) };
  await writeCacheFile(key, "frames.json", new TextEncoder().encode(JSON.stringify(delays)));
  const frames = await frameContent(dir, delays, false);
  if (!frames)
    throw new Error("failed to build decoded GIF frame list");
  return frames;
}
async function frameContent(dir, delays, verifyFiles) {
  const frames = [];
  for (let index = 0;index < delays.length; index++) {
    const file = frameFile(dir, index);
    if (verifyFiles && !await fileExists(file))
      return;
    frames.push({ path: file, delayMs: delays[index] });
  }
  if (delays.length <= 1)
    return;
  return { kind: "animation", frames };
}

// src/handlers/markdown.ts
import { readFile as readFile6 } from "fs/promises";

// src/lib/diagram.ts
import { createHash as createHash2 } from "crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "fs";
import os2 from "os";
import path2 from "path";
import { fileURLToPath } from "url";
import { Resvg, initWasm } from "@resvg/resvg-wasm";
import { renderMermaidASCII, renderMermaidSVG } from "beautiful-mermaid";
var DIAGRAM_LANGUAGES = ["mermaid", "mmd", "svg", "dot", "graphviz", "d2"];
var DIAGRAM_CACHE_DIR = path2.join(os2.tmpdir(), "opencode-file-viewer", "diagrams");
var FENCE_DIAGRAM_RE = /(?:^|\n)[ \t]*`{3,}[ \t]*(?:mermaid|mmd|svg|dot|graphviz|d2)\b/i;
var CJK_RE = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff]/;
var DARK_THEME = {
  bg: "#11161d",
  fg: "#f0f6fc",
  line: "#9da7b3",
  accent: "#58a6ff",
  muted: "#b1bac4",
  surface: "#1c232d",
  border: "#485463",
  font: "Arial",
  padding: 20
};
var LIGHT_THEME = {
  bg: "#ffffff",
  fg: "#1f2328",
  line: "#57606a",
  accent: "#0969da",
  muted: "#57606a",
  surface: "#f6f8fa",
  border: "#b8c1cc",
  font: "Arial",
  padding: 20
};
var SYSTEM_FONT_PATHS = [
  "/System/Library/Fonts/Supplemental/Arial.ttf",
  "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
  "/System/Library/Fonts/Supplemental/Arial Italic.ttf",
  "/System/Library/Fonts/SFNSMono.ttf",
  "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
  "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
  "/usr/share/fonts/TTF/DejaVuSans.ttf",
  "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
  "C:\\Windows\\Fonts\\arial.ttf",
  "C:\\Windows\\Fonts\\arialbd.ttf",
  "C:\\Windows\\Fonts\\segoeui.ttf",
  "C:\\Windows\\Fonts\\segoeuib.ttf"
];
var wasmInitPromise = null;
var wasmReady = false;
var cachedFontBuffers = null;
var pngMemoryCache = new Map;
function isDiagramLanguage(lang) {
  return DIAGRAM_LANGUAGES.includes(lang.toLowerCase());
}
function markdownHasDiagrams(markdown) {
  return FENCE_DIAGRAM_RE.test(markdown);
}
function loadFontBuffers() {
  if (cachedFontBuffers !== null)
    return cachedFontBuffers;
  const buffers = [];
  for (const fontPath of SYSTEM_FONT_PATHS) {
    try {
      if (existsSync(fontPath)) {
        buffers.push(new Uint8Array(readFileSync(fontPath)));
      }
    } catch {}
  }
  cachedFontBuffers = buffers;
  return buffers;
}
function defaultFontFamily() {
  if (existsSync("/System/Library/Fonts/Supplemental/Arial.ttf") || existsSync("C:\\Windows\\Fonts\\arial.ttf")) {
    return "Arial";
  }
  if (existsSync("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf") || existsSync("/usr/share/fonts/TTF/DejaVuSans.ttf")) {
    return "DejaVu Sans";
  }
  if (existsSync("/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf")) {
    return "Liberation Sans";
  }
  return "sans-serif";
}
async function ensureDiagramRendererReady() {
  if (wasmReady)
    return;
  if (!wasmInitPromise) {
    wasmInitPromise = (async () => {
      try {
        const wasmUrl = import.meta.resolve("@resvg/resvg-wasm/index_bg.wasm");
        const wasmPath = fileURLToPath(wasmUrl);
        const bytes = readFileSync(wasmPath);
        try {
          await initWasm(bytes);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!msg.toLowerCase().includes("already initialized"))
            throw err;
        }
        loadFontBuffers();
        wasmReady = true;
      } catch {
        wasmInitPromise = null;
      }
    })();
  }
  await wasmInitPromise;
}
var LABELED_NODE_PATTERNS = [
  /\b([A-Za-z_][\w-]*)(\[\["(?:[^"\\]|\\.)*"\]\]|\[\[[^\]]+\]\])/g,
  /\b([A-Za-z_][\w-]*)(\(\["(?:[^"\\]|\\.)*"\]\)|\(\[[^\]]+\]\))/g,
  /\b([A-Za-z_][\w-]*)(\[\("(?:[^"\\]|\\.)*"\)\]|\[\([^)]+\)\])/g,
  /\b([A-Za-z_][\w-]*)(\(\("(?:[^"\\]|\\.)*"\)\)|\(\([^)]+\)\))/g,
  /\b([A-Za-z_][\w-]*)(\{\{"(?:[^"\\]|\\.)*"\}\}|\{\{[^}]+\}\})/g,
  /\b([A-Za-z_][\w-]*)(\["(?:[^"\\]|\\.)*"\]|\[[^\]\n]+\])/g,
  /\b([A-Za-z_][\w-]*)(\("(?:[^"\\]|\\.)*"\)|\([^)\n]+\))/g,
  /\b([A-Za-z_][\w-]*)(\{"(?:[^"\\]|\\.)*"\}|\{[^}\n]+\})/g,
  /\b([A-Za-z_][\w-]*)(>"(?:[^"\\]|\\.)*"\]|>[^\]\n]+\])/g
];
var SKIP_FLOWCHART_LINE_RE = /^\s*(?:%%|flowchart\b|graph\b|subgraph\b|end\b|direction\b|style\b|classDef\b|class\b|linkStyle\b|click\b)/i;
function maskNonBareRegions(line) {
  const chars = [...line];
  let i = 0;
  while (i < chars.length) {
    const ch = chars[i];
    if (ch === '"') {
      chars[i++] = " ";
      while (i < chars.length) {
        if (chars[i] === "\\" && i + 1 < chars.length) {
          chars[i++] = " ";
          chars[i++] = " ";
          continue;
        }
        const c = chars[i];
        chars[i++] = " ";
        if (c === '"')
          break;
      }
      continue;
    }
    if (ch === "|") {
      chars[i++] = " ";
      while (i < chars.length) {
        const c = chars[i];
        chars[i++] = " ";
        if (c === "|")
          break;
      }
      continue;
    }
    if (ch === "[" || ch === "(" || ch === "{") {
      const close = ch === "[" ? "]" : ch === "(" ? ")" : "}";
      let depth = 1;
      chars[i++] = " ";
      while (i < chars.length && depth > 0) {
        if (chars[i] === '"') {
          chars[i++] = " ";
          while (i < chars.length) {
            if (chars[i] === "\\" && i + 1 < chars.length) {
              chars[i++] = " ";
              chars[i++] = " ";
              continue;
            }
            const c = chars[i];
            chars[i++] = " ";
            if (c === '"')
              break;
          }
          continue;
        }
        if (chars[i] === ch)
          depth++;
        else if (chars[i] === close)
          depth--;
        chars[i++] = " ";
      }
      continue;
    }
    i++;
  }
  return chars.join("");
}
function normalizeMermaidFlowchart(source) {
  const trimmed = source.trim();
  if (!/^(?:flowchart|graph)\b/i.test(trimmed))
    return source;
  const lines = source.split(`
`);
  const labeledDefs = new Map;
  for (const line of lines) {
    if (SKIP_FLOWCHART_LINE_RE.test(line))
      continue;
    for (const pattern of LABELED_NODE_PATTERNS) {
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(line)) !== null) {
        const id = match[1];
        const full = match[0];
        if (!labeledDefs.has(id)) {
          labeledDefs.set(id, full);
        }
      }
    }
  }
  if (labeledDefs.size === 0)
    return source;
  const defined = new Set;
  const outLines = lines.map((line) => {
    if (SKIP_FLOWCHART_LINE_RE.test(line))
      return line;
    const masked = maskNonBareRegions(line);
    const edits = [];
    const tokenRe = /\b([A-Za-z_][\w-]*)\b/g;
    let match;
    while ((match = tokenRe.exec(masked)) !== null) {
      const id = match[1];
      const def = labeledDefs.get(id);
      if (!def || defined.has(id))
        continue;
      const end = match.index + id.length;
      const nextRawChar = line[end];
      if (nextRawChar === "[" || nextRawChar === "(" || nextRawChar === "{" || nextRawChar === ">") {
        defined.add(id);
        continue;
      }
      if (match.index >= 3 && line.slice(match.index - 3, match.index) === ":::") {
        continue;
      }
      defined.add(id);
      edits.push({ start: match.index, end, replacement: def });
    }
    if (edits.length === 0)
      return line;
    let updated = line;
    for (let i = edits.length - 1;i >= 0; i--) {
      const edit = edits[i];
      updated = updated.slice(0, edit.start) + edit.replacement + updated.slice(edit.end);
    }
    return updated;
  });
  return outLines.join(`
`);
}
function hexToRgb(hex) {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16)
  ];
}
function mixHex(c1, pct, c2) {
  const [r1, g1, b1] = hexToRgb(c1);
  const [r2, g2, b2] = hexToRgb(c2);
  const t = Math.max(0, Math.min(1, pct / 100));
  const r = Math.round(r1 * t + r2 * (1 - t));
  const g = Math.round(g1 * t + g2 * (1 - t));
  const b = Math.round(b1 * t + b2 * (1 - t));
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}
var COLOR_MIX_RE = /color-mix\(\s*in\s+srgb\s*,\s*(#[0-9a-fA-F]{3,6})\s+(\d+(?:\.\d+)?)%\s*,\s*(#[0-9a-fA-F]{3,6})\s*\)/gi;
function inlineSvgCssVars(svg) {
  const vars = new Map;
  const svgStyleMatch = svg.match(/<svg[^>]*\sstyle="([^"]*)"/);
  if (svgStyleMatch) {
    for (const m of svgStyleMatch[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) {
      vars.set(m[1], m[2].trim());
    }
  }
  for (const styleBlock of svg.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
    for (const m of styleBlock[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      if (!vars.has(m[1]))
        vars.set(m[1], m[2].trim());
    }
  }
  const resolveExpr = (expr, depth = 0) => {
    if (depth > 8)
      return expr;
    let out = expr.trim();
    for (let i = 0;i < 8; i++) {
      const next = out.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]+(?:\([^()]*\)[^()]*)*))?\)/g, (full, name, fallback) => {
        const val = vars.get(name);
        if (val !== undefined)
          return resolveExpr(val, depth + 1);
        if (fallback !== undefined)
          return resolveExpr(fallback, depth + 1);
        return full;
      });
      if (next === out)
        break;
      out = next;
    }
    return out.replace(COLOR_MIX_RE, (_m, c1, pct, c2) => mixHex(c1, Number.parseFloat(pct), c2));
  };
  const resolved = new Map;
  for (const [key, value] of vars) {
    resolved.set(key, resolveExpr(value));
  }
  let output = svg.replace(/<style[^>]*>[\s\S]*?<\/style>/g, (block) => block.replace(/@import[^;]+;/g, ""));
  output = output.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*[^)]+)?\)/g, (full, name) => resolved.get(name) ?? full);
  output = output.replace(COLOR_MIX_RE, (_m, c1, pct, c2) => mixHex(c1, Number.parseFloat(pct), c2));
  return output;
}
function extractSvgDimensions(svg) {
  const openTag = svg.match(/<svg\b[^>]*>/i)?.[0] ?? "";
  const wMatch = openTag.match(/\bwidth="([0-9.]+)/i);
  const hMatch = openTag.match(/\bheight="([0-9.]+)/i);
  if (wMatch && hMatch) {
    const w = Number.parseFloat(wMatch[1]);
    const h = Number.parseFloat(hMatch[1]);
    if (w > 0 && h > 0)
      return { width: w, height: h };
  }
  const vbMatch = openTag.match(/\bviewBox="[-\d.]+\s+[-\d.]+\s+([0-9.]+)\s+([0-9.]+)"/i);
  if (vbMatch) {
    const w = Number.parseFloat(vbMatch[1]);
    const h = Number.parseFloat(vbMatch[2]);
    if (w > 0 && h > 0)
      return { width: w, height: h };
  }
  return { width: 800, height: 450 };
}
function renderMermaidToSvg(source, themeMode = "dark") {
  const normalized = normalizeMermaidFlowchart(source);
  const baseTheme = themeMode === "light" ? LIGHT_THEME : DARK_THEME;
  const rawSvg = renderMermaidSVG(normalized, {
    ...baseTheme,
    font: defaultFontFamily()
  });
  const svg = inlineSvgCssVars(rawSvg);
  const { width, height } = extractSvgDimensions(svg);
  return { svg, width, height };
}
function renderExternalCliSvg(command, input) {
  try {
    const proc = Bun.spawnSync(command, {
      stdin: new TextEncoder().encode(input),
      stdout: "pipe",
      stderr: "ignore",
      timeout: 5000
    });
    if (proc.exitCode !== 0)
      return null;
    const rawSvg = new TextDecoder().decode(proc.stdout);
    if (!rawSvg.includes("<svg"))
      return null;
    const svg = inlineSvgCssVars(rawSvg);
    const { width, height } = extractSvgDimensions(svg);
    return { svg, width, height };
  } catch {
    return null;
  }
}
function renderDiagramToSvg(language, source, themeMode = "dark") {
  const lang = language.trim().toLowerCase();
  const trimmed = source.trim();
  if (!trimmed)
    return null;
  if (lang === "mermaid" || lang === "mmd") {
    try {
      return renderMermaidToSvg(trimmed, themeMode);
    } catch {
      return null;
    }
  }
  if (lang === "svg") {
    if (!/<svg\b/i.test(trimmed))
      return null;
    const svg = inlineSvgCssVars(trimmed);
    const { width, height } = extractSvgDimensions(svg);
    return { svg, width, height };
  }
  if (lang === "dot" || lang === "graphviz") {
    const dot = Bun.which("dot");
    if (!dot)
      return null;
    return renderExternalCliSvg([dot, "-Tsvg"], trimmed);
  }
  if (lang === "d2") {
    const d2 = Bun.which("d2");
    if (!d2)
      return null;
    const themeFlag = themeMode === "light" ? "--theme=0" : "--theme=200";
    return renderExternalCliSvg([d2, themeFlag, "-", "-"], trimmed);
  }
  return null;
}
function renderDiagramAscii(language, source) {
  const lang = language.trim().toLowerCase();
  if (lang !== "mermaid" && lang !== "mmd")
    return null;
  const trimmed = source.trim();
  if (!trimmed)
    return null;
  try {
    const normalized = normalizeMermaidFlowchart(trimmed);
    const ascii = renderMermaidASCII(normalized, { colorMode: "none" });
    return ascii.trim().length > 0 ? ascii : null;
  } catch {
    return null;
  }
}
function rasterizeWithRsvgConvert(svg, targetWidth, background) {
  const bin = Bun.which("rsvg-convert");
  if (!bin)
    return null;
  try {
    const proc = Bun.spawnSync([bin, "--format=png", `--width=${targetWidth}`, "--keep-aspect-ratio", `--background-color=${background}`], {
      stdin: new TextEncoder().encode(svg),
      stdout: "pipe",
      stderr: "ignore",
      timeout: 5000
    });
    if (proc.exitCode !== 0 || proc.stdout.byteLength === 0)
      return null;
    return new Uint8Array(proc.stdout);
  } catch {
    return null;
  }
}
function renderSvgToPngSync(svg, options = {}) {
  const { width, height } = extractSvgDimensions(svg);
  const background = options.background ?? "#11161d";
  const maxWidth = options.maxWidth ?? 2400;
  const targetWidth = Math.max(400, Math.min(maxWidth, Math.round(width * 2.5)));
  const targetHeight = Math.max(1, Math.round(height / width * targetWidth));
  const hash = createHash2("sha1").update(svg).update(String(targetWidth)).update(background).digest("hex").slice(0, 20);
  const memHit = pngMemoryCache.get(hash);
  if (memHit && existsSync(memHit.path))
    return memHit;
  const outPath = path2.join(DIAGRAM_CACHE_DIR, `${hash}.png`);
  try {
    if (statSync(outPath).isFile()) {
      const entry = { path: outPath, width: targetWidth, height: targetHeight };
      pngMemoryCache.set(hash, entry);
      return entry;
    }
  } catch {}
  let pngBytes = null;
  if (CJK_RE.test(svg)) {
    pngBytes = rasterizeWithRsvgConvert(svg, targetWidth, background);
  }
  if (!pngBytes && wasmReady) {
    try {
      const resvg = new Resvg(svg, {
        background,
        fitTo: { mode: "width", value: targetWidth },
        font: {
          fontBuffers: loadFontBuffers(),
          loadSystemFonts: false,
          defaultFontFamily: defaultFontFamily()
        }
      });
      const rendered = resvg.render();
      pngBytes = rendered.asPng();
    } catch {
      pngBytes = null;
    }
  }
  if (!pngBytes) {
    pngBytes = rasterizeWithRsvgConvert(svg, targetWidth, background);
  }
  if (!pngBytes || pngBytes.byteLength === 0)
    return null;
  try {
    mkdirSync(DIAGRAM_CACHE_DIR, { recursive: true });
    writeFileSync(outPath, pngBytes);
    const entry = { path: outPath, width: targetWidth, height: targetHeight };
    pngMemoryCache.set(hash, entry);
    return entry;
  } catch {
    return null;
  }
}
function computeDiagramCellSize(input) {
  const availCols = Math.max(24, Math.floor(input.panelWidth) - 4);
  const hasPixelRes = Boolean(input.resolution) && (input.resolution?.width ?? 0) > 0 && (input.resolution?.height ?? 0) > 0 && (input.terminalWidth ?? 0) > 0 && (input.terminalHeight ?? 0) > 0;
  let cellAspectRatio = 2;
  if (hasPixelRes) {
    const cellW = input.resolution.width / input.terminalWidth;
    const cellH = input.resolution.height / input.terminalHeight;
    if (cellW > 0 && cellH > 0) {
      cellAspectRatio = cellH / cellW;
    }
  }
  const zoom = Math.max(0.5, Math.min(2.5, input.zoom ?? 1));
  const svgUnitsPerRow = 14 / zoom;
  const naturalCols = Math.ceil(input.svgWidth / svgUnitsPerRow * cellAspectRatio);
  const displayCols = Math.max(28, Math.min(availCols, naturalCols));
  const maxRows = input.maxRows ?? 72;
  const aspect = input.svgWidth > 0 ? input.svgHeight / input.svgWidth : 0.5;
  const idealRows = Math.max(8, Math.ceil(aspect * displayCols / cellAspectRatio));
  if (idealRows <= maxRows) {
    return { width: displayCols, height: idealRows };
  }
  const clampedCols = Math.max(24, Math.round(maxRows * cellAspectRatio / aspect));
  return { width: Math.min(displayCols, clampedCols), height: maxRows };
}

// src/lib/markdown-images.ts
import { readFile as readFile5 } from "fs/promises";
import path4 from "path";
import * as mupdf3 from "mupdf";

// src/lib/local-link.ts
import { statSync as statSync2 } from "fs";
import os3 from "os";
import path3 from "path";
import { fileURLToPath as fileURLToPath2 } from "url";

// src/lib/mouse-nav.ts
function isMouseBackButton(button) {
  return button === 8 || button === 128;
}
function isMouseForwardButton(button) {
  return button === 9 || button === 129;
}
function createMouseNavigator(callbacks, options = {}) {
  const now = options.now ?? Date.now;
  const swipeThreshold = options.swipeThreshold ?? 2;
  const swipeWindowMs = options.swipeWindowMs ?? 300;
  const swipeCooldownMs = options.swipeCooldownMs ?? 450;
  const pageCooldownMs = options.pageCooldownMs ?? 160;
  const altScrollCooldownMs = options.altScrollCooldownMs ?? 280;
  const zoomCooldownMs = options.zoomCooldownMs ?? 120;
  let swipeDir = null;
  let swipeCount = 0;
  let lastSwipeTickAt = 0;
  let lastSwipeTriggeredAt = -Infinity;
  let lastPageAt = -Infinity;
  let lastAltScrollAt = -Infinity;
  let lastZoomAt = -Infinity;
  function handleMouseDown(event) {
    if (isMouseBackButton(event.button))
      return callbacks.onBack();
    if (isMouseForwardButton(event.button))
      return callbacks.onForward();
    return false;
  }
  function handleScroll(event) {
    const dir = event.scroll?.direction;
    if (!dir)
      return false;
    const t = now();
    const mods = event.modifiers;
    if (mods?.ctrl && (dir === "up" || dir === "down") && callbacks.canZoom()) {
      if (t - lastZoomAt < zoomCooldownMs)
        return true;
      lastZoomAt = t;
      if (dir === "up")
        callbacks.onZoomIn();
      else
        callbacks.onZoomOut();
      return true;
    }
    if (mods?.alt && (dir === "up" || dir === "down")) {
      if (t - lastAltScrollAt < altScrollCooldownMs)
        return true;
      const navigated = dir === "up" ? callbacks.onBack() : callbacks.onForward();
      if (navigated)
        lastAltScrollAt = t;
      return navigated;
    }
    if (dir === "left" || dir === "right") {
      if (t - lastSwipeTriggeredAt < swipeCooldownMs)
        return true;
      if (swipeDir !== dir || t - lastSwipeTickAt > swipeWindowMs) {
        swipeDir = dir;
        swipeCount = 1;
      } else {
        swipeCount += 1;
      }
      lastSwipeTickAt = t;
      if (swipeCount >= swipeThreshold) {
        swipeDir = null;
        swipeCount = 0;
        const navigated = dir === "left" ? callbacks.onBack() : callbacks.onForward();
        if (navigated)
          lastSwipeTriggeredAt = t;
        return navigated;
      }
      return false;
    }
    if ((dir === "up" || dir === "down") && callbacks.isPaged()) {
      if (t - lastPageAt < pageCooldownMs)
        return true;
      lastPageAt = t;
      if (dir === "down")
        callbacks.onNextPage();
      else
        callbacks.onPrevPage();
      return true;
    }
    return false;
  }
  return { handleMouseDown, handleScroll };
}

// src/lib/local-link.ts
var KNOWN_NON_FILE_SCHEMES = /^(?:https?|mailto|tel|sms|data|javascript|vbscript|blob|about|ftp|ftps|ssh|git|ws|wss|urn|geo|magnet|chrome|edge|vscode|cursor|obsidian|slack|discord|zoommtg|itms-apps|opencode|conversation|sidecar):/i;
var GENERIC_AUTHORITY_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
var GENERIC_OPAQUE_SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]+):(.*)$/;
var WINDOWS_DRIVE_PREFIX = /^[a-zA-Z]:[\\/]/;
var LINE_FRAGMENT_RE = /^#L(\d+)(?:[C:]\d+)?(?:[-\u2013]L?\d+(?:[C:]\d+)?)?$/i;
var LINE_SUFFIX_RE = /:(\d+)(?:(?::\d+)|(?:-\d+))?$/;
var LINE_ONLY_REST_RE = /^\d+(?:(?::\d+)|(?:-\d+))?$/;
function parseLineFragment(hash) {
  const match = LINE_FRAGMENT_RE.exec(hash);
  if (!match)
    return;
  const line = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(line) && line > 0 ? line : undefined;
}
function isRegularFile(candidate) {
  try {
    return statSync2(candidate).isFile();
  } catch {
    return false;
  }
}
function expandHome(rawPath) {
  if (rawPath === "~")
    return os3.homedir();
  if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
    return path3.join(os3.homedir(), rawPath.slice(2));
  }
  return rawPath;
}
function safeDecodeURIComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}
function buildResult(resolvedPath, line) {
  return line !== undefined ? { path: resolvedPath, line } : { path: resolvedPath };
}
function resolveFileUri(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "file:")
    return null;
  const line = parseLineFragment(url.hash);
  url.hash = "";
  url.search = "";
  let candidate;
  try {
    candidate = fileURLToPath2(url);
  } catch {
    return null;
  }
  const normalized = path3.resolve(candidate);
  if (isRegularFile(normalized))
    return buildResult(normalized, line);
  if (line === undefined) {
    const suffixMatch = LINE_SUFFIX_RE.exec(candidate);
    if (suffixMatch) {
      const stripped = path3.resolve(candidate.slice(0, suffixMatch.index));
      const suffixLine = Number.parseInt(suffixMatch[1], 10);
      if (isRegularFile(stripped)) {
        return buildResult(stripped, Number.isSafeInteger(suffixLine) && suffixLine > 0 ? suffixLine : undefined);
      }
    }
  }
  return null;
}
function resolveCandidatePath(rawPath, baseDir, line) {
  if (!rawPath)
    return null;
  const base = baseDir ?? process.cwd();
  const direct = path3.resolve(base, expandHome(rawPath));
  if (isRegularFile(direct))
    return buildResult(direct, line);
  if (rawPath.includes("%")) {
    const decoded = safeDecodeURIComponent(rawPath);
    if (decoded && decoded !== rawPath) {
      const decodedPath = path3.resolve(base, expandHome(decoded));
      if (isRegularFile(decodedPath))
        return buildResult(decodedPath, line);
    }
  }
  return null;
}
function resolveLocalLinkPath(rawUrl, baseDir) {
  const trimmed = rawUrl.trim();
  if (!trimmed)
    return null;
  if (/^file:/i.test(trimmed)) {
    return resolveFileUri(trimmed);
  }
  if (KNOWN_NON_FILE_SCHEMES.test(trimmed) || GENERIC_AUTHORITY_SCHEME.test(trimmed)) {
    return null;
  }
  if (!WINDOWS_DRIVE_PREFIX.test(trimmed)) {
    const opaqueMatch = GENERIC_OPAQUE_SCHEME.exec(trimmed);
    if (opaqueMatch && !LINE_ONLY_REST_RE.test(opaqueMatch[2])) {
      return null;
    }
  }
  let pathPart = trimmed;
  let line;
  const hashIndex = pathPart.indexOf("#");
  if (hashIndex !== -1) {
    line = parseLineFragment(pathPart.slice(hashIndex));
    pathPart = pathPart.slice(0, hashIndex);
  }
  if (!pathPart)
    return null;
  const exact = resolveCandidatePath(pathPart, baseDir, line);
  if (exact)
    return exact;
  if (line === undefined) {
    const suffixMatch = LINE_SUFFIX_RE.exec(pathPart);
    if (suffixMatch) {
      const stripped = pathPart.slice(0, suffixMatch.index);
      const suffixLine = Number.parseInt(suffixMatch[1], 10);
      const parsedLine = Number.isSafeInteger(suffixLine) && suffixLine > 0 ? suffixLine : undefined;
      return resolveCandidatePath(stripped, baseDir, parsedLine);
    }
  }
  return null;
}
function isSelectionClickStart(renderer) {
  if (typeof renderer.getSelection !== "function")
    return false;
  const selection = renderer.getSelection();
  if (!selection)
    return false;
  if (!selection.isStart)
    return false;
  if (selection.behavior && selection.behavior !== "cell")
    return false;
  if (selection.anchor && selection.focus) {
    if (selection.anchor.x !== selection.focus.x || selection.anchor.y !== selection.focus.y) {
      return false;
    }
  }
  if (typeof selection.getSelectedText === "function") {
    try {
      if (selection.getSelectedText().length > 0)
        return false;
    } catch {
      return false;
    }
  }
  return true;
}
function installLocalLinkClickInterceptor(rawRenderer, options) {
  const renderer = rawRenderer;
  if (!renderer || typeof renderer.sendMouseEvent !== "function" || typeof renderer.getLinkAt !== "function") {
    return () => {};
  }
  const hadOwn = Object.prototype.hasOwnProperty.call(renderer, "sendMouseEvent");
  const originalSendMouseEvent = renderer.sendMouseEvent;
  const getLinkAt = renderer.getLinkAt;
  let leftDown = null;
  let dragged = false;
  let consumedSideButton = null;
  function wrappedSendMouseEvent(target, event) {
    if (!event || typeof event.x !== "number" || typeof event.y !== "number") {
      return originalSendMouseEvent.call(this, target, event);
    }
    if (isMouseBackButton(event.button)) {
      if (event.type === "down" && options.onBack?.()) {
        consumedSideButton = event.button;
        return;
      }
      if (event.type === "up" && consumedSideButton === event.button) {
        consumedSideButton = null;
        return;
      }
    }
    if (isMouseForwardButton(event.button)) {
      if (event.type === "down" && options.onForward?.()) {
        consumedSideButton = event.button;
        return;
      }
      if (event.type === "up" && consumedSideButton === event.button) {
        consumedSideButton = null;
        return;
      }
    }
    if (event.type === "down" && event.button === 0) {
      leftDown = { x: event.x, y: event.y };
      dragged = false;
      return originalSendMouseEvent.call(this, target, event);
    }
    if (event.type === "drag" || event.type === "drag-end") {
      if (leftDown !== null)
        dragged = true;
      return originalSendMouseEvent.call(this, target, event);
    }
    if (event.type === "up" && event.button === 0) {
      const down = leftDown;
      const wasDragged = dragged;
      leftDown = null;
      dragged = false;
      const moved = down === null || Math.abs(event.x - down.x) > 1 || Math.abs(event.y - down.y) > 1;
      const hasSelectionOrDrag = Boolean(event.isDragging || renderer.hasSelection);
      const isClickStartOnly = hasSelectionOrDrag && isSelectionClickStart(renderer);
      const blockedBySelection = hasSelectionOrDrag && !isClickStartOnly;
      if (!wasDragged && !moved && !blockedBySelection) {
        let url = null;
        try {
          url = getLinkAt.call(renderer, event.x, event.y);
        } catch {
          url = null;
        }
        if (typeof url === "string" && url.length > 0) {
          let resolved = resolveLocalLinkPath(url, options.getBaseDir());
          if (!resolved && options.getFallbackBaseDirs) {
            for (const dir of options.getFallbackBaseDirs()) {
              if (!dir)
                continue;
              resolved = resolveLocalLinkPath(url, dir);
              if (resolved)
                break;
            }
          }
          if (resolved) {
            if (isClickStartOnly && typeof renderer.clearSelection === "function") {
              try {
                renderer.clearSelection();
              } catch {}
            }
            options.onOpen(resolved);
            return;
          }
        }
      }
    }
    return originalSendMouseEvent.call(this, target, event);
  }
  renderer.sendMouseEvent = wrappedSendMouseEvent;
  return () => {
    if (renderer.sendMouseEvent !== wrappedSendMouseEvent)
      return;
    if (hadOwn)
      renderer.sendMouseEvent = originalSendMouseEvent;
    else
      delete renderer.sendMouseEvent;
  };
}

// src/lib/markdown-images.ts
var SUPPORTED_IMAGE_EXTENSIONS = new Set(["png", "webp", "jpg", "jpeg", "bmp", "tif", "tiff", "gif", "svg"]);
var NATIVE_IMAGE_EXTENSIONS = new Set(["png", "webp"]);
function maskCodeRegions(markdown) {
  let masked = markdown.replace(/(^|\n)([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]*\3[ \t]*(?=\n|$)|$)/g, (match) => match.replace(/[^\n]/g, " "));
  masked = masked.replace(/(`+)([\s\S]*?)\1/g, (match) => match.replace(/[^\n]/g, " "));
  return masked;
}
function parseMarkdownLinkTarget(inner) {
  const trimmed = inner.trim();
  if (!trimmed)
    return "";
  if (trimmed.startsWith("<")) {
    const close = trimmed.indexOf(">");
    if (close > 1)
      return trimmed.slice(1, close).trim();
  }
  const titleSplit = trimmed.match(/^(\S+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/);
  if (titleSplit)
    return titleSplit[1];
  return trimmed;
}
function parseHtmlAttr(attrs, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const match = re.exec(attrs);
  return match ? match[1] ?? match[2] ?? match[3] : undefined;
}
function extractMarkdownImages(raw) {
  const masked = maskCodeRegions(raw);
  const results = [];
  const combined = /\[!\[([^\]]*)\]\(([^)\n]+)\)\]\([^)\n]+\)|!\[([^\]]*)\]\(([^)\n]+)\)|<img\b([^>]*?)\/?\s*>/gi;
  let match;
  while ((match = combined.exec(masked)) !== null) {
    const fullRaw = raw.slice(match.index, match.index + match[0].length);
    if (match[2] !== undefined) {
      const src = parseMarkdownLinkTarget(raw.slice(match.index, match.index + match[0].length).match(/!\[[^\]]*\]\(([^)\n]+)\)/)?.[1] ?? match[2]);
      if (src) {
        results.push({ index: match.index, image: { src, alt: (match[1] ?? "").trim(), raw: fullRaw } });
      }
    } else if (match[4] !== undefined) {
      const src = parseMarkdownLinkTarget(match[4]);
      if (src) {
        results.push({ index: match.index, image: { src, alt: (match[3] ?? "").trim(), raw: fullRaw } });
      }
    } else if (match[5] !== undefined) {
      const attrs = match[5];
      const src = parseHtmlAttr(attrs, "src")?.trim();
      if (src) {
        const alt = (parseHtmlAttr(attrs, "alt") ?? "").trim();
        const widthAttr = parseHtmlAttr(attrs, "width");
        const parsedWidth = widthAttr ? Number.parseInt(widthAttr, 10) : NaN;
        results.push({
          index: match.index,
          image: {
            src,
            alt,
            htmlWidth: Number.isFinite(parsedWidth) && parsedWidth > 0 ? parsedWidth : undefined,
            raw: fullRaw
          }
        });
      }
    }
  }
  results.sort((a, b) => a.index - b.index);
  return results.map((entry) => entry.image);
}
function isImageOnlyBlock(raw, images) {
  if (images.length === 0)
    return false;
  let remaining = raw.replace(/<!--[\s\S]*?-->/g, "");
  for (const image of images) {
    remaining = remaining.replace(image.raw, "");
  }
  return remaining.trim().length === 0;
}
function resolveMarkdownImagePath(rawSrc, markdownDir) {
  const resolved = resolveLocalLinkPath(rawSrc, markdownDir);
  if (!resolved)
    return null;
  const ext = path4.extname(resolved.path).slice(1).toLowerCase();
  if (!SUPPORTED_IMAGE_EXTENSIONS.has(ext))
    return null;
  return resolved.path;
}
function readWebpDimensions(buf) {
  if (buf.byteLength < 30)
    return null;
  const ascii = (start, len) => String.fromCharCode(...buf.subarray(start, start + len));
  if (ascii(0, 4) !== "RIFF" || ascii(8, 4) !== "WEBP")
    return null;
  const chunk = ascii(12, 4);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (chunk === "VP8X") {
    const width = 1 + (buf[24] | buf[25] << 8 | buf[26] << 16);
    const height = 1 + (buf[27] | buf[28] << 8 | buf[29] << 16);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === "VP8 " && buf.byteLength >= 30) {
    const width = view.getUint16(26, true) & 16383;
    const height = view.getUint16(28, true) & 16383;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === "VP8L" && buf.byteLength >= 25 && buf[20] === 47) {
    const bits = view.getUint32(21, true);
    const width = (bits & 16383) + 1;
    const height = (bits >> 14 & 16383) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}
async function readNativeImageDimensions(file, ext) {
  const buf = new Uint8Array(await readFile5(file));
  const headerDims = ext === "png" ? readPngDimensions(buf) : readWebpDimensions(buf);
  if (headerDims)
    return headerDims;
  const img = new mupdf3.Image(buf);
  try {
    const pixmap = img.toPixmap();
    try {
      return { width: Math.max(1, pixmap.getWidth()), height: Math.max(1, pixmap.getHeight()) };
    } finally {
      pixmap.destroy();
    }
  } finally {
    img.destroy();
  }
}
async function prepareOneImage(resolvedPath, longEdge) {
  const ext = path4.extname(resolvedPath).slice(1).toLowerCase();
  try {
    if (NATIVE_IMAGE_EXTENSIONS.has(ext)) {
      const dims = await readNativeImageDimensions(resolvedPath, ext);
      return { path: resolvedPath, width: dims.width, height: dims.height, originalPath: resolvedPath };
    }
    if (ext === "gif") {
      const frame = await decodeGifFirstFrame(resolvedPath);
      return { path: frame.path, width: frame.width, height: frame.height, originalPath: resolvedPath };
    }
    if (ext === "svg") {
      await ensureDiagramRendererReady();
      const svgText = await readFile5(resolvedPath, "utf8");
      const rendered = renderDiagramToSvg("svg", svgText, "dark");
      if (!rendered)
        return null;
      const png = renderSvgToPngSync(rendered.svg, { maxWidth: Math.max(1600, longEdge), background: "#11161d" });
      if (!png)
        return null;
      return { path: png.path, width: png.width, height: png.height, originalPath: resolvedPath };
    }
    const decoded = await decodeImageToPng(resolvedPath, longEdge);
    return { path: decoded.path, width: decoded.width, height: decoded.height, originalPath: resolvedPath };
  } catch {
    return null;
  }
}
async function prepareMarkdownImages(markdown, markdownFile, longEdge = 1600) {
  const extracted = extractMarkdownImages(markdown);
  const map = new Map;
  if (extracted.length === 0)
    return map;
  const markdownDir = path4.dirname(path4.resolve(markdownFile));
  const uniqueSrcs = new Set(extracted.map((item) => item.src));
  const preparedByPath = new Map;
  await Promise.all([...uniqueSrcs].map(async (rawSrc) => {
    const resolvedPath = resolveMarkdownImagePath(rawSrc, markdownDir);
    if (!resolvedPath)
      return;
    let prepared = preparedByPath.get(resolvedPath);
    if (prepared === undefined) {
      prepared = await prepareOneImage(resolvedPath, longEdge);
      preparedByPath.set(resolvedPath, prepared);
    }
    if (prepared)
      map.set(rawSrc, prepared);
  }));
  return map;
}
function markdownHasInlineSvgHtml(markdown) {
  return /<svg\b/i.test(maskCodeRegions(markdown));
}
function computeInlineImageCellSize(input) {
  const availCols = Math.max(24, Math.floor(input.panelWidth) - 4);
  const hasPixelRes = Boolean(input.resolution) && (input.resolution?.width ?? 0) > 0 && (input.resolution?.height ?? 0) > 0 && (input.terminalWidth ?? 0) > 0 && (input.terminalHeight ?? 0) > 0;
  let cellW = 10;
  let cellAspectRatio = 2;
  if (hasPixelRes) {
    const cw = input.resolution.width / input.terminalWidth;
    const ch = input.resolution.height / input.terminalHeight;
    if (cw > 0 && ch > 0) {
      cellW = cw;
      cellAspectRatio = ch / cw;
    }
  }
  const zoom = Math.max(0.5, Math.min(2.5, input.zoom ?? 1));
  const targetPxWidth = input.htmlWidth ? Math.min(input.imageWidth, input.htmlWidth * (cellW >= 16 ? 2 : 1)) : input.imageWidth;
  const naturalCols = Math.ceil(targetPxWidth / cellW * zoom);
  const displayCols = Math.max(8, Math.min(availCols, naturalCols));
  const maxRows = input.maxRows ?? 48;
  const aspect = input.imageWidth > 0 ? input.imageHeight / input.imageWidth : 0.6;
  const idealRows = Math.max(3, Math.ceil(aspect * displayCols / cellAspectRatio));
  if (idealRows <= maxRows) {
    return { width: displayCols, height: idealRows };
  }
  const clampedCols = Math.max(8, Math.round(maxRows * cellAspectRatio / aspect));
  return { width: Math.min(displayCols, clampedCols), height: maxRows };
}

// src/handlers/markdown.ts
var EXTENSIONS4 = ["md", "markdown", "mdx"];
var markdownHandler = {
  id: "markdown",
  extensions: EXTENSIONS4,
  async load(path, target) {
    const content = await readFile6(path, "utf8");
    const needsResvg = markdownHasDiagrams(content) || markdownHasInlineSvgHtml(content);
    const [, images] = await Promise.all([
      needsResvg ? ensureDiagramRendererReady() : Promise.resolve(),
      prepareMarkdownImages(content, path, target?.longEdge)
    ]);
    return { kind: "markdown", content, images: images.size > 0 ? images : undefined };
  }
};

// src/handlers/mermaid.ts
import { readFile as readFile7 } from "fs/promises";
var EXTENSIONS5 = ["mmd", "mermaid"];
var mermaidHandler = {
  id: "mermaid",
  extensions: EXTENSIONS5,
  async load(file, target) {
    const source = await readFile7(file, "utf8");
    await ensureDiagramRendererReady();
    try {
      const rendered = renderMermaidToSvg(source, "dark");
      const png = renderSvgToPngSync(rendered.svg, {
        maxWidth: Math.max(1600, target?.longEdge ?? 2400),
        background: "#11161d"
      });
      if (png)
        return { kind: "image", path: png.path };
    } catch {}
    return { kind: "code", content: source, filetype: "mermaid" };
  }
};

// src/handlers/office.ts
import { existsSync as existsSync2 } from "fs";
import { stat as stat5 } from "fs/promises";
import path5 from "path";
var EXTENSIONS6 = ["docx", "doc", "pptx", "ppt", "xlsx", "xls", "odt", "ods", "odp", "rtf", "svg"];
function sofficeBinary() {
  return Bun.which("soffice") ?? (process.platform === "win32" ? [
    path5.join(process.env["PROGRAMFILES"] ?? "C:\\Program Files", "LibreOffice", "program", "soffice.exe"),
    path5.join(process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)", "LibreOffice", "program", "soffice.exe")
  ].find((candidate) => existsSync2(candidate)) : "/Applications/LibreOffice.app/Contents/MacOS/soffice");
}
async function convertToPdf(file, key) {
  const base = path5.basename(file, path5.extname(file));
  const existing = await cachedFile(key, `${base}.pdf`);
  if (existing)
    return existing;
  const soffice = sofficeBinary();
  if (!soffice) {
    throw new Error("LibreOffice not found \u2014 install with `brew install --cask libreoffice` to view office files");
  }
  const dir = await cacheDir(key);
  const proc = Bun.spawn([soffice, "--headless", "--convert-to", "pdf", "--outdir", dir, file], {
    stdout: "ignore",
    stderr: "pipe"
  });
  const timeout = setTimeout(() => proc.kill(), 120000);
  try {
    const code = await proc.exited;
    if (code !== 0) {
      const stderr = await new Response(proc.stderr).text();
      throw new Error(`soffice exited ${code}: ${stderr.trim().slice(0, 200)}`);
    }
  } finally {
    clearTimeout(timeout);
  }
  const converted = path5.join(dir, `${base}.pdf`);
  await stat5(converted);
  return converted;
}
var officeHandler = {
  id: "office",
  extensions: EXTENSIONS6,
  async load(file) {
    const key = await fileKey(file);
    const pdf = await convertToPdf(file, key);
    return documentHandler.load(pdf);
  }
};

// src/handlers/registry.ts
var handlers = [
  imageHandler,
  documentHandler,
  officeHandler,
  mermaidHandler,
  markdownHandler,
  dataHandler,
  codeHandler
];
var knownExtensions = handlers.flatMap((handler) => [...handler.extensions]);
function pickHandler(file) {
  const ext = file.split(".").pop()?.toLowerCase();
  return handlers.find((handler) => ext !== undefined && handler.extensions.includes(ext)) ?? codeHandler;
}

// src/rpc.ts
var FileViewerRpc = {
  id: "file-viewer",
  methods: {},
  events: {
    requested: {
      schema: {
        type: "object",
        properties: { path: { type: "string" } },
        required: ["path"],
        additionalProperties: false
      }
    }
  }
};

// src/lib/grammars.ts
import path6 from "path";
import { addDefaultParsers } from "@opentui/core";
var GRAMMARS = [
  { filetype: "python", wasm: "python", aliases: ["py"] },
  { filetype: "rust", wasm: "rust", aliases: ["rs"] },
  { filetype: "c", wasm: "c", aliases: [] },
  { filetype: "cpp", wasm: "cpp", aliases: [] },
  { filetype: "go", wasm: "go", aliases: [] },
  { filetype: "java", wasm: "java", aliases: [] },
  { filetype: "kotlin", wasm: "kotlin", aliases: ["kt"] },
  { filetype: "swift", wasm: "swift", aliases: [] },
  { filetype: "objc", wasm: "objc", aliases: [] },
  { filetype: "json", wasm: "json", aliases: [] },
  { filetype: "yaml", wasm: "yaml", aliases: ["yml"] },
  { filetype: "toml", wasm: "toml", aliases: [] }
];
function registerGrammars(pluginDirectory) {
  const grammars = path6.join(pluginDirectory, "assets", "grammars");
  addDefaultParsers(GRAMMARS.map((grammar) => ({
    filetype: grammar.filetype,
    aliases: [...grammar.aliases],
    wasm: path6.join(grammars, grammar.filetype, `tree-sitter-${grammar.wasm}.wasm`),
    queries: { highlights: [path6.join(grammars, grammar.filetype, "highlights.scm")] }
  })));
}

// src/lib/history.ts
import path7 from "path";
var DEFAULT_MAX_ENTRIES = 100;

class NavigationHistory {
  entries = [];
  index = -1;
  maxEntries;
  constructor(maxEntries = DEFAULT_MAX_ENTRIES) {
    this.maxEntries = Math.max(1, maxEntries);
  }
  get current() {
    return this.index >= 0 ? this.entries[this.index] : undefined;
  }
  get canGoBack() {
    return this.index > 0;
  }
  get canGoForward() {
    return this.index >= 0 && this.index < this.entries.length - 1;
  }
  get length() {
    return this.entries.length;
  }
  get position() {
    return this.index;
  }
  saveState(state) {
    const active = this.current;
    if (!active)
      return;
    if (state.scrollTop !== undefined)
      active.scrollTop = Math.max(0, state.scrollTop);
    if (state.page !== undefined)
      active.page = Math.max(0, state.page);
  }
  push(file) {
    const resolved = path7.resolve(file);
    if (this.current?.path === resolved)
      return false;
    if (this.index < this.entries.length - 1) {
      this.entries = this.entries.slice(0, this.index + 1);
    }
    this.entries.push({ path: resolved });
    if (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }
    this.index = this.entries.length - 1;
    return true;
  }
  back() {
    if (!this.canGoBack)
      return;
    this.index -= 1;
    return this.entries[this.index];
  }
  forward() {
    if (!this.canGoForward)
      return;
    this.index += 1;
    return this.entries[this.index];
  }
  clear() {
    this.entries = [];
    this.index = -1;
  }
}

// src/tui.tsx
var PANEL_NAME = "fileviewer.view";
var COMMAND_PREFIX = "fileviewer.";
registerGrammars(import.meta.dir);
ensureDiagramRendererReady();
function expandPath(raw, base) {
  const expanded = raw.startsWith("~") ? path8.join(os4.homedir(), raw.slice(1)) : raw;
  return path8.resolve(base ?? process.cwd(), expanded);
}
async function isFile(file) {
  try {
    return (await stat6(file)).isFile();
  } catch {
    return false;
  }
}
async function requestOpen(context, file) {
  if (!await isFile(file)) {
    context.ui.toast.show({
      title: "File viewer",
      message: `${file}: not found`,
      variant: "error"
    });
    return;
  }
  const resolved = path8.resolve(file);
  saveActiveViewport?.();
  history.push(resolved);
  pendingRestore = undefined;
  setHistoryTick((n) => n + 1);
  setCurrentFile(resolved);
  const opened = context.ui.panel.open(PANEL_NAME);
  if (!opened) {
    context.ui.toast.show({
      title: "File viewer",
      message: "Open a session first \u2014 the viewer panel is session-scoped",
      variant: "warning"
    });
  }
}
async function pickFile(directory, context) {
  const dir = directory ?? process.cwd();
  const entries = await readdir2(dir, {
    withFileTypes: true
  });
  const options = entries.filter((entry) => {
    if (!entry.isFile())
      return false;
    const ext = entry.name.split(".").pop()?.toLowerCase();
    return ext !== undefined && knownExtensions.includes(ext);
  }).slice(0, 500).sort((a, b) => a.name.localeCompare(b.name)).map((entry) => ({
    title: entry.name,
    value: path8.join(dir, entry.name)
  }));
  if (options.length === 0) {
    context.ui.toast.show({
      title: "File viewer",
      message: `No viewable files in ${dir}`,
      variant: "warning"
    });
    return;
  }
  return context.ui.dialog.select({
    title: "View file",
    options
  });
}
var tui_default = Plugin.define({
  id: "opencode.file-viewer.tui",
  setup(context) {
    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [{
        id: `${COMMAND_PREFIX}view`,
        title: "View file",
        group: "File viewer",
        description: "Open a file in the inline viewer (PNG, PDF, EPUB, PPTX, DOCX, Markdown, CSV, \u2026)",
        palette: true,
        slash: {
          name: "view",
          arguments: true
        },
        suggested: true,
        run: async (input) => {
          const raw = input?.trim();
          const file = raw ? expandPath(raw, context.location?.directory) : await pickFile(context.location?.directory, context);
          if (!file)
            return;
          await requestOpen(context, file);
        }
      }]
    }));
    context.ui.slot({
      append: "session.panel",
      render: (panel) => _$createComponent(Show, {
        get when() {
          return panel.name === PANEL_NAME;
        },
        get children() {
          return _$createComponent(Viewer, {
            panel
          });
        }
      })
    });
    const uninstallLinkInterceptor = installLocalLinkClickInterceptor(context.renderer, {
      getBaseDir: () => context.location?.directory,
      getFallbackBaseDirs: () => {
        const active = currentFile();
        return active ? [path8.dirname(active)] : [];
      },
      onOpen: (resolved) => {
        requestOpen(context, resolved.path);
      },
      onBack: () => context.ui.panel.current()?.name === PANEL_NAME ? activeHistoryNav?.back() ?? false : false,
      onForward: () => context.ui.panel.current()?.name === PANEL_NAME ? activeHistoryNav?.forward() ?? false : false
    });
    const fileViewer = context.client.rpc(FileViewerRpc);
    const unsubscribeRpc = fileViewer.events.on("requested", async (event) => {
      const here = context.location?.directory;
      if (here && event.location?.directory && event.location.directory !== here)
        return;
      const file = event.data.path;
      if (await isFile(file))
        await requestOpen(context, file);
    });
    return () => {
      uninstallLinkInterceptor();
      unsubscribeRpc();
    };
  }
});
var history = new NavigationHistory;
var [currentFile, setCurrentFile] = createSignal();
var [historyTick, setHistoryTick] = createSignal(0);
var pendingRestore;
var saveActiveViewport;
var activeHistoryNav;
function Viewer(props) {
  const context = usePlugin();
  const [status, setStatus] = createSignal("loading");
  const [content, setContent] = createSignal();
  const [error, setError] = createSignal("");
  const [handlerId, setHandlerId] = createSignal("");
  const [page, setPage] = createSignal(0);
  const [pageCount, setPageCount] = createSignal(0);
  const [pageImage, setPageImage] = createSignal();
  const [pageBusy, setPageBusy] = createSignal(false);
  const [fileLabel, setFileLabel] = createSignal("");
  const [rawDiagrams, setRawDiagrams] = createSignal(false);
  const [diagramZoom, setDiagramZoom] = createSignal(1);
  const [markdownEl, setMarkdownEl] = createSignal();
  let scrollbox;
  let style;
  let loadSeq = 0;
  const canGoBack = () => {
    historyTick();
    return history.canGoBack;
  };
  const canGoForward = () => {
    historyTick();
    return history.canGoForward;
  };
  function snapshotViewport() {
    history.saveState({
      scrollTop: scrollbox?.scrollTop,
      page: isPaged() ? page() : undefined
    });
  }
  function navigateHistory(direction) {
    snapshotViewport();
    const entry = direction === "back" ? history.back() : history.forward();
    if (!entry)
      return false;
    pendingRestore = {
      scrollTop: entry.scrollTop,
      page: entry.page
    };
    setHistoryTick((n) => n + 1);
    setCurrentFile(entry.path);
    return true;
  }
  function goBack() {
    return navigateHistory("back");
  }
  function goForward() {
    return navigateHistory("forward");
  }
  function zoomIn() {
    if (content()?.kind === "markdown")
      setDiagramZoom((z) => Math.min(2.5, Math.round((z + 0.25) * 100) / 100));
  }
  function zoomOut() {
    if (content()?.kind === "markdown")
      setDiagramZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100));
  }
  const mouseNav = createMouseNavigator({
    isPaged: () => isPaged(),
    canZoom: () => content()?.kind === "markdown",
    onBack: goBack,
    onForward: goForward,
    onPrevPage: () => setPage((p) => Math.max(0, p - 1)),
    onNextPage: () => setPage((p) => p + 1),
    onZoomIn: zoomIn,
    onZoomOut: zoomOut
  });
  onMount(() => {
    style = SyntaxStyle.fromStyles({
      default: {
        fg: "#d4d4d4"
      },
      keyword: {
        fg: "#ff7b72",
        bold: true
      },
      string: {
        fg: "#a5d6ff"
      },
      comment: {
        fg: "#8b949e",
        italic: true
      },
      number: {
        fg: "#79c0ff"
      },
      boolean: {
        fg: "#79c0ff"
      },
      constant: {
        fg: "#79c0ff"
      },
      function: {
        fg: "#d2a8ff"
      },
      "function.call": {
        fg: "#d2a8ff"
      },
      type: {
        fg: "#ffa657"
      },
      constructor: {
        fg: "#ffa657"
      },
      variable: {
        fg: "#d4d4d4"
      },
      "variable.member": {
        fg: "#79c0ff"
      },
      property: {
        fg: "#79c0ff"
      },
      operator: {
        fg: "#ff7b72"
      },
      punctuation: {
        fg: "#f0f6fc"
      },
      "punctuation.bracket": {
        fg: "#f0f6fc"
      },
      "punctuation.delimiter": {
        fg: "#c9d1d9"
      },
      "markup.heading": {
        fg: "#58a6ff",
        bold: true
      },
      "markup.heading.1": {
        fg: "#58a6ff",
        bold: true,
        underline: true
      },
      "markup.heading.2": {
        fg: "#79c0ff",
        bold: true
      },
      "markup.heading.3": {
        fg: "#79c0ff",
        bold: true
      },
      bold: {
        fg: "#f0f6fc",
        bold: true
      },
      "markup.bold": {
        fg: "#f0f6fc",
        bold: true
      },
      "markup.strong": {
        fg: "#f0f6fc",
        bold: true
      },
      "markup.italic": {
        fg: "#f0f6fc",
        italic: true
      },
      "markup.list": {
        fg: "#ff7b72"
      },
      "markup.quote": {
        fg: "#8b949e",
        italic: true
      },
      "markup.raw": {
        fg: "#a5d6ff"
      },
      "markup.raw.block": {
        fg: "#a5d6ff"
      },
      "markup.link": {
        fg: "#58a6ff",
        underline: true
      },
      "markup.link.url": {
        fg: "#58a6ff",
        underline: true
      }
    }, context.renderer.nativeScene);
    const historyNav = {
      back: goBack,
      forward: goForward
    };
    saveActiveViewport = snapshotViewport;
    activeHistoryNav = historyNav;
    onCleanup(() => {
      if (saveActiveViewport === snapshotViewport)
        saveActiveViewport = undefined;
      if (activeHistoryNav === historyNav)
        activeHistoryNav = undefined;
      context.renderer.idle().then(() => style?.destroy());
    });
    context.keymap.layer(() => ({
      mode: "global",
      priority: 20,
      commands: [{
        id: `${COMMAND_PREFIX}page.next`,
        title: "Next page",
        bind: "l",
        run: () => setPage((p) => p + 1)
      }, {
        id: `${COMMAND_PREFIX}page.next.alt`,
        title: "Next page",
        bind: "n",
        run: () => setPage((p) => p + 1)
      }, {
        id: `${COMMAND_PREFIX}page.prev`,
        title: "Previous page",
        bind: "h",
        run: () => setPage((p) => Math.max(0, p - 1))
      }, {
        id: `${COMMAND_PREFIX}page.prev.alt`,
        title: "Previous page",
        bind: "p",
        run: () => setPage((p) => Math.max(0, p - 1))
      }, {
        id: `${COMMAND_PREFIX}page.next.arrow`,
        title: "Next page / Forward",
        bind: "right",
        run: () => {
          if (isPaged())
            setPage((p) => p + 1);
          else
            goForward();
        }
      }, {
        id: `${COMMAND_PREFIX}page.prev.arrow`,
        title: "Previous page / Back",
        bind: "left",
        run: () => {
          if (isPaged())
            setPage((p) => Math.max(0, p - 1));
          else
            goBack();
        }
      }, {
        id: `${COMMAND_PREFIX}page.pgdn`,
        title: "Page down",
        bind: "pagedown",
        run: () => {
          if (isPaged())
            setPage((p) => p + 1);
          else
            scrollbox?.scrollBy(1, "viewport");
        }
      }, {
        id: `${COMMAND_PREFIX}page.pgup`,
        title: "Page up",
        bind: "pageup",
        run: () => {
          if (isPaged())
            setPage((p) => Math.max(0, p - 1));
          else
            scrollbox?.scrollBy(-1, "viewport");
        }
      }, {
        id: `${COMMAND_PREFIX}page.space`,
        title: "Page down",
        bind: "space",
        run: () => {
          if (isPaged())
            setPage((p) => p + 1);
          else
            scrollbox?.scrollBy(1, "viewport");
        }
      }, {
        id: `${COMMAND_PREFIX}page.shift.space`,
        title: "Page up",
        bind: "shift+space",
        run: () => {
          if (isPaged())
            setPage((p) => Math.max(0, p - 1));
          else
            scrollbox?.scrollBy(-1, "viewport");
        }
      }, {
        id: `${COMMAND_PREFIX}scroll.down`,
        bind: "j",
        run: () => scrollbox?.scrollBy(3)
      }, {
        id: `${COMMAND_PREFIX}scroll.up`,
        bind: "k",
        run: () => scrollbox?.scrollBy(-3)
      }, {
        id: `${COMMAND_PREFIX}scroll.down.arrow`,
        title: "Scroll down",
        bind: "down",
        run: () => {
          if (isPaged())
            setPage((p) => p + 1);
          else
            scrollbox?.scrollBy(3);
        }
      }, {
        id: `${COMMAND_PREFIX}scroll.up.arrow`,
        title: "Scroll up",
        bind: "up",
        run: () => {
          if (isPaged())
            setPage((p) => Math.max(0, p - 1));
          else
            scrollbox?.scrollBy(-3);
        }
      }, {
        id: `${COMMAND_PREFIX}scroll.top`,
        bind: "g",
        run: () => scrollbox?.scrollTo(0)
      }, {
        id: `${COMMAND_PREFIX}scroll.bottom`,
        bind: "shift+g",
        run: () => scrollbox?.scrollBy(Number.MAX_SAFE_INTEGER)
      }, {
        id: `${COMMAND_PREFIX}history.back`,
        title: "Back",
        bind: "b",
        run: () => void goBack()
      }, {
        id: `${COMMAND_PREFIX}history.back.bs`,
        title: "Back",
        bind: "backspace",
        run: () => void goBack()
      }, {
        id: `${COMMAND_PREFIX}history.back.bracket`,
        title: "Back",
        bind: "[",
        run: () => void goBack()
      }, {
        id: `${COMMAND_PREFIX}history.back.alt`,
        title: "Back",
        bind: "alt+left",
        run: () => void goBack()
      }, {
        id: `${COMMAND_PREFIX}history.back.super.bracket`,
        title: "Back",
        bind: "super+[",
        run: () => void goBack()
      }, {
        id: `${COMMAND_PREFIX}history.back.super.arrow`,
        title: "Back",
        bind: "super+left",
        run: () => void goBack()
      }, {
        id: `${COMMAND_PREFIX}history.back.vim`,
        title: "Back",
        bind: "ctrl+o",
        run: () => void goBack()
      }, {
        id: `${COMMAND_PREFIX}history.forward`,
        title: "Forward",
        bind: "shift+b",
        run: () => void goForward()
      }, {
        id: `${COMMAND_PREFIX}history.forward.bracket`,
        title: "Forward",
        bind: "]",
        run: () => void goForward()
      }, {
        id: `${COMMAND_PREFIX}history.forward.alt`,
        title: "Forward",
        bind: "alt+right",
        run: () => void goForward()
      }, {
        id: `${COMMAND_PREFIX}history.forward.super.bracket`,
        title: "Forward",
        bind: "super+]",
        run: () => void goForward()
      }, {
        id: `${COMMAND_PREFIX}history.forward.super.arrow`,
        title: "Forward",
        bind: "super+right",
        run: () => void goForward()
      }, {
        id: `${COMMAND_PREFIX}fullscreen`,
        title: "Toggle fullscreen",
        bind: "f",
        run: () => props.panel.toggleFullscreen()
      }, {
        id: `${COMMAND_PREFIX}diagrams.raw`,
        title: "Toggle raw diagram source",
        bind: "r",
        run: () => {
          if (content()?.kind === "markdown")
            setRawDiagrams((value) => !value);
        }
      }, {
        id: `${COMMAND_PREFIX}diagrams.zoom.in`,
        title: "Zoom diagrams in",
        bind: "+",
        run: zoomIn
      }, {
        id: `${COMMAND_PREFIX}diagrams.zoom.in.eq`,
        title: "Zoom diagrams in",
        bind: "=",
        run: zoomIn
      }, {
        id: `${COMMAND_PREFIX}diagrams.zoom.out`,
        title: "Zoom diagrams out",
        bind: "-",
        run: zoomOut
      }, {
        id: `${COMMAND_PREFIX}diagrams.zoom.reset`,
        title: "Reset diagram zoom",
        bind: "0",
        run: () => {
          if (content()?.kind === "markdown")
            setDiagramZoom(1);
        }
      }, {
        id: `${COMMAND_PREFIX}open`,
        title: "Open externally",
        bind: "o",
        run: () => {
          const file = currentFile();
          if (!file)
            return;
          const command = process.platform === "darwin" ? ["open", file] : process.platform === "win32" ? ["cmd", "/c", "start", "", file] : ["xdg-open", file];
          Bun.spawn(command, {
            stdout: "ignore",
            stderr: "ignore"
          });
        }
      }, {
        id: `${COMMAND_PREFIX}close`,
        title: "Close viewer",
        bind: "escape",
        run: () => props.panel.close()
      }]
    }));
  });
  async function loadFile(file) {
    const seq = ++loadSeq;
    const restore = pendingRestore;
    pendingRestore = undefined;
    if (!file) {
      setContent(undefined);
      setHandlerId("");
      setPageCount(0);
      setPageImage(undefined);
      setPageBusy(false);
      setFileLabel("");
      setStatus("error");
      setError("no file selected \u2014 use /view <path>");
      return;
    }
    setFileLabel(path8.basename(file));
    setStatus("loading");
    setContent(undefined);
    setError("");
    setPage(0);
    setPageCount(0);
    setPageImage(undefined);
    setPageBusy(false);
    setRawDiagrams(false);
    setDiagramZoom(1);
    setMarkdownEl(undefined);
    scrollbox?.scrollTo(0);
    try {
      const handler = pickHandler(file);
      setHandlerId(handler.id);
      const resolution = context.renderer.resolution;
      const longEdge = resolution ? Math.max(resolution.width, resolution.height) : undefined;
      const loaded = await handler.load(file, longEdge ? {
        longEdge: Math.min(longEdge, 1400)
      } : undefined);
      if (seq !== loadSeq)
        return;
      setContent(loaded);
      const count = loaded.kind === "pages" ? loaded.count : loaded.kind === "animation" ? loaded.frames.length : undefined;
      if (count !== undefined) {
        setPageCount(count);
        if (restore?.page !== undefined && count > 0) {
          setPage(Math.min(Math.max(0, restore.page), count - 1));
        }
      }
      setStatus("ready");
      if ((loaded.kind === "markdown" || loaded.kind === "code") && restore?.scrollTop !== undefined && restore.scrollTop > 0) {
        const targetTop = restore.scrollTop;
        queueMicrotask(() => {
          if (seq === loadSeq)
            scrollbox?.scrollTo(targetTop);
        });
      }
    } catch (cause) {
      if (seq !== loadSeq)
        return;
      setStatus("error");
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }
  createEffect(() => {
    loadFile(currentFile());
  });
  createEffect(() => {
    const loaded = content();
    if (loaded?.kind === "pages") {
      const index = Math.min(Math.max(page(), 0), loaded.count - 1);
      setPageBusy(true);
      loaded.pagePath(index).then((image) => {
        if (content() === loaded && page() === index) {
          setPageImage(image);
          setPageBusy(false);
        }
      }).catch((cause) => {
        if (content() !== loaded)
          return;
        setStatus("error");
        setError(cause instanceof Error ? cause.message : String(cause));
      });
    } else if (loaded?.kind === "animation") {
      const index = Math.min(Math.max(page(), 0), loaded.frames.length - 1);
      setPageImage(loaded.frames[index].path);
    }
  });
  createEffect(() => {
    const loaded = content();
    if (loaded?.kind !== "animation")
      return;
    const delayMs = Math.max(20, loaded.frames[Math.min(Math.max(page(), 0), loaded.frames.length - 1)]?.delayMs ?? 100);
    const timer = setTimeout(() => {
      setPage((pageValue) => (pageValue + 1) % loaded.frames.length);
    }, delayMs);
    onCleanup(() => clearTimeout(timer));
  });
  const isPaged = () => {
    const kind = content()?.kind;
    return kind === "pages" || kind === "animation";
  };
  const markdownRenderBlock = createMemo(() => {
    if (rawDiagrams())
      return;
    const loaded = content();
    const images = loaded?.kind === "markdown" ? loaded.images : undefined;
    const hasInlineSvg = loaded?.kind === "markdown" && markdownHasInlineSvgHtml(loaded.content);
    const needsNonCodeBlocks = Boolean(images && images.size > 0 || hasInlineSvg);
    const panelWidth = props.panel.width;
    const zoom = diagramZoom();
    const themeMode = context.themeMode === "light" ? "light" : "dark";
    const renderer = context.renderer;
    const hasResolution = Boolean(renderer.resolution && renderer.resolution.width > 0 && renderer.resolution.height > 0);
    const protocol = resolveImageRenderProtocol("auto", renderer.capabilities, hasResolution);
    const supportsPixelImages = protocol !== "blocks";
    const background = themeMode === "light" ? "#ffffff" : "#11161d";
    const mutedFg = themeMode === "light" ? "#57606a" : "#8b949e";
    const renderBlock = (block, blockCtx) => {
      const kind = block.kind ?? block.type;
      if (kind === "code") {
        const lang = (block.lang ?? "").trim().split(/\s+/)[0]?.toLowerCase();
        if (!lang || !isDiagramLanguage(lang))
          return;
        const source = block.text ?? "";
        if (!source.trim())
          return;
        if (supportsPixelImages) {
          const rendered = renderDiagramToSvg(lang, source, themeMode);
          if (rendered) {
            const png = renderSvgToPngSync(rendered.svg, {
              maxWidth: 2400,
              background
            });
            if (png) {
              const size = computeDiagramCellSize({
                svgWidth: rendered.width,
                svgHeight: rendered.height,
                panelWidth,
                terminalWidth: renderer.terminalWidth,
                terminalHeight: renderer.terminalHeight,
                resolution: renderer.resolution,
                zoom
              });
              return new ImageRenderable(renderer, {
                source: png.path,
                fit: "fit",
                protocol: "auto",
                flexShrink: 0,
                width: size.width,
                height: size.height,
                marginTop: 1,
                marginBottom: 1
              });
            }
          }
        }
        const ascii = renderDiagramAscii(lang, source);
        if (ascii) {
          return new TextRenderable(renderer, {
            content: ascii,
            fg: themeMode === "light" ? "#1f2328" : "#d4d4d4",
            flexShrink: 0,
            wrapMode: "none",
            marginTop: 1,
            marginBottom: 1
          });
        }
        return;
      }
      if (kind !== "paragraph" && kind !== "html")
        return;
      const raw = block.raw ?? "";
      if (!raw)
        return;
      if (kind === "html" && /<svg\b/i.test(raw) && supportsPixelImages) {
        const rendered = renderDiagramToSvg("svg", raw, themeMode);
        if (rendered) {
          const png = renderSvgToPngSync(rendered.svg, {
            maxWidth: 2400,
            background
          });
          if (png) {
            const size = computeDiagramCellSize({
              svgWidth: rendered.width,
              svgHeight: rendered.height,
              panelWidth,
              terminalWidth: renderer.terminalWidth,
              terminalHeight: renderer.terminalHeight,
              resolution: renderer.resolution,
              zoom
            });
            return new ImageRenderable(renderer, {
              source: png.path,
              fit: "fit",
              protocol: "auto",
              flexShrink: 0,
              width: size.width,
              height: size.height,
              marginTop: 1,
              marginBottom: 1
            });
          }
        }
      }
      if (!images || images.size === 0)
        return;
      const extracted = extractMarkdownImages(raw);
      if (extracted.length === 0)
        return;
      const matched = extracted.map((item) => ({
        item,
        resolved: images.get(item.src)
      })).filter((entry) => Boolean(entry.resolved));
      if (matched.length === 0)
        return;
      const imageNodes = [];
      for (const {
        item,
        resolved
      } of matched) {
        if (supportsPixelImages) {
          const size = computeInlineImageCellSize({
            imageWidth: resolved.width,
            imageHeight: resolved.height,
            panelWidth,
            terminalWidth: renderer.terminalWidth,
            terminalHeight: renderer.terminalHeight,
            resolution: renderer.resolution,
            htmlWidth: item.htmlWidth,
            zoom
          });
          imageNodes.push(new ImageRenderable(renderer, {
            source: resolved.path,
            fit: "fit",
            protocol: "auto",
            flexShrink: 0,
            width: size.width,
            height: size.height,
            marginTop: 1,
            marginBottom: item.alt ? 0 : 1
          }));
          if (item.alt) {
            imageNodes.push(new TextRenderable(renderer, {
              content: item.alt,
              fg: mutedFg,
              flexShrink: 0,
              marginBottom: 1
            }));
          }
        } else {
          const filename = path8.basename(resolved.originalPath);
          const label = item.alt ? `[image: ${item.alt} \u2014 ${filename}]` : `[image: ${filename}]`;
          imageNodes.push(new TextRenderable(renderer, {
            content: label,
            fg: mutedFg,
            flexShrink: 0,
            marginTop: 1,
            marginBottom: 1
          }));
        }
      }
      const imageOnly = matched.length === extracted.length && isImageOnlyBlock(raw, extracted);
      if (imageOnly) {
        if (imageNodes.length === 1)
          return imageNodes[0];
        const container = new BoxRenderable(renderer, {
          flexDirection: "column",
          flexShrink: 0
        });
        for (const node of imageNodes)
          container.add(node);
        return container;
      }
      const base = blockCtx?.defaultRender?.();
      const container = new BoxRenderable(renderer, {
        flexDirection: "column",
        flexShrink: 0
      });
      if (base)
        container.add(base);
      for (const node of imageNodes)
        container.add(node);
      return container;
    };
    if (!needsNonCodeBlocks) {
      renderBlock.codeBlockOnly = true;
    }
    return renderBlock;
  });
  createEffect(() => {
    const target = markdownEl();
    if (!target)
      return;
    const fn = markdownRenderBlock();
    if ("renderBlock" in target)
      target.renderBlock = fn;
    if ("renderNode" in target)
      target.renderNode = fn;
  });
  const pageInfo = () => {
    const loaded = content();
    if (loaded?.kind === "pages")
      return `${Math.min(page(), loaded.count - 1) + 1}/${loaded.count}`;
    if (loaded?.kind === "animation")
      return `${Math.min(page(), loaded.frames.length - 1) + 1}/${loaded.frames.length}`;
    return;
  };
  return (() => {
    var _el$ = _$createElement("box"), _el$2 = _$createElement("box"), _el$12 = _$createElement("box"), _el$18 = _$createElement("text"), _el$21 = _$createElement("text");
    _$insertNode(_el$, _el$2);
    _$insertNode(_el$, _el$12);
    _$setProp(_el$, "flexDirection", "column");
    _$setProp(_el$, "width", "100%");
    _$setProp(_el$, "height", "100%");
    _$setProp(_el$, "onMouseDown", (event) => {
      if (mouseNav.handleMouseDown(event)) {
        event.stopPropagation();
        event.preventDefault();
      }
    });
    _$setProp(_el$, "onMouseScroll", (event) => {
      if (mouseNav.handleScroll(event)) {
        event.stopPropagation();
        event.preventDefault();
      }
    });
    _$setProp(_el$2, "flexGrow", 1);
    _$setProp(_el$2, "flexDirection", "column");
    _$insert(_el$2, _$createComponent(Switch, {
      get children() {
        return [_$createComponent(Match, {
          get when() {
            return status() === "loading";
          },
          get children() {
            var _el$3 = _$createElement("box"), _el$4 = _$createElement("text");
            _$insertNode(_el$3, _el$4);
            _$setProp(_el$3, "justifyContent", "center");
            _$setProp(_el$3, "alignItems", "center");
            _$setProp(_el$3, "flexGrow", 1);
            _$setProp(_el$4, "fg", "#8b949e");
            _$insert(_el$4, () => handlerId() === "office" ? "converting with LibreOffice\u2026" : "loading\u2026");
            return _el$3;
          }
        }), _$createComponent(Match, {
          get when() {
            return status() === "error";
          },
          get children() {
            var _el$5 = _$createElement("box"), _el$6 = _$createElement("text"), _el$7 = _$createElement("text");
            _$insertNode(_el$5, _el$6);
            _$insertNode(_el$5, _el$7);
            _$setProp(_el$5, "justifyContent", "center");
            _$setProp(_el$5, "alignItems", "center");
            _$setProp(_el$5, "flexGrow", 1);
            _$setProp(_el$5, "flexDirection", "column");
            _$setProp(_el$5, "gap", 1);
            _$setProp(_el$6, "fg", "#ff7b72");
            _$insert(_el$6, fileLabel);
            _$setProp(_el$7, "fg", "#8b949e");
            _$insert(_el$7, error);
            return _el$5;
          }
        }), _$createComponent(Match, {
          get when() {
            return content()?.kind === "image";
          },
          get children() {
            var _el$8 = _$createElement("image");
            _$setProp(_el$8, "fit", "fit");
            _$setProp(_el$8, "protocol", "auto");
            _$setProp(_el$8, "style", {
              width: "100%",
              height: "100%"
            });
            _$effect((_$p) => _$setProp(_el$8, "source", content().path, _$p));
            return _el$8;
          }
        }), _$createComponent(Match, {
          get when() {
            return content()?.kind === "pages" || content()?.kind === "animation";
          },
          get children() {
            return _$createComponent(Show, {
              get when() {
                return pageImage();
              },
              get fallback() {
                return (() => {
                  var _el$22 = _$createElement("box"), _el$23 = _$createElement("text");
                  _$insertNode(_el$22, _el$23);
                  _$setProp(_el$22, "justifyContent", "center");
                  _$setProp(_el$22, "alignItems", "center");
                  _$setProp(_el$22, "flexGrow", 1);
                  _$setProp(_el$23, "fg", "#8b949e");
                  _$insert(_el$23, () => pageBusy() ? "rendering page\u2026" : "");
                  return _el$22;
                })();
              },
              get children() {
                var _el$9 = _$createElement("image");
                _$setProp(_el$9, "fit", "fit");
                _$setProp(_el$9, "protocol", "auto");
                _$setProp(_el$9, "style", {
                  width: "100%",
                  height: "100%"
                });
                _$effect((_$p) => _$setProp(_el$9, "source", pageImage(), _$p));
                return _el$9;
              }
            });
          }
        }), _$createComponent(Match, {
          get when() {
            return content()?.kind === "markdown";
          },
          get children() {
            var _el$0 = _$createElement("scrollbox"), _el$1 = _$createElement("markdown");
            _$insertNode(_el$0, _el$1);
            var _ref$ = scrollbox;
            typeof _ref$ === "function" ? _$use(_ref$, _el$0) : scrollbox = _el$0;
            _$setProp(_el$0, "width", "100%");
            _$setProp(_el$0, "height", "100%");
            _$use(setMarkdownEl, _el$1);
            _$setProp(_el$1, "syntaxStyle", style);
            _$setProp(_el$1, "conceal", true);
            _$setProp(_el$1, "paddingLeft", 2);
            _$setProp(_el$1, "paddingRight", 2);
            _$effect((_$p) => _$setProp(_el$1, "content", content().content, _$p));
            return _el$0;
          }
        }), _$createComponent(Match, {
          get when() {
            return content()?.kind === "code";
          },
          get children() {
            var _el$10 = _$createElement("scrollbox"), _el$11 = _$createElement("code");
            _$insertNode(_el$10, _el$11);
            var _ref$2 = scrollbox;
            typeof _ref$2 === "function" ? _$use(_ref$2, _el$10) : scrollbox = _el$10;
            _$setProp(_el$10, "width", "100%");
            _$setProp(_el$10, "height", "100%");
            _$setProp(_el$11, "syntaxStyle", style);
            _$effect((_p$) => {
              var _v$ = content().content, _v$2 = content().filetype;
              _v$ !== _p$.e && (_p$.e = _$setProp(_el$11, "content", _v$, _p$.e));
              _v$2 !== _p$.t && (_p$.t = _$setProp(_el$11, "filetype", _v$2, _p$.t));
              return _p$;
            }, {
              e: undefined,
              t: undefined
            });
            return _el$10;
          }
        })];
      }
    }));
    _$insertNode(_el$12, _el$18);
    _$insertNode(_el$12, _el$21);
    _$setProp(_el$12, "flexDirection", "row");
    _$setProp(_el$12, "gap", 2);
    _$setProp(_el$12, "paddingLeft", 1);
    _$insert(_el$12, _$createComponent(Show, {
      get when() {
        return canGoBack() || canGoForward();
      },
      get children() {
        var _el$13 = _$createElement("box"), _el$14 = _$createElement("text"), _el$16 = _$createElement("text");
        _$insertNode(_el$13, _el$14);
        _$insertNode(_el$13, _el$16);
        _$setProp(_el$13, "flexDirection", "row");
        _$setProp(_el$13, "gap", 1);
        _$insertNode(_el$14, _$createTextNode(`[\u2190]`));
        _$setProp(_el$14, "selectable", false);
        _$setProp(_el$14, "onMouseUp", (event) => {
          if (event.button === 0 && canGoBack()) {
            event.stopPropagation();
            goBack();
          }
        });
        _$insertNode(_el$16, _$createTextNode(`[\u2192]`));
        _$setProp(_el$16, "selectable", false);
        _$setProp(_el$16, "onMouseUp", (event) => {
          if (event.button === 0 && canGoForward()) {
            event.stopPropagation();
            goForward();
          }
        });
        _$effect((_p$) => {
          var _v$3 = canGoBack() ? "#58a6ff" : "#484f58", _v$4 = canGoForward() ? "#58a6ff" : "#484f58";
          _v$3 !== _p$.e && (_p$.e = _$setProp(_el$14, "fg", _v$3, _p$.e));
          _v$4 !== _p$.t && (_p$.t = _$setProp(_el$16, "fg", _v$4, _p$.t));
          return _p$;
        }, {
          e: undefined,
          t: undefined
        });
        return _el$13;
      }
    }), _el$18);
    _$setProp(_el$18, "fg", "#8b949e");
    _$insert(_el$18, fileLabel);
    _$insert(_el$12, _$createComponent(Show, {
      get when() {
        return handlerId();
      },
      get children() {
        var _el$19 = _$createElement("text");
        _$setProp(_el$19, "fg", "#58a6ff");
        _$insert(_el$19, handlerId);
        return _el$19;
      }
    }), _el$21);
    _$insert(_el$12, _$createComponent(Show, {
      get when() {
        return pageInfo();
      },
      get children() {
        var _el$20 = _$createElement("text");
        _$setProp(_el$20, "fg", "#f0f6fc");
        _$insert(_el$20, pageInfo);
        return _el$20;
      }
    }), _el$21);
    _$setProp(_el$21, "fg", "#484f58");
    _$insert(_el$21, (() => {
      var _c$ = _$memo(() => content()?.kind === "markdown");
      return () => _c$() ? `${canGoBack() || canGoForward() ? "b/[/] hist \xB7 " : ""}\u2191\u2193/j-k scroll \xB7 pgup/dn \xB7 +/- zoom \xB7 r ${rawDiagrams() ? "rich" : "raw"} \xB7 f full \xB7 o open \xB7 esc close` : `${canGoBack() || canGoForward() ? "b/[/] hist \xB7 " : ""}\u2190\u2192 page \xB7 \u2191\u2193/j-k scroll \xB7 pgup/dn \xB7 f full \xB7 o open \xB7 esc close`;
    })());
    return _el$;
  })();
}
export {
  tui_default as default
};
