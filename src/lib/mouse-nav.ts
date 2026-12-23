export interface ScrollEventLike {
  scroll?: {
    direction?: "up" | "down" | "left" | "right"
    delta?: number
  }
  modifiers?: {
    shift?: boolean
    alt?: boolean
    ctrl?: boolean
  }
}

export interface MouseButtonEventLike {
  type?: string
  button?: number
}

export function isMouseBackButton(button: number | undefined): boolean {
  return button === 8 || button === 128
}

export function isMouseForwardButton(button: number | undefined): boolean {
  return button === 9 || button === 129
}

export interface MouseNavigatorCallbacks {
  isPaged: () => boolean
  canZoom: () => boolean
  onBack: () => boolean
  onForward: () => boolean
  onPrevPage: () => void
  onNextPage: () => void
  onZoomIn: () => void
  onZoomOut: () => void
}

export interface MouseNavigatorOptions {
  now?: () => number
  /** Consecutive horizontal scroll ticks required to trigger swipe navigation. */
  swipeThreshold?: number
  /** Max gap (ms) between consecutive horizontal ticks in one swipe. */
  swipeWindowMs?: number
  /** Cooldown (ms) after a horizontal swipe triggers history navigation. */
  swipeCooldownMs?: number
  /** Cooldown (ms) between wheel-triggered page turns on paged docs. */
  pageCooldownMs?: number
  /** Cooldown (ms) between Alt+Scroll history steps. */
  altScrollCooldownMs?: number
  /** Cooldown (ms) between Ctrl+Scroll zoom steps. */
  zoomCooldownMs?: number
}

/**
 * Translates mouse buttons and scroll gestures into viewer navigation actions:
 * - Side buttons (X1/X2: 8/128, 9/129): Back / Forward
 * - Horizontal trackpad swipe / tilt-wheel (left/right): debounced Back / Forward
 * - Alt + vertical wheel: Back / Forward
 * - Ctrl + vertical wheel (Markdown): Zoom in / out
 * - Vertical wheel on paged docs (PDF/EPUB/Office/GIF): Prev / Next page
 */
export function createMouseNavigator(
  callbacks: MouseNavigatorCallbacks,
  options: MouseNavigatorOptions = {},
) {
  const now = options.now ?? Date.now
  const swipeThreshold = options.swipeThreshold ?? 2
  const swipeWindowMs = options.swipeWindowMs ?? 300
  const swipeCooldownMs = options.swipeCooldownMs ?? 450
  const pageCooldownMs = options.pageCooldownMs ?? 160
  const altScrollCooldownMs = options.altScrollCooldownMs ?? 280
  const zoomCooldownMs = options.zoomCooldownMs ?? 120

  let swipeDir: "left" | "right" | null = null
  let swipeCount = 0
  let lastSwipeTickAt = 0
  let lastSwipeTriggeredAt = -Infinity
  let lastPageAt = -Infinity
  let lastAltScrollAt = -Infinity
  let lastZoomAt = -Infinity

  function handleMouseDown(event: MouseButtonEventLike): boolean {
    if (isMouseBackButton(event.button)) return callbacks.onBack()
    if (isMouseForwardButton(event.button)) return callbacks.onForward()
    return false
  }

  function handleScroll(event: ScrollEventLike): boolean {
    const dir = event.scroll?.direction
    if (!dir) return false
    const t = now()
    const mods = event.modifiers

    // Ctrl + vertical scroll → zoom inline diagrams/images in Markdown
    if (mods?.ctrl && (dir === "up" || dir === "down") && callbacks.canZoom()) {
      if (t - lastZoomAt < zoomCooldownMs) return true
      lastZoomAt = t
      if (dir === "up") callbacks.onZoomIn()
      else callbacks.onZoomOut()
      return true
    }

    // Alt + vertical scroll → history Back / Forward
    if (mods?.alt && (dir === "up" || dir === "down")) {
      if (t - lastAltScrollAt < altScrollCooldownMs) return true
      const navigated = dir === "up" ? callbacks.onBack() : callbacks.onForward()
      if (navigated) lastAltScrollAt = t
      return navigated
    }

    // Horizontal swipe / tilt-wheel → history Back (left) / Forward (right)
    if (dir === "left" || dir === "right") {
      if (t - lastSwipeTriggeredAt < swipeCooldownMs) return true
      if (swipeDir !== dir || t - lastSwipeTickAt > swipeWindowMs) {
        swipeDir = dir
        swipeCount = 1
      } else {
        swipeCount += 1
      }
      lastSwipeTickAt = t
      if (swipeCount >= swipeThreshold) {
        swipeDir = null
        swipeCount = 0
        const navigated = dir === "left" ? callbacks.onBack() : callbacks.onForward()
        if (navigated) lastSwipeTriggeredAt = t
        return navigated
      }
      return false
    }

    // Vertical scroll on paged documents (PDF/EPUB/Office/GIF) → Prev / Next page
    if ((dir === "up" || dir === "down") && callbacks.isPaged()) {
      if (t - lastPageAt < pageCooldownMs) return true
      lastPageAt = t
      if (dir === "down") callbacks.onNextPage()
      else callbacks.onPrevPage()
      return true
    }

    return false
  }

  return { handleMouseDown, handleScroll }
}
