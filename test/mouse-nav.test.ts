import { describe, expect, test } from "bun:test"
import { createMouseNavigator, isMouseBackButton, isMouseForwardButton } from "../src/lib/mouse-nav"

describe("mouse button helpers", () => {
  test("recognizes xterm/SGR Back (8/128) and Forward (9/129) buttons", () => {
    expect(isMouseBackButton(8)).toBe(true)
    expect(isMouseBackButton(128)).toBe(true)
    expect(isMouseBackButton(0)).toBe(false)
    expect(isMouseForwardButton(9)).toBe(true)
    expect(isMouseForwardButton(129)).toBe(true)
    expect(isMouseForwardButton(2)).toBe(false)
  })
})

describe("createMouseNavigator", () => {
  function setup(opts?: { paged?: boolean; canZoom?: boolean; canBack?: boolean; canForward?: boolean }) {
    let clock = 1000
    const events: string[] = []
    const nav = createMouseNavigator(
      {
        isPaged: () => opts?.paged ?? false,
        canZoom: () => opts?.canZoom ?? true,
        onBack: () => {
          if (opts?.canBack === false) return false
          events.push("back")
          return true
        },
        onForward: () => {
          if (opts?.canForward === false) return false
          events.push("forward")
          return true
        },
        onPrevPage: () => events.push("prev-page"),
        onNextPage: () => events.push("next-page"),
        onZoomIn: () => events.push("zoom-in"),
        onZoomOut: () => events.push("zoom-out"),
      },
      { now: () => clock },
    )
    return {
      nav,
      events,
      advance: (ms: number) => {
        clock += ms
      },
    }
  }

  test("triggers Back/Forward on hardware mouse side buttons", () => {
    const { nav, events } = setup()
    expect(nav.handleMouseDown({ button: 8 })).toBe(true)
    expect(nav.handleMouseDown({ button: 129 })).toBe(true)
    expect(nav.handleMouseDown({ button: 0 })).toBe(false)
    expect(events).toEqual(["back", "forward"])
  })

  test("debounces horizontal trackpad swipes into single Back/Forward gestures", () => {
    const { nav, events, advance } = setup()
    // Single tick alone does not trigger (prevents accidental bump)
    expect(nav.handleScroll({ scroll: { direction: "left" } })).toBe(false)
    expect(events).toEqual([])

    // Second tick within window triggers Back
    advance(50)
    expect(nav.handleScroll({ scroll: { direction: "left" } })).toBe(true)
    expect(events).toEqual(["back"])

    // Inertia ticks during cooldown are swallowed without double-triggering
    advance(100)
    expect(nav.handleScroll({ scroll: { direction: "left" } })).toBe(true)
    advance(100)
    expect(nav.handleScroll({ scroll: { direction: "left" } })).toBe(true)
    expect(events).toEqual(["back"])

    // After cooldown, swiping right triggers Forward
    advance(400)
    expect(nav.handleScroll({ scroll: { direction: "right" } })).toBe(false)
    advance(40)
    expect(nav.handleScroll({ scroll: { direction: "right" } })).toBe(true)
    expect(events).toEqual(["back", "forward"])
  })

  test("supports Alt+Scroll for Back/Forward and Ctrl+Scroll for Markdown zoom", () => {
    const { nav, events, advance } = setup({ canZoom: true })
    expect(nav.handleScroll({ scroll: { direction: "up" }, modifiers: { alt: true } })).toBe(true)
    advance(350)
    expect(nav.handleScroll({ scroll: { direction: "down" }, modifiers: { alt: true } })).toBe(true)

    expect(nav.handleScroll({ scroll: { direction: "up" }, modifiers: { ctrl: true } })).toBe(true)
    advance(150)
    expect(nav.handleScroll({ scroll: { direction: "down" }, modifiers: { ctrl: true } })).toBe(true)

    expect(events).toEqual(["back", "forward", "zoom-in", "zoom-out"])
  })

  test("pages paged documents with vertical scroll wheel (debounced) and leaves non-paged vertical scroll alone", () => {
    const paged = setup({ paged: true })
    expect(paged.nav.handleScroll({ scroll: { direction: "down" } })).toBe(true)
    paged.advance(50)
    // Debounced during inertia
    expect(paged.nav.handleScroll({ scroll: { direction: "down" } })).toBe(true)
    paged.advance(200)
    expect(paged.nav.handleScroll({ scroll: { direction: "up" } })).toBe(true)
    expect(paged.events).toEqual(["next-page", "prev-page"])

    const text = setup({ paged: false })
    expect(text.nav.handleScroll({ scroll: { direction: "down" } })).toBe(false)
    expect(text.events).toEqual([])
  })
})
