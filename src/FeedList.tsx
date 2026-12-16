import { Component, createRef, type ReactElement } from 'react'
import { ArrowUp } from 'lucide-react'

// Only IDs and generic labels. The actual messages stay in the support section.
export type FeedEntry = { id: string; label?: string }
type Props = { entries?: FeedEntry[]; children: ReactElement[] }
type Place = { id: string; top: number; before: boolean }
type Hint = { at: string; before: boolean; ids: string[] }

// The plan (invitations) and the community (messages and posts) arrive separately.
// Measure just before each DOM change, including the second response in either order.
export class FeedList extends Component<Props, { hint?: Hint }, Place | null> {
  state: { hint?: Hint } = {}
  private list = createRef<HTMLElement>()
  private observer?: IntersectionObserver

  getSnapshotBeforeUpdate(prev: Props, previous: { hint?: Hint }): Place | null {
    const list = this.list.current
    const { entries } = this.props
    if (!entries || !list || list.getBoundingClientRect().top >= 0) return null
    // Let inline controls (notably a failed reaction's retry button) reveal
    // themselves when the list and the reading hint have not changed.
    if (
      previous.hint === this.state.hint &&
      prev.entries?.length === entries.length &&
      prev.entries.every((e, i) => e.id === entries[i].id && e.label === entries[i].label)
    )
      return null
    const css = getComputedStyle(document.documentElement)
    const top = parseFloat(css.scrollPaddingTop)
    const bottom = innerHeight - parseFloat(css.scrollPaddingBottom)
    const center = (top + bottom) / 2
    const remaining = new Set(this.props.children.map((row) => row.key))
    let best: Place | null = null
    let distance = Infinity
    for (const row of list.querySelectorAll<HTMLElement>('.post')) {
      const rect = row.getBoundingClientRect()
      if (rect.top >= bottom) break
      const id = row.id.slice('publication-'.length)
      if (rect.bottom <= top || !remaining.has(id)) continue
      const focused = row.contains(document.activeElement)
        ? document.activeElement?.getBoundingClientRect()
        : undefined
      const offset =
        focused && focused.top >= top && focused.bottom <= bottom
          ? -1
          : Math.max(0, rect.top - center, center - rect.bottom)
      if (offset >= distance) continue
      distance = offset
      best = { id, top: rect.top, before: bottom - rect.bottom < 74 && rect.top - top > 74 }
    }
    return best
  }

  componentDidUpdate(prev: Props, _state: unknown, place?: Place | null) {
    if (place) {
      // Some engines already apply scroll anchoring. Only correct the residual.
      const row = document.getElementById('publication-' + place.id)
      if (row) {
        const shift = row.getBoundingClientRect().top - place.top
        if (Math.abs(shift) >= 1) window.scrollBy(0, shift)
      }
    }
    if (prev.entries === this.props.entries) return
    const { hint } = this.state
    const known = new Set(prev.entries?.map((e) => e.id))
    const ids = (this.props.entries ?? [])
      .filter((e) => e.label && (hint?.ids.includes(e.id) || (place && !known.has(e.id))))
      .map((e) => e.id)
    if (!ids.length && !hint) return
    if (
      hint &&
      hint.ids.length === ids.length &&
      hint.ids.every((id, i) => id === ids[i]) &&
      this.props.children.some((row) => row.key === hint.at)
    )
      return
    this.observer?.disconnect()
    const target = ids.length && document.getElementById(ids[0])
    if (!target || !place || target.getBoundingClientRect().top >= 0) {
      this.setState({ hint: undefined })
      return
    }
    this.setState({ hint: { at: place.id, before: place.before, ids } })
    this.observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && this.state.hint?.ids === ids) this.clear()
    })
    this.observer.observe(target)
  }

  componentWillUnmount() {
    this.observer?.disconnect()
  }

  private clear() {
    this.observer?.disconnect()
    this.setState({ hint: undefined })
  }

  render() {
    const { entries, children } = this.props
    const { hint } = this.state
    const rows = [...children]
    if (hint && entries) {
      const at = rows.findIndex((r) => r.key === hint.at)
      const updates = entries.filter((e) => e.label && hint.ids.includes(e.id))
      if (at >= 0 && updates.length) {
        rows.splice(
          at + (hint.before ? 0 : 1),
          0,
          <div className="feed-update" key="update" role="status">
            <button
              type="button"
              onClick={() => {
                const target = document.getElementById(updates[0].id)
                this.clear()
                target?.focus({ preventScroll: true })
                target?.scrollIntoView({ block: 'start' })
              }}
            >
              <ArrowUp size={18} />
              <span>
                {updates[0].label}
                {updates.length > 1 && ' и другие новости'}
              </span>
            </button>
          </div>,
        )
      }
    }
    return (
      <section ref={this.list} className="stack" aria-label="Достижения">
        {rows}
      </section>
    )
  }
}
