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
import os3 from "os";
import path5 from "path";
import { Plugin, usePlugin } from "@opencode/plugin/tui";
import { SyntaxStyle } from "@opentui/core";
import { Match, Show, Switch, createEffect, createSignal, onCleanup, onMount } from "solid-js";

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
    return { kind: "image", path: await decodedPng(path, longEdge) };
  }
};
async function fileExists(file) {
  return await stat4(file).then((info) => info.isFile(), () => false);
}
function frameFile(dir, index) {
  return `${dir}/frame-${String(index + 1).padStart(4, "0")}.png`;
}
async function decodedPng(file, longEdge) {
  const key = await fileKey(file);
  const cached = await cachedFile(key, "decoded.png");
  if (cached)
    return cached;
  pruneCache();
  const image = new mupdf2.Image(await readFile4(file));
  try {
    const pixmap = image.toPixmap();
    try {
      const natural = Math.max(pixmap.getWidth(), pixmap.getHeight()) || longEdge;
      const data = natural > longEdge ? await renderScaledPng(image, Math.round(pixmap.getWidth() * longEdge / natural), Math.round(pixmap.getHeight() * longEdge / natural)) : pixmap.asPNG();
      return await writeCacheFile(key, "decoded.png", data);
    } finally {
      pixmap.destroy();
    }
  } finally {
    image.destroy();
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
import { readFile as readFile5 } from "fs/promises";
var EXTENSIONS4 = ["md", "markdown", "mdx"];
var markdownHandler = {
  id: "markdown",
  extensions: EXTENSIONS4,
  async load(path) {
    return { kind: "markdown", content: await readFile5(path, "utf8") };
  }
};

// src/handlers/office.ts
import { existsSync } from "fs";
import { stat as stat5 } from "fs/promises";
import path2 from "path";
var EXTENSIONS5 = ["docx", "doc", "pptx", "ppt", "xlsx", "xls", "odt", "ods", "odp", "rtf", "svg"];
function sofficeBinary() {
  return Bun.which("soffice") ?? (process.platform === "win32" ? [
    path2.join(process.env["PROGRAMFILES"] ?? "C:\\Program Files", "LibreOffice", "program", "soffice.exe"),
    path2.join(process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)", "LibreOffice", "program", "soffice.exe")
  ].find((candidate) => existsSync(candidate)) : "/Applications/LibreOffice.app/Contents/MacOS/soffice");
}
async function convertToPdf(file, key) {
  const base = path2.basename(file, path2.extname(file));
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
  const converted = path2.join(dir, `${base}.pdf`);
  await stat5(converted);
  return converted;
}
var officeHandler = {
  id: "office",
  extensions: EXTENSIONS5,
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
import path3 from "path";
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
  const grammars = path3.join(pluginDirectory, "assets", "grammars");
  addDefaultParsers(GRAMMARS.map((grammar) => ({
    filetype: grammar.filetype,
    aliases: [...grammar.aliases],
    wasm: path3.join(grammars, grammar.filetype, `tree-sitter-${grammar.wasm}.wasm`),
    queries: { highlights: [path3.join(grammars, grammar.filetype, "highlights.scm")] }
  })));
}

// src/lib/local-link.ts
import { statSync } from "fs";
import os2 from "os";
import path4 from "path";
import { fileURLToPath } from "url";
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
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}
function expandHome(rawPath) {
  if (rawPath === "~")
    return os2.homedir();
  if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
    return path4.join(os2.homedir(), rawPath.slice(2));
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
    candidate = fileURLToPath(url);
  } catch {
    return null;
  }
  const normalized = path4.resolve(candidate);
  if (isRegularFile(normalized))
    return buildResult(normalized, line);
  if (line === undefined) {
    const suffixMatch = LINE_SUFFIX_RE.exec(candidate);
    if (suffixMatch) {
      const stripped = path4.resolve(candidate.slice(0, suffixMatch.index));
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
  const direct = path4.resolve(base, expandHome(rawPath));
  if (isRegularFile(direct))
    return buildResult(direct, line);
  if (rawPath.includes("%")) {
    const decoded = safeDecodeURIComponent(rawPath);
    if (decoded && decoded !== rawPath) {
      const decodedPath = path4.resolve(base, expandHome(decoded));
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
  function wrappedSendMouseEvent(target, event) {
    if (!event || typeof event.x !== "number" || typeof event.y !== "number") {
      return originalSendMouseEvent.call(this, target, event);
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
          const resolved = resolveLocalLinkPath(url, options.getBaseDir());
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

// src/tui.tsx
var PANEL_NAME = "fileviewer.view";
var COMMAND_PREFIX = "fileviewer.";
registerGrammars(import.meta.dir);
function expandPath(raw, base) {
  const expanded = raw.startsWith("~") ? path5.join(os3.homedir(), raw.slice(1)) : raw;
  return path5.resolve(base ?? process.cwd(), expanded);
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
  setCurrentFile(file);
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
    value: path5.join(dir, entry.name)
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
      onOpen: (resolved) => {
        requestOpen(context, resolved.path);
      }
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
var [currentFile, setCurrentFile] = createSignal();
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
  let scrollbox;
  let style;
  let loadSeq = 0;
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
    onCleanup(() => {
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
        title: "Next page",
        bind: "right",
        run: () => setPage((p) => p + 1)
      }, {
        id: `${COMMAND_PREFIX}page.prev.arrow`,
        title: "Previous page",
        bind: "left",
        run: () => setPage((p) => Math.max(0, p - 1))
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
        id: `${COMMAND_PREFIX}fullscreen`,
        title: "Toggle fullscreen",
        bind: "f",
        run: () => props.panel.toggleFullscreen()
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
    setFileLabel(path5.basename(file));
    setStatus("loading");
    setContent(undefined);
    setError("");
    setPage(0);
    setPageCount(0);
    setPageImage(undefined);
    setPageBusy(false);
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
      if (count !== undefined)
        setPageCount(count);
      setStatus("ready");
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
  const pageInfo = () => {
    const loaded = content();
    if (loaded?.kind === "pages")
      return `${Math.min(page(), loaded.count - 1) + 1}/${loaded.count}`;
    if (loaded?.kind === "animation")
      return `${Math.min(page(), loaded.frames.length - 1) + 1}/${loaded.frames.length}`;
    return;
  };
  return (() => {
    var _el$ = _$createElement("box"), _el$2 = _$createElement("box"), _el$12 = _$createElement("box"), _el$13 = _$createElement("text"), _el$16 = _$createElement("text");
    _$insertNode(_el$, _el$2);
    _$insertNode(_el$, _el$12);
    _$setProp(_el$, "flexDirection", "column");
    _$setProp(_el$, "width", "100%");
    _$setProp(_el$, "height", "100%");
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
                  var _el$18 = _$createElement("box"), _el$19 = _$createElement("text");
                  _$insertNode(_el$18, _el$19);
                  _$setProp(_el$18, "justifyContent", "center");
                  _$setProp(_el$18, "alignItems", "center");
                  _$setProp(_el$18, "flexGrow", 1);
                  _$setProp(_el$19, "fg", "#8b949e");
                  _$insert(_el$19, () => pageBusy() ? "rendering page\u2026" : "");
                  return _el$18;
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
            _$setProp(_el$1, "syntaxStyle", style);
            _$setProp(_el$1, "conceal", true);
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
    _$insertNode(_el$12, _el$13);
    _$insertNode(_el$12, _el$16);
    _$setProp(_el$12, "flexDirection", "row");
    _$setProp(_el$12, "gap", 2);
    _$setProp(_el$13, "fg", "#8b949e");
    _$insert(_el$13, fileLabel);
    _$insert(_el$12, _$createComponent(Show, {
      get when() {
        return handlerId();
      },
      get children() {
        var _el$14 = _$createElement("text");
        _$setProp(_el$14, "fg", "#58a6ff");
        _$insert(_el$14, handlerId);
        return _el$14;
      }
    }), _el$16);
    _$insert(_el$12, _$createComponent(Show, {
      get when() {
        return pageInfo();
      },
      get children() {
        var _el$15 = _$createElement("text");
        _$setProp(_el$15, "fg", "#f0f6fc");
        _$insert(_el$15, pageInfo);
        return _el$15;
      }
    }), _el$16);
    _$insertNode(_el$16, _$createTextNode(`\u2190\u2192 page \xB7 \u2191\u2193/j-k scroll \xB7 pgup/dn \xB7 f full \xB7 o open \xB7 esc close`));
    _$setProp(_el$16, "fg", "#484f58");
    return _el$;
  })();
}
export {
  tui_default as default
};
