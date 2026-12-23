import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  computeDiagramCellSize,
  ensureDiagramRendererReady,
  inlineSvgCssVars,
  markdownHasDiagrams,
  normalizeMermaidFlowchart,
  renderDiagramAscii,
  renderDiagramToSvg,
  renderSvgToPngSync,
} from "../src/lib/diagram"
import { pickHandler } from "../src/handlers/registry"

const RELEASE_FLOWCHART = `flowchart TD
  V[0. vitals-cores-updater 1.8.0<br/>Add FastFaceMesh.xcframework] --> RN
  V --> FL

  subgraph Web["1. Web Chain (s3://sdk.panoptic.ai/npm + samples)"]
    TS[ts-vital-sign-camera 4.0.0-b13] --> PAI[panoptic-ai 4.0.0-b9]
    TS --> RC[react-vital-sign-camera 4.0.0-b28]
    RC --> PAIR["@panoptic-ai/react 4.0.0-b28"]
    TS --> VC[vue-vital-sign-camera 4.0.0-b29]
    VC --> PAIV["@panoptic-ai/vue 4.0.0-b29"]
    PAI --> WS[ts / js / umd sample zips]
    PAIR --> RS[react sample zip]
    PAIV --> VS[vue sample zip]
  end

  subgraph Mobile["2. Native Mobile Cores & SDKs"]
    KT["kotlin-vital-sign-camera<br/>Core 5.99.19 / SDK 2.0.0-b34<br/>(Maven fast-face-mesh:0.3.0)"]
    SW["swift-vital-sign-camera<br/>Core 5.99.48 / SDK 2.0.0-b61<br/>(FastFaceMesh.xcframework)"]
  end

  KT --> RN["3. react-native-vital-sign-plugin<br/>5.0.0-b11 + RN sample zip"]
  SW --> RN
  KT --> FL["4. flutter-vital-sign-camera<br/>3.0.0-b10 + Flutter SDK zip"]
  SW --> FL

  WS --> E2E["5. sdk-test-suite E2E Verification<br/>(all 7 platforms / 9 sample zips)"]
  RS --> E2E
  VS --> E2E
  KT --> E2E
  SW --> E2E
  RN --> E2E
  FL --> E2E
`

let tmpDir: string

beforeAll(async () => {
  tmpDir = mkdtempSync(path.join(os.tmpdir(), "opencode-fv-diagram-test-"))
  await ensureDiagramRendererReady()
})

afterAll(() => {
  rmSync(tmpDir, { recursive: true, force: true })
})

describe("normalizeMermaidFlowchart", () => {
  test("copies later labeled node definitions onto earlier bare references", () => {
    const normalized = normalizeMermaidFlowchart(RELEASE_FLOWCHART)
    expect(normalized).toContain('V[0. vitals-cores-updater 1.8.0<br/>Add FastFaceMesh.xcframework] --> RN["3. react-native-vital-sign-plugin<br/>5.0.0-b11 + RN sample zip"]')
    expect(normalized).toContain('V --> FL["4. flutter-vital-sign-camera<br/>3.0.0-b10 + Flutter SDK zip"]')
    // Subgraph headers remain untouched
    expect(normalized).toContain('subgraph Web["1. Web Chain (s3://sdk.panoptic.ai/npm + samples)"]')
    expect(normalized).toContain('subgraph Mobile["2. Native Mobile Cores & SDKs"]')
  })

  test("leaves non-flowchart diagrams untouched", () => {
    const seq = "sequenceDiagram\n  Alice->>Bob: Hi"
    expect(normalizeMermaidFlowchart(seq)).toBe(seq)
  })
})

describe("inlineSvgCssVars", () => {
  test("resolves nested var() and color-mix() into hex colors and strips @import", () => {
    const svg = `<svg style="--bg:#000000;--fg:#ffffff"><style>@import url('https://example.com'); svg { --_a: var(--fg); --_b: color-mix(in srgb, var(--fg) 50%, var(--bg)); }</style><rect fill="var(--_b)" stroke="var(--_a)" /></svg>`
    const inlined = inlineSvgCssVars(svg)
    expect(inlined).not.toContain("@import")
    expect(inlined).not.toContain("var(--")
    expect(inlined).not.toContain("color-mix")
    expect(inlined).toContain('fill="#808080"')
    expect(inlined).toContain('stroke="#ffffff"')
  })
})

