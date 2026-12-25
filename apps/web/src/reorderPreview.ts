import { flushSync } from "react-dom";
import type { NodeSpec } from "../../../packages/workflow/src/plan";

type Gate = NodeSpec["gate"];
type Actions = {
  phase: (gate?: Gate) => void;
  highlight: (index: number | null) => void;
  move: (from: number, to: number, inside: boolean) => void;
  place?: (from: number, gate: Gate) => void;
};

export function reorderPreview(
  down: PointerEvent,
  handle: HTMLElement,
  steps: NodeSpec[],
  from: number,
  actions: Actions,
) {
  const card = handle.closest<HTMLElement>(".stepCard");
  const parent = card?.parentElement;
  const workflow = handle.closest<HTMLElement>(".workflowSteps");
  if (!card || !parent || !workflow) return null;
  const source = card,
    grid = parent,
    list = workflow;
  const scroller = list.closest("dialog");
  const item = steps[from];
  const getCards = () =>
    Array.from(grid.querySelectorAll<HTMLElement>(":scope > [data-step]")).filter(
      (el) => steps[Number(el.dataset.step)].gate === item.gate,
    );
  // Hit-test the original slots, independent of the moving cards and dialog scroll.
  const top = grid.getBoundingClientRect().top;
  const cards = getCards().map((el) => {
    const rect = el.getBoundingClientRect();
    return {
      el,
      index: Number(el.dataset.step),
      top: rect.top - top,
      bottom: rect.bottom - top,
      height: rect.height,
    };
  });
  const start = cards.findIndex((c) => c.el === source);
  if (start < 0) return null;
  const distance = cards[start].height + (parseFloat(getComputedStyle(grid).rowGap) || 0);
  const controller = new AbortController();
  const { signal } = controller;
  let active = false;
  let pointer = down;
  let frame = 0;
  let slot = start;
  let drop: (() => void) | undefined;
  function shift(target: number) {
    if (slot === target) return;
    slot = target;
    cards.forEach(({ el }, i) => {
      if (i === start) return;
      const delta = i > start && i <= target ? -distance : i < start && i >= target ? distance : 0;
      el.style.setProperty("--preview-y", `${delta}px`);
    });
  }
  function update() {
    const { clientX: x, clientY: y } = pointer;
    const rect = grid.getBoundingClientRect();
    const local = y - rect.top;
    // Keep the dragged card under the pointer without growing the scroll area.
    const delta = Math.max(
      -cards[start].top,
      Math.min(rect.height - cards[start].bottom, local - (down.clientY - top)),
    );
    source.style.setProperty("--lift-y", `${delta}px`);
    const hit = document.elementFromPoint(x, y);
    const stage = hit?.closest<HTMLElement>(".workflowStage[data-gate]");
    drop = undefined;
    if (stage && list.contains(stage)) {
      shift(start);
      actions.highlight(Number(stage.dataset.marker));
      drop = () => actions.place?.(from, stage.dataset.gate as Gate);
      return;
    }
    const checkpoint = hit?.closest<HTMLElement>(".step-checkpoint");
    if (item.kind === "task" && item.parent === null && checkpoint && list.contains(checkpoint)) {
      const to = Number(checkpoint.dataset.step);
      shift(start);
      actions.highlight(to);
      drop = () => actions.move(from, to, true);
      return;
    }
    if (
      x >= rect.left - 12 &&
      x <= rect.right + 12 &&
      local >= cards[0].top - 6 &&
      local <= cards[cards.length - 1].bottom + 6
    ) {
      let target = start;
      while (
        target < cards.length - 1 &&
        local >= cards[target + 1].top + Math.min(28, cards[target + 1].height / 3)
      )
        target++;
      while (
        target > 0 &&
        local <= cards[target - 1].bottom - Math.min(28, cards[target - 1].height / 3)
      )
        target--;
      const to = cards[target].index;
      if (item.parent === null || item.kind === steps[to].kind) {
        shift(target);
        actions.highlight(null);
        if (target !== start) drop = () => actions.move(from, to, false);
        return;
      }
    }
    shift(start);
    let dest = hit?.closest<HTMLElement>("[data-step]");
    if (item.parent === null) dest = hit?.closest<HTMLElement>(".workflowSteps > [data-step]");
    const to = Number(dest?.dataset.step);
    if (dest && list.contains(dest) && dest !== source && !source.contains(dest)) {
      actions.highlight(to);
      drop = () =>
        actions.move(
          from,
          to,
          item.kind === "task" && item.parent !== null && steps[to].kind !== "task",
        );
    } else actions.highlight(null);
  }
  function scroll() {
    if (!scroller) return;
    const rect = scroller.getBoundingClientRect();
    const y = pointer.clientY;
    const speed = Math.max(0, y - rect.bottom + 44) - Math.max(0, rect.top + 44 - y);
    if (speed) {
      scroller.scrollTop += Math.max(-15, Math.min(15, speed / 3));
      update();
    }
    frame = requestAnimationFrame(scroll);
  }
  function move(e: PointerEvent) {
    if (e.pointerId !== down.pointerId) return;
    pointer = e;
    if (!active) {
      if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 5) return;
      active = true;
      handle.setPointerCapture(e.pointerId);
      list.dataset.dragging = "";
      source.dataset.lifted = "";
      for (const { el } of cards) if (el !== source) el.dataset.shifting = "";
      if (item.parent === null) flushSync(() => actions.phase(item.gate));
      frame = requestAnimationFrame(scroll);
    }
    update();
  }
  function finish(commit = false) {
    if (signal.aborted) return;
    controller.abort();
    cancelAnimationFrame(frame);
    if (!active) return;
    // A pointer release on the captured summary also generates a click.
    handle.addEventListener("click", suppress, true);
    function suppress(e: MouseEvent) {
      e.preventDefault();
      e.stopPropagation();
    }
    setTimeout(() => handle.removeEventListener("click", suppress, true), 0);
    const positions = cards.map((c) => c.el.getBoundingClientRect().top);
    delete list.dataset.dragging;
    delete source.dataset.lifted;
    source.style.removeProperty("--lift-y");
    for (const { el } of cards) {
      delete el.dataset.shifting;
      el.style.removeProperty("--preview-y");
    }
    actions.phase(undefined);
    actions.highlight(null);
    if (commit && drop) flushSync(drop);
    // Carry any unfinished slide across React's reorder, including quick releases.
    if (commit && drop && slot === start) return;
    if (!grid.isConnected || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const after = getCards();
    if (after.length !== cards.length) return;
    if (commit && drop) positions.splice(slot, 0, ...positions.splice(start, 1));
    after.forEach((el, i) => {
      const offset = positions[i] - el.getBoundingClientRect().top;
      if (Math.abs(offset) > 1)
        el.animate([{ translate: `0 ${offset}px` }, { translate: "0 0px" }], {
          duration: 190,
          easing: "ease-out",
        });
    });
  }
  const cancel = () => finish();
  window.addEventListener("pointermove", move, { signal });
  window.addEventListener(
    "pointerup",
    (e) => {
      if (e.pointerId !== down.pointerId) return;
      if (active) {
        pointer = e;
        update();
      }
      finish(true);
    },
    { signal },
  );
  window.addEventListener("pointercancel", cancel, { signal });
  window.addEventListener("blur", cancel, { signal });
  window.addEventListener(
    "keydown",
    (e) => {
      if (active && e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    },
    { signal, capture: true },
  );
  return cancel;
}
