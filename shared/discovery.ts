import { canStart, type State } from './model.js'

export type CatalogFilter = { query: string; following: boolean; available: boolean }
export const fullCatalog: CatalogFilter = { query: '', following: false, available: false }
export const invitations: CatalogFilter = { query: '', following: true, available: true }

export function searchText(value: string) {
  return value.trim().normalize('NFC').toLocaleLowerCase('ru').replaceAll('ё', 'е').replace(/\s+/gu, ' ')
}

export function discover(
  state: Pick<State, 'today' | 'items' | 'publicChallenges' | 'followedAuthors'>,
  filter: CatalogFilter,
) {
  const needle = searchText(filter.query)
  if (!needle && !filter.following && !filter.available) return state.publicChallenges
  const followed = filter.following && new Set(state.followedAuthors)
  // An archived participation can be restored. It cannot be joined again.
  const taken = filter.available && new Set(state.items.map((item) => item.challenge))
  return state.publicChallenges.filter((c) => {
    if (followed && !followed.has(c.author.id)) return false
    if (taken && (taken.has(c.id) || !canStart(c, state.today))) return false
    return (
      !needle ||
      [c.plan.title, c.description, c.author.name, ...(c.rules?.stages ?? [])].some((value) =>
        searchText(value).includes(needle),
      )
    )
  })
}
