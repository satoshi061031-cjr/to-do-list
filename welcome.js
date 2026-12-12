(() => {
  const stage = document.querySelector(".welcome-stage");
  if (!stage || !window.DayflyGhost) return;
  const spirits = Array.from(stage.querySelectorAll(".spirit"));
  for (const spirit of spirits) spirit.innerHTML = window.DayflyGhost.outline;
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let target = null;
  let frame = 0;
  let restTimer = 0;

  function render() {
    frame = 0;
    // Measure all faces before writing transforms so pointer events cause one layout read.
    const positions = target && spirits.map(spirit => spirit.getBoundingClientRect());
    spirits.forEach((spirit, index) => {
      let x = 0, y = 0;
      if (target) {
        const rect = positions[index];
        const dx = target.x - (rect.left + rect.width / 2);
        const dy = target.y - (rect.top + rect.height * .36);
        const radius = Math.max(rect.width * .8, Math.hypot(dx, dy));
        x = dx / radius;
        y = dy / radius;
      }
      spirit.style.setProperty("--look-x", (x * 3.7).toFixed(1) + "%");
      spirit.style.setProperty("--look-y", (y * 2).toFixed(1) + "%");
      spirit.style.setProperty("--lean", (x * 5).toFixed(1) + "deg");
    });
  }
  function look(point) {
    target = point;
    if (!frame) frame = requestAnimationFrame(render);
  }
  function rest() {
    clearTimeout(restTimer);
    look(null);
  }
  function track(event) {
    if (motion.matches || !event.isPrimary) return;
    clearTimeout(restTimer);
    look({ x: event.clientX, y: event.clientY });
  }
  window.addEventListener("pointermove", track, { passive: true });
  window.addEventListener("pointerdown", track, { passive: true });
  window.addEventListener("pointerup", event => {
    if (event.isPrimary && event.pointerType !== "mouse" && !motion.matches) restTimer = setTimeout(rest, 850);
  }, { passive: true });
  // Lifting a finger also fires pointerleave. Keep that last glance until its timer ends.
  document.documentElement.addEventListener("pointerleave", event => {
    if (event.pointerType === "mouse") rest();
  });
  window.addEventListener("pointercancel", rest);
  window.addEventListener("blur", rest);
  window.addEventListener("pagehide", rest);
  motion.addEventListener("change", rest);
})();
