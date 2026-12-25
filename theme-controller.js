/* ComfortStudy — preferência de aparência, sem alterar a sessão ou dados de estudos. */
(function () {
  "use strict";
  const root = document.documentElement;
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const modes = ["auto", "light", "dark"];
  const themes = ["blue", "violet", "green", "rose"];
  let pendingMode = null;
  let initialCloudReady = false;
  function get(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }
  function parse(raw) {
    try { return JSON.parse(raw); } catch (_) { return raw; }
  }
  function prefs() {
    const value = parse(get("comfortAppearance"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  }
  // O Firestore restaura strings com aspas JSON; ambos os formatos são válidos.
  function readMode() {
    const saved = parse(get("comfortTheme"));
    const preferred = prefs().mode;
    return modes.includes(saved) ? saved : modes.includes(preferred) ? preferred : "auto";
  }
  function apply(mode) {
    const dark = mode === "dark" || (mode === "auto" && media.matches);
    root.dataset.mode = dark ? "dark" : "light";
    root.dataset.modePreference = mode;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? "#10182c" : "#f2f5fc";
    const picker = document.getElementById("appearanceMode");
    if (picker) picker.value = mode;
    const toggle = document.getElementById("comfortThemeToggle");
    if (toggle) {
      const caption = dark ? "Ativar modo claro" : "Ativar modo escuro";
      toggle.setAttribute("aria-label", caption);
      toggle.setAttribute("aria-pressed", String(dark));
      toggle.title = caption;
      const symbol = toggle.querySelector(".theme-symbol");
      if (symbol) symbol.textContent = dark ? "☼" : "☾";
    }
  }
  function refresh() {
    const theme = prefs().theme;
    root.dataset.theme = themes.includes(theme) ? theme : "blue";
    apply(pendingMode || readMode());
  }
  function persist(mode) {
    try { localStorage.setItem("comfortTheme", mode); } catch (_) { /* Preferência nesta página ainda funciona. */ }
  }
  function setMode(mode) {
    if (!modes.includes(mode)) return;
    // Se houver uma escolha durante a hidratação, reaplique só essa ação do usuário quando a conta carregar.
    pendingMode = initialCloudReady ? null : mode;
    persist(mode);
    apply(mode);
  }
  function finishCloud() {
    if (initialCloudReady) return;
    initialCloudReady = true;
    if (pendingMode !== null) {
      persist(pendingMode);
      pendingMode = null;
    }
    refresh();
  }
  window.ComfortTheme = { readMode, refresh, setMode };
  refresh(); // Antes dos estilos, evita a troca brusca de fundo no primeiro quadro.
  function init() {
    refresh();
    document.getElementById("comfortThemeToggle")?.addEventListener("click", () => {
      setMode(root.dataset.mode === "dark" ? "light" : "dark");
    });
    document.getElementById("appearanceMode")?.addEventListener("change", event => setMode(event.target.value));
    const ready = window.comfortCloudReady;
    if (ready && typeof ready.then === "function") ready.then(finishCloud, finishCloud);
    else finishCloud();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
  window.addEventListener("comfort-cloud-ready", () => { finishCloud(); refresh(); });
  window.addEventListener("storage", event => {
    if (event.key === null || event.key === "comfortTheme" || event.key === "comfortAppearance") refresh();
  });
  if (media.addEventListener) media.addEventListener("change", refresh);
  else if (media.addListener) media.addListener(refresh);
})();
