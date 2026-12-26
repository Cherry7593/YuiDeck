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
// had it, the text in its fields and which details are open. Each of those has a data-key.
export function redraw(container, data, build) {
  const signature = JSON.stringify(data);
  if (signatures.get(container) === signature) return;
  signatures.set(container, signature);
  const key = container.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  const typed = [...container.querySelectorAll("input[data-key]")].map((input) => [input.dataset.key, input.value]);
  const folds = [...container.querySelectorAll("details[data-key]")].map((item) => [item.dataset.key, item.open]);
  const find = (name) => container.querySelector(`[data-key="${CSS.escape(name)}"]`);
  container.replaceChildren(...[build(data)].flat(Infinity).filter(Boolean));
  for (const [name, value] of typed) if (find(name)) find(name).value = value;
  for (const [name, open] of folds) find(name)?.toggleAttribute("open", open);
  if (key) find(key)?.focus();
}
