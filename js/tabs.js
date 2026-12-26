// The tabs under the lanes. One panel shows at a time, and the arrow keys move between tabs.
const tabs = () => [...document.querySelectorAll('#tools [role="tab"]')].filter((tab) => !tab.hidden);
const panelOf = (tab) => document.getElementById(tab.getAttribute("aria-controls"));

function select(chosen) {
  for (const tab of tabs()) {
    const on = tab === chosen;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
    panelOf(tab).hidden = !on;
  }
}

// Show one panel, bring it into view and mark it for a moment. Used by the top bar.
export function openTab(id) {
  const tab = tabs().find((item) => item.getAttribute("aria-controls") === id);
  if (!tab) return;
  select(tab);
  tab.focus({ preventScroll: true });
  const panel = panelOf(tab);
  document.getElementById("tools").scrollIntoView({ block: "start" });
  panel.classList.remove("is-called");
  void panel.offsetWidth; // restarts the animation when the same button is pressed twice
  panel.classList.add("is-called");
}

export function startTabs() {
  const list = document.querySelector('#tools [role="tablist"]');
  list.addEventListener("click", (event) => {
    const tab = event.target.closest('[role="tab"]');
    if (tab) select(tab);
  });
  list.addEventListener("keydown", (event) => {
    const all = tabs();
    const at = all.indexOf(document.activeElement);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (at < 0 || next === undefined) return;
    event.preventDefault();
    const tab = all[(next + all.length) % all.length];
    select(tab);
    tab.focus();
  });
  for (const button of document.querySelectorAll("[data-open-tab]")) button.addEventListener("click", () => openTab(button.dataset.openTab));
  const followHash = () => location.hash && openTab(location.hash.slice(1));
  window.addEventListener("hashchange", followHash);
  followHash();
}
