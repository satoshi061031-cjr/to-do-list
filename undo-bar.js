/**
 * Shared undo bar for reversible actions (Todo, Tally, Calendar).
 * One bar at a time; a new offer replaces the pending one.
 */
(function () {
  const VISIBLE_MS = 6000;

  let bar = null;
  let textEl = null;
  let actionEl = null;
  let timer = null;
  let leaving = null;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  /** @type {null | (() => void)} */
  let pendingUndo = null;

  function ensureBar() {
    if (bar && bar.isConnected) return bar;
    bar = document.createElement("div");
    bar.id = "undo-bar";
    bar.className = "undo-bar";
    bar.setAttribute("role", "status");
    bar.setAttribute("aria-live", "polite");
    bar.hidden = true;

    textEl = document.createElement("span");
    textEl.className = "undo-bar-text";

    actionEl = document.createElement("button");
    actionEl.type = "button";
    actionEl.className = "undo-bar-action";
    actionEl.textContent = "Undo";
    actionEl.addEventListener("click", runUndo);

    const tick = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    tick.setAttribute("viewBox", "0 0 20 20");
    tick.setAttribute("aria-hidden", "true");
    tick.innerHTML = '<path d="m4 10 4 4 8-8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>';
    bar.append(tick, textEl, actionEl);
    document.body.appendChild(bar);
    return bar;
  }

  function clearTimer() {
    if (timer === null) return;
    window.clearTimeout(timer);
    timer = null;
  }

  function reposition() {
    if (!bar || bar.hidden) return;
    const header = document.querySelector(".page-action-cluster")?.getBoundingClientRect();
    const modes = document.getElementById("tally-view-switch")?.getBoundingClientRect();
    const compact = document.body.classList.contains("has-mobile-dock") || innerWidth < 820;
    // Stay below the phone actions even with a native top inset.
    const retry = document.querySelector(".workspace-save-status button:not([hidden])")?.getBoundingClientRect();
    const bottom = Math.max(header?.bottom || 0, modes?.bottom || 0, retry?.bottom || 0);
    const edge = compact && bottom > 0 && bottom < innerHeight / 3 ? bottom + 6 : 0;
    bar.style.setProperty("--undo-edge", edge + "px");
    bar.classList.toggle("undo-local", window.DailySpaceView?.owner() === "guest");
  }

  function hide(immediate = false) {
    clearTimer();
    pendingUndo = null;
    if (!bar) return;
    leaving?.remove();
    leaving = null;
    if (!bar.hidden && !immediate && !reduced.matches && bar.animate) {
      const ghost = bar.cloneNode(true);
      ghost.removeAttribute("id"); ghost.removeAttribute("role"); ghost.removeAttribute("aria-live");
      ghost.setAttribute("aria-hidden", "true"); ghost.inert = true;
      ghost.style.animation = "none";
      bar.after(ghost);
      leaving = ghost;
      const animation = ghost.animate([{ opacity: 1 }, { opacity: 0, translate: "0 -6px" }],
        { duration: 155, easing: "ease-in" });
      const remove = () => { ghost.remove(); if (leaving === ghost) leaving = null; };
      animation.finished.then(remove, remove);
    }
    bar.hidden = true;
    textEl.textContent = "";
  }

  function runUndo() {
    const undo = pendingUndo;
    hide();
    if (typeof undo === "function") undo();
  }

  /**
   * @param {string} message English message; translated through DailySpaceI18n.
   * @param {null | (() => void)} onUndo Optional reversal of the last action.
   */
  function show(message, onUndo) {
    ensureBar();
    hide(true);
    void bar.offsetWidth;
    const owner = window.DailySpaceView?.owner();
    pendingUndo = onUndo ? () => { if (window.DailySpaceView?.owner() === owner) onUndo(); } : null;
    actionEl.hidden = !pendingUndo;
    bar.classList.toggle("undo-notice", !pendingUndo);
    textEl.textContent = message;
    bar.hidden = false;
    reposition();
    if (window.DailySpaceI18n && typeof window.DailySpaceI18n.apply === "function") {
      window.DailySpaceI18n.apply(bar);
    }
    timer = window.setTimeout(hide, pendingUndo ? VISIBLE_MS : 2600);
  }

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !bar || bar.hidden) return;
    hide();
  });

  function offer(message, onUndo) {
    if (typeof onUndo === "function") show(message, onUndo);
  }
  window.addEventListener("resize", reposition);
  window.addEventListener("daily-space-auth-updated", () => hide(true));
  window.addEventListener("pagehide", () => hide(true));
  reduced.addEventListener("change", () => leaving?.remove());
  window.DailySpaceUndo = { offer, hide, reposition, notify: message => show(message, null) };
})();