describe("renderDiagramToSvg & renderSvgToPngSync", () => {
  test("renders release flowchart with full RN and FL labels to SVG and PNG", () => {
    const rendered = renderDiagramToSvg("mermaid", RELEASE_FLOWCHART, "dark")
    expect(rendered).not.toBeNull()
    expect(rendered!.svg).toContain("3. react-native-vital-sign-plugin")
    expect(rendered!.svg).toContain("4. flutter-vital-sign-camera")
    expect(rendered!.svg).not.toContain("var(--")
    expect(rendered!.svg).not.toContain("color-mix")

    const png = renderSvgToPngSync(rendered!.svg, { maxWidth: 1600, background: "#0d1117" })
    expect(png).not.toBeNull()
    const bytes = readFileSync(png!.path)
    // PNG magic signature
    expect(bytes[0]).toBe(0x89)
    expect(bytes[1]).toBe(0x50)
    expect(bytes[2]).toBe(0x4e)
    expect(bytes[3]).toBe(0x47)
    expect(bytes.byteLength).toBeGreaterThan(20_000)
  })

  test("renders all 6 Mermaid diagram families plus inline SVG", () => {
    const cases: Array<[string, string]> = [
      ["mermaid", "flowchart LR\n  A[Start] --> B{Check}\n  B -->|Yes| C((Done))"],
      ["mermaid", "sequenceDiagram\n  Client->>API: POST /jobs\n  API-->>Client: 202 Accepted"],
      ["mermaid", "stateDiagram-v2\n  [*] --> Idle\n  Idle --> Running: run\n  Running --> [*]"],
      ["mermaid", "classDiagram\n  Shape <|-- Circle\n  Shape : +area()"],
      ["mermaid", "erDiagram\n  USER ||--o{ ORDER : places"],
      ["mermaid", 'xychart-beta\n  title "Throughput"\n  x-axis [Mon, Tue, Wed]\n  bar [10, 20, 15]'],
      ["svg", '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><rect width="200" height="80" fill="#161b22"/><text x="20" y="45" fill="#e6edf3">Hi</text></svg>'],
    ]

    for (const [lang, src] of cases) {
      const rendered = renderDiagramToSvg(lang, src, "dark")
      expect(rendered).not.toBeNull()
      expect(rendered!.width).toBeGreaterThan(0)
      expect(rendered!.height).toBeGreaterThan(0)
      const png = renderSvgToPngSync(rendered!.svg)
      expect(png).not.toBeNull()
    }
  })

  test("returns null gracefully for unsupported or invalid diagrams", () => {
    expect(renderDiagramToSvg("mermaid", "pie title Pets\n  \"Dogs\" : 60", "dark")).toBeNull()
    expect(renderDiagramToSvg("mermaid", "not valid mermaid at all", "dark")).toBeNull()
    expect(renderDiagramToSvg("svg", "not an svg", "dark")).toBeNull()
    expect(renderDiagramToSvg("typescript", "const x = 1", "dark")).toBeNull()
  })
})

describe("renderDiagramAscii", () => {
  test("renders Unicode box-drawing art for Mermaid diagrams", () => {
    const ascii = renderDiagramAscii("mermaid", "flowchart LR\n  A[Build] --> B[Deploy]")
    expect(ascii).not.toBeNull()
    expect(ascii!).toContain("Build")
    expect(ascii!).toContain("Deploy")
    expect(ascii!).toContain("┌")
  })

  test("returns null for non-mermaid or invalid input", () => {
    expect(renderDiagramAscii("svg", "<svg></svg>")).toBeNull()
    expect(renderDiagramAscii("mermaid", "pie title X\n \"a\": 1")).toBeNull()
  })
})

describe("helpers and handlers", () => {
  test("markdownHasDiagrams detects fenced diagram blocks", () => {
    expect(markdownHasDiagrams("# Title\n\n```mermaid\nflowchart TD\nA-->B\n```\n")).toBe(true)
    expect(markdownHasDiagrams("```svg\n<svg/>\n```")).toBe(true)
    expect(markdownHasDiagrams("```ts\nconst a = 1\n```")).toBe(false)
  })

  test("computeDiagramCellSize is Retina DPI-independent and supports zoom", () => {
    // 1x display (cell 10x20, aspect 2.0) vs 2x Retina display (cell 20x40, aspect 2.0)
    // must produce identical terminal cell sizes so Retina never shrinks diagrams to half size.
    const oneX = computeDiagramCellSize({
      svgWidth: 420,
      svgHeight: 560,
      panelWidth: 120,
      terminalWidth: 160,
      terminalHeight: 45,
      resolution: { width: 1600, height: 900 },
    })
    const retina = computeDiagramCellSize({
      svgWidth: 420,
      svgHeight: 560,
      panelWidth: 120,
      terminalWidth: 160,
      terminalHeight: 45,
      resolution: { width: 3200, height: 1800 },
    })
    expect(retina).toEqual(oneX)
    expect(oneX.width).toBe(60)
    expect(oneX.height).toBe(40)

    const zoomed = computeDiagramCellSize({
      svgWidth: 420,
      svgHeight: 560,
      panelWidth: 120,
      terminalWidth: 160,
      terminalHeight: 45,
      resolution: { width: 3200, height: 1800 },
      zoom: 1.5,
    })
    expect(zoomed.width).toBe(90)
    expect(zoomed.height).toBe(60)

    // Wide diagram clamps cleanly to available panel width
    const wide = computeDiagramCellSize({
      svgWidth: 1400,
      svgHeight: 700,
      panelWidth: 100,
      terminalWidth: 160,
      terminalHeight: 45,
      resolution: { width: 3200, height: 1800 },
    })
    expect(wide.width).toBe(96)
    expect(wide.height).toBe(24)
  })

  test("mermaidHandler handles standalone .mmd files as images", async () => {
    const mmdPath = path.join(tmpDir, "flow.mmd")
    writeFileSync(mmdPath, "flowchart LR\n  A[One] --> B[Two]\n")
    const handler = pickHandler(mmdPath)
    expect(handler.id).toBe("mermaid")
    const content = await handler.load(mmdPath)
    expect(content.kind).toBe("image")
  })
})
