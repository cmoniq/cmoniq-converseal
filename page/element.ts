type Child = Node | string | undefined

/** Make an element. Text always becomes text: nothing a message contains turns into markup. */
export function element<Name extends keyof HTMLElementTagNameMap>(
  name: Name,
  attributes: Readonly<Record<string, string | undefined>> = {},
  ...children: readonly Child[]
): HTMLElementTagNameMap[Name] {
  const node = document.createElement(name)
  for (const [key, value] of Object.entries(attributes)) if (value !== undefined) node.setAttribute(key, value)
  node.append(...children.filter((child) => child !== undefined))
  return node
}

/** A button that does something. */
export function button(label: string, onClick: () => void, kind = ""): HTMLButtonElement {
  const node = element("button", { type: "button", class: `lc-button ${kind}`.trim() }, label)
  node.addEventListener("click", onClick)
  return node
}

/** An element that index.html contains. */
export function byId<Kind extends HTMLElement = HTMLElement>(id: string): Kind {
  const node = document.getElementById(id)
  if (!node) throw new Error(`index.html has no element with the id "${id}"`)
  return node as Kind
}
