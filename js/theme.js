// Runs before the first paint, so a saved theme never flashes.
(() => {
  let saved = null;
  try {
    saved = localStorage.getItem("yuideck-theme");
  } catch {
    // Storage is blocked. Keep the default.
  }
  document.documentElement.dataset.theme = saved === "light" ? "light" : "dark";
})();
