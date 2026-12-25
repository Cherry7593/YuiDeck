// Builds elements from plain data. Text always goes in as text, never as HTML, so
// nothing a model or another site writes can become markup.
export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name === "class") element.className = value;
    else if (name === "style") for (const [key, item] of Object.entries(value)) element.style.setProperty(key, item);
    else if (name.startsWith("on")) element.addEventListener(name.slice(2), value);
    else element.setAttribute(name, value === true ? "" : String(value));
  }
  element.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false));
  return element;
}

const signatures = new WeakMap();

// Redraw a section only when its data changed, and keep keyboard focus on the button that
// had it, and the text in a field being typed in. Such a control has a data-key.
export function redraw(container, data, build) {
  const signature = JSON.stringify(data);
  if (signatures.get(container) === signature) return;
  signatures.set(container, signature);
  const active = container.contains(document.activeElement) ? document.activeElement : null;
  const key = active?.dataset.key;
  container.replaceChildren(...[build(data)].flat(Infinity).filter(Boolean));
  const next = key ? container.querySelector(`[data-key="${CSS.escape(key)}"]`) : null;
  if (!next) return;
  if (next instanceof HTMLInputElement) next.value = active.value;
  next.focus();
}
