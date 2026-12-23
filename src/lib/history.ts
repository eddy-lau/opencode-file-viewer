import path from "node:path"

export interface HistoryEntry {
  readonly path: string
  scrollTop?: number
  page?: number
}

const DEFAULT_MAX_ENTRIES = 100

/**
 * Browser-style Back / Forward file navigation stack.
 * Pushing a new file truncates any forward entries and ignores consecutive
 * duplicates of the current path.
 */
export class NavigationHistory {
  private entries: HistoryEntry[] = []
  private index = -1
  private readonly maxEntries: number

  constructor(maxEntries = DEFAULT_MAX_ENTRIES) {
    this.maxEntries = Math.max(1, maxEntries)
  }

  get current(): HistoryEntry | undefined {
    return this.index >= 0 ? this.entries[this.index] : undefined
  }

  get canGoBack(): boolean {
    return this.index > 0
  }

  get canGoForward(): boolean {
    return this.index >= 0 && this.index < this.entries.length - 1
  }

  get length(): number {
    return this.entries.length
  }

  get position(): number {
    return this.index
  }

  /** Saves viewport state (scroll offset / page index) onto the active entry. */
  saveState(state: { scrollTop?: number; page?: number }): void {
    const active = this.current
    if (!active) return
    if (state.scrollTop !== undefined) active.scrollTop = Math.max(0, state.scrollTop)
    if (state.page !== undefined) active.page = Math.max(0, state.page)
  }

  /**
   * Navigates to `file` (like clicking a link in a browser):
   * - Consecutive push of the exact same resolved path is a no-op (returns `false`).
   * - Truncates any forward entries beyond the current index.
   */
  push(file: string): boolean {
    const resolved = path.resolve(file)
    if (this.current?.path === resolved) return false

    if (this.index < this.entries.length - 1) {
      this.entries = this.entries.slice(0, this.index + 1)
    }
    this.entries.push({ path: resolved })
    if (this.entries.length > this.maxEntries) {
      this.entries.shift()
    }
    this.index = this.entries.length - 1
    return true
  }

  back(): HistoryEntry | undefined {
    if (!this.canGoBack) return undefined
    this.index -= 1
    return this.entries[this.index]
  }

  forward(): HistoryEntry | undefined {
    if (!this.canGoForward) return undefined
    this.index += 1
    return this.entries[this.index]
  }

  clear(): void {
    this.entries = []
    this.index = -1
  }
}
