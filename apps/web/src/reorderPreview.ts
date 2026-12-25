import type { NodeSpec } from "../../../packages/workflow/src/plan";

// Measure once. Hit testing the animated positions instead would repeatedly
// swap the same two items under a stationary cursor.
export function reorderPreview(source: HTMLElement, steps: NodeSpec[], from: number) {
  const grid = source.parentElement;
  if (!grid) return null;
  const top = grid.getBoundingClientRect().top;
  const item = steps[from];
  const cards = Array.from(grid.querySelectorAll<HTMLElement>(":scope > [data-step]"))
    .filter((el) => {
      const other = steps[Number(el.dataset.step)];
      return other.gate === item.gate;
    })
    .map((el) => {
      const bounds = el.getBoundingClientRect();
      return {
        el,
        index: Number(el.dataset.step),
        top: bounds.top - top,
        bottom: bounds.bottom - top,
        height: bounds.height,
      };
    });
  const start = cards.findIndex((c) => c.el === source);
  const gap = parseFloat(getComputedStyle(grid).rowGap) || 0;
  let current = -1;
  function clear() {
    if (current === -1) return;
    current = -1;
    delete source.dataset.placeholder;
    for (const { el } of cards) {
      delete el.dataset.shifting;
      el.style.removeProperty("--preview-y");
    }
  }
  const at = (clientX: number, clientY: number) => {
    const rect = grid.getBoundingClientRect();
    const y = clientY - rect.top;
    if (
      start < 0 ||
      clientX < rect.left ||
      clientX > rect.right ||
      y < cards[0].top ||
      y > cards[cards.length - 1].bottom
    )
      return;
    // Move once the pointer crosses into the adjacent card, leaving a
    // small threshold at each edge for grips, connectors and uneven heights.
    let target = start;
    while (
      target < cards.length - 1 &&
      y >= cards[target + 1].top + Math.min(32, cards[target + 1].height / 3)
    )
      target++;
    while (target > 0 && y <= cards[target - 1].bottom - Math.min(32, cards[target - 1].height / 3))
      target--;
    const destination = cards[target];
    if (item.parent !== null && item.kind !== steps[destination.index].kind) return;
    if (target !== current) {
      current = target;
      source.dataset.placeholder = "true";
      const distance = cards[start].height + gap;
      cards.forEach(({ el }, i) => {
        let delta = 0;
        if (i === start)
          delta =
            target > start
              ? destination.bottom - cards[start].bottom
              : destination.top - cards[start].top;
        else if (i > start && i <= target) delta = -distance;
        else if (i < start && i >= target) delta = distance;
        el.dataset.shifting = "true";
        el.style.setProperty("--preview-y", `${delta}px`);
      });
    }
    return destination.index;
  };
  return { at, clear };
}
