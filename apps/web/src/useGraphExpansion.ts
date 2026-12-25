import { useLayoutEffect, useRef, useState } from "react";
import { reducedMotion } from "./motion";

// Promote the existing graph to the browser's top layer, including inside a
// blueprint dialog. Its original slot keeps the page at the same scroll offset.
export function useGraphExpansion() {
  const slot = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const closing = useRef(false);
  const canvasWidth = useRef<number | undefined>(undefined);
  const animation = useRef<Animation | null>(null);
  const afterClose = useRef<(() => void) | undefined>(undefined);

  function restore(after?: () => void) {
    if (!expanded) return after?.();
    if (closing.current) return;
    closing.current = true;
    afterClose.current = after;
    const motion = animation.current;
    if (!motion || reducedMotion()) return setExpanded(false);
    motion.onfinish = () => setExpanded(false);
    motion.reverse();
  }

  useLayoutEffect(() => {
    const node = panel.current;
    const holder = slot.current;
    if (!expanded || !node || !holder) {
      if (!closing.current) return;
      closing.current = false;
      const after = afterClose.current;
      afterClose.current = undefined;
      if (after) return after();
      // WebKit finishes moving focus out of the popover after it is hidden.
      const frame = requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
      return () => cancelAnimationFrame(frame);
    }
    const before = node.getBoundingClientRect();
    holder.style.height = `${before.height}px`;
    node.popover = "manual";
    node.showPopover();
    button.current?.focus({ preventScroll: true });
    const inactive: HTMLElement[] = [];
    for (
      let child: HTMLElement = holder;
      child.parentElement && child !== document.body;
      child = child.parentElement
    ) {
      for (const sibling of child.parentElement.children) {
        if (sibling instanceof HTMLElement && sibling !== child && !sibling.inert) {
          sibling.inert = true;
          inactive.push(sibling);
        }
      }
    }
    if (!reducedMotion()) {
      const end = node.getBoundingClientRect();
      canvasWidth.current = node.querySelector<HTMLElement>(".graphCanvas")?.clientWidth;
      animation.current = node.animate(
        [
          {
            transform: `translate(${before.left}px, ${before.top}px)`,
            width: `${before.width}px`,
            height: `${before.height}px`,
            borderRadius: "16px",
          },
          {
            transform: "none",
            width: `${end.width}px`,
            height: `${end.height}px`,
            borderRadius: "0px",
          },
        ],
        { duration: 320, easing: "cubic-bezier(.22,.78,.22,1)" },
      );
      animation.current.onfinish = () => {
        canvasWidth.current = undefined;
      };
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (CSS.supports("selector(select:open)") && node?.querySelector("select:open")) return;
      event.preventDefault();
      event.stopPropagation();
      restore();
    }
    window.addEventListener("keydown", handleEscape, true);
    return () => {
      window.removeEventListener("keydown", handleEscape, true);
      animation.current?.cancel();
      animation.current = null;
      canvasWidth.current = undefined;
      for (const sibling of inactive) sibling.inert = false;
      if (node.matches(":popover-open")) node.hidePopover();
      node.removeAttribute("popover");
      holder.style.removeProperty("height");
    };
  }, [expanded]);
  return {
    slot,
    canvasWidth,
    panel,
    button,
    expanded,
    restore,
    toggle: () => (expanded ? restore() : setExpanded(true)),
  };
}
