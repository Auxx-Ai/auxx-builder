/**
 * The application menu's structure, generic over the app's menu names: which actions sit in which
 * submenu, each menu's own entries with their separators, an entry's path and the search over them.
 * Pure and React-free: the app supplies its submenu table and the menus its Help search covers
 * (`createMenuStructure`), and the menu bar, Help search and context menu read the result.
 */

/** What the menu structure reads of an action. */
export interface MenuAction<M extends string = string> {
  id: string
  label: string
  menu: M
  separator?: boolean
  /** Other words the Help search finds the entry by (`ActionDefinition.keywords`). */
  keywords?: readonly string[]
}

export interface MenuSubmenu<A extends MenuAction> {
  menu: A['menu']
  title: string
  has: (action: A) => boolean
  /**
   * The submenu's entry is disabled while its first action is (Export design, without a design);
   * `all`: while every one of its actions is (Image, without an image selected).
   */
  gated?: boolean | 'all'
  /** Shown as one radio group, with `prefix` cut from each label. */
  radio?: { prefix: string }
  /** Cut from the start of each label, whose next letter is then a capital (View › Show). */
  prefix?: string
  /**
   * The submenu stays in the group of the entries around it (File › Open, after New): it draws no
   * separator above itself and gives the entry after it none.
   */
  inline?: boolean
  /** Other words the Help search finds the submenu's entries by (Templates: "profiles"). */
  keywords?: readonly string[]
  /**
   * The colour icon id drawn beside the submenu's row (File › Import, Export, Design: the workspace
   * tile's menu); absent leaves the icon column empty.
   */
  icon?: string
}

/** One entry of a menu: an action, or the submenu its `action` stands for with its `items`. */
export interface MenuEntry<A extends MenuAction> {
  action: A
  submenu?: MenuSubmenu<A>
  items: A[]
  /** A separator is drawn above the entry. */
  separator: boolean
}

/**
 * A predicate for a submenu's `has`: the action's id is one of `ids`.
 */
export const among =
  (...ids: string[]) =>
  (action: { id: string }) =>
    ids.includes(action.id)

/**
 * A menu's entries group by group, as action ids: the menus it lists take their order and their
 * separators (one between two groups) from it instead of the actions' order and `separator`. A
 * submenu's actions stand together; inside a submenu `separator` still draws.
 */
export type MenuLayout<M extends string = string> = Partial<
  Record<M, readonly (readonly string[])[]>
>

/** An entry's label inside its submenu (a radio submenu and a `prefix` cut theirs). */
export const submenuLabel = <A extends MenuAction>(submenu: MenuSubmenu<A>, action: A) => {
  if (submenu.radio) return action.label.replace(submenu.radio.prefix, '')
  if (!submenu.prefix || !action.label.startsWith(submenu.prefix)) return action.label
  const rest = action.label.slice(submenu.prefix.length)
  return rest.charAt(0).toUpperCase() + rest.slice(1)
}

/** Whether the submenu's entry is disabled (`MenuSubmenu.gated`); `items` are its actions. */
export const submenuDisabled = <A extends MenuAction & { disabled?: boolean }>(
  submenu: MenuSubmenu<A>,
  items: readonly A[],
) =>
  submenu.gated === 'all'
    ? items.every((item) => item.disabled)
    : !!submenu.gated && !!items[0]?.disabled

/** Entries of plain actions, with no submenu and no separator (a context menu's own lists). */
export const plainMenuEntries = <A extends MenuAction>(actions: readonly A[]): MenuEntry<A>[] =>
  actions.map((action) => ({ action, items: [], separator: false }))

/**
 * The menu structure of one app. `submenus`: each holds the actions of its `menu` that `has`
 * matches and takes the place of the first of them. `searchMenus`: the menus the Help search covers.
 * `layout`: the order and groups of the menus it lists (`MenuLayout`).
 */
