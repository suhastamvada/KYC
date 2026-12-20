(function () {
  var KEY = "kyc-theme";
  var MANUAL = "kyc-theme-manual";
  var SEEN = "kyc-theme-seen";

  function systemTheme() {
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }

  function read(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  function write(key, value) {
    try { localStorage.setItem(key, value); } catch (e) {}
  }

  function resolveTheme() {
    var stored = read(KEY);
    var manual = read(MANUAL) === "1";
    if (manual && (stored === "light" || stored === "dark")) return stored;
    if (read(SEEN) === "1") return systemTheme();
    return "light";
  }

  function apply(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.style.colorScheme = theme;
    var btn = document.getElementById("btn-theme");
    if (btn) {
      btn.setAttribute("aria-pressed", theme === "dark" ? "true" : "false");
      btn.setAttribute("aria-label", theme === "dark" ? "Switch to light mode" : "Switch to dark mode");
    }
  }

  window.kycApplyTheme = apply;
  window.kycResolveTheme = resolveTheme;

  var firstVisit = read(SEEN) !== "1";
  apply(firstVisit && read(MANUAL) !== "1" ? "light" : resolveTheme());
  write(SEEN, "1");

  document.addEventListener("DOMContentLoaded", function () {
    apply(document.documentElement.getAttribute("data-theme") || "light");
    var btn = document.getElementById("btn-theme");
    if (btn) {
      btn.addEventListener("click", function () {
        var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
        write(KEY, next);
        write(MANUAL, "1");
        apply(next);
      });
    }
    if (window.matchMedia) {
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function () {
        if (read(MANUAL) === "1") return;
        apply(systemTheme());
      });
    }
  });
})();