export function createMenuStructure<A extends MenuAction>(
  submenus: readonly MenuSubmenu<A>[],
  searchMenus: readonly A['menu'][],
  layout: MenuLayout<A['menu']> = {},
) {
  const submenuOf = (action: A) =>
    submenus.find((submenu) => submenu.menu === action.menu && submenu.has(action))

  /** Where the layout puts each action of its menus: its group and its place in the menu. */
  const places = new Map<string, { group: number; rank: number }>()
  for (const [menu, groups] of Object.entries(layout) as [
    string,
    readonly (readonly string[])[],
  ][]) {
    let rank = 0
    groups.forEach((ids, group) =>
      ids.forEach((id) => places.set(`${menu}\n${id}`, { group, rank: rank++ })),
    )
  }
  const placeOf = (action: A) => places.get(`${action.menu}\n${action.id}`)

  /** The actions of `menu` in menu order: the layout's where it lists the menu, else as given. */
  const ofMenu = (actions: A[], menu: A['menu']) => {
    const own = actions.filter((a) => a.menu === menu)
    if (!layout[menu]) return own
    const rank = (action: A) => placeOf(action)?.rank ?? Number.MAX_SAFE_INTEGER
    return own
      .map((action, index) => ({ action, index }))
      .sort((a, b) => rank(a.action) - rank(b.action) || a.index - b.index)
      .map(({ action }) => action)
  }

  /** The actions of the submenu `action` sits in, in menu order. */
  const submenuItems = (actions: A[], action: A) => {
    const submenu = submenuOf(action)
    return submenu ? ofMenu(actions, action.menu).filter((a) => submenu.has(a)) : []
  }

  /**
   * A menu's own entries in order: of a submenu's actions the first stands for the submenu.
   * Submenus in a row are one block, with a separator around it and none inside. A menu the layout
   * lists has a separator between two of its groups instead.
   */
  function menuEntries(actions: A[], menu: A['menu']): MenuEntry<A>[] {
    const own = ofMenu(actions, menu).filter(
      (a) => !submenuOf(a) || submenuItems(actions, a)[0] === a,
    )
    return own.map((action, index) => {
      const submenu = submenuOf(action)
      if (layout[menu])
        return {
          action,
          submenu,
          items: submenuItems(actions, action),
          separator: index > 0 && placeOf(action)?.group !== placeOf(own[index - 1])?.group,
        }
      const before = index > 0 ? submenuOf(own[index - 1]) : undefined
      const afterSubmenu = !!before && !before.inline
      return {
        action,
        submenu,
        items: submenuItems(actions, action),
        separator: submenu
          ? !submenu.inline && index > 0 && !afterSubmenu
          : !!action.separator || afterSubmenu,
      }
    })
  }

  /** Where an entry sits: `View › Show`. */
  const menuPath = (action: A) => {
    const submenu = submenuOf(action)
    return submenu ? `${action.menu} › ${submenu.title}` : action.menu
  }

  /**
   * The menu entries matching `query`: every word of it is in the entry's label or path, among its
   * own or its submenu's `keywords`, or in `placeOf`'s text (the entry's ribbon place, *Tab ›
   * Group*). Entries whose label starts with the query come first, then those with a word starting
   * with it.
   */
  function searchMenuActions(
    actions: A[],
    query: string,
    placeOf?: (action: A) => string | undefined,
  ): A[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return []
    const whole = words.join(' ')
    const rank = (action: A) => {
      const label = action.label.toLowerCase()
      return label.startsWith(whole)
        ? 0
        : label.split(/[\s:/]+/).some((w) => w.startsWith(words[0]))
          ? 1
          : 2
    }
    return actions
      .filter((action) => searchMenus.includes(action.menu))
      .filter((action) => {
        const keywords = [...(submenuOf(action)?.keywords ?? []), ...(action.keywords ?? [])].join(
          ' ',
        )
        const place = placeOf?.(action) ?? ''
        const text = `${action.label} ${menuPath(action)} ${keywords} ${place}`.toLowerCase()
        return words.every((word) => text.includes(word))
      })
      .map((action, index) => ({ action, index, rank: rank(action) }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map((entry) => entry.action)
  }

  /**
   * The entries of `menu` that `keep` takes, in the menu's order and grouping (the right-click
   * menu): a submenu keeps the actions `keep` takes and is dropped without any; a separator stands
   * between two kept entries of different groups of the full menu, so a group whose first entry is
   * left out still starts with one.
   */
  function filteredMenuEntries(
    actions: A[],
    menu: A['menu'],
    keep: (action: A) => boolean,
  ): MenuEntry<A>[] {
    const kept: MenuEntry<A>[] = []
    let group = 0
    let lastGroup = -1
    for (const entry of menuEntries(actions, menu)) {
      if (entry.separator) group++
      const items = entry.submenu ? entry.items.filter(keep) : []
      if (entry.submenu ? !items.length : !keep(entry.action)) continue
      kept.push({
        action: entry.submenu ? items[0] : entry.action,
        submenu: entry.submenu,
        items,
        separator: kept.length > 0 && group !== lastGroup,
      })
      lastGroup = group
    }
    return kept
  }

  /**
   * Where the layout and the actions disagree: an action of a listed menu the layout leaves out
   * (one with no surface is keys only, its `menu` only a heading in Preferences), an id it lists
   * twice or that no action of the menu has, a submenu whose actions do not stand together. Empty
   * when it places every action once.
   */
  function layoutProblems(
    actions: readonly (Pick<A, 'id' | 'menu'> & { readonly surfaces?: readonly string[] })[],
  ): string[] {
    const problems: string[] = []
    for (const [menu, groups] of Object.entries(layout) as [
      A['menu'],
      readonly (readonly string[])[],
    ][]) {
      const ids = groups.flat()
      const own = actions.filter((a) => a.menu === menu)
      for (const id of ids) {
        if (ids.indexOf(id) !== ids.lastIndexOf(id)) problems.push(`${menu}: ${id} is listed twice`)
        if (!own.some((a) => a.id === id)) problems.push(`${menu}: no action ${id}`)
      }
      for (const action of own)
        if (!ids.includes(action.id) && action.surfaces?.length !== 0)
          problems.push(`${menu}: ${action.id} is not in the layout`)
      const titles = ids
        .map((id) => own.find((a) => a.id === id))
        .map((action) => (action ? (submenuOf(action as A)?.title ?? '') : ''))
      titles.forEach((title, index) => {
        if (title && titles.indexOf(title) !== index && titles[index - 1] !== title)
          problems.push(`${menu}: the actions of ${title} do not stand together`)
      })
    }
    return [...new Set(problems)]
  }

  return {
    submenuOf,
    submenuLabel,
    menuEntries,
    menuPath,
    searchMenuActions,
    filteredMenuEntries,
    layoutProblems,
  }
}

/** One app's menu structure, as `createMenuStructure` makes it (the menu bar and Help search read it). */
export type MenuStructure<A extends MenuAction> = ReturnType<typeof createMenuStructure<A>>
