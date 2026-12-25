import { useLayoutEffect, useRef } from "react";

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Compare committed positions so browser history and keyboard navigation follow the same order.
export function useTabSlide<T extends HTMLElement = HTMLDivElement>(
  index: number,
  vertical = false,
) {
  const previous = useRef(index);
  const panel = useRef<T>(null);
  useLayoutEffect(() => {
    const direction = Math.sign(index - previous.current);
    previous.current = index;
    if (!direction || !panel.current || reducedMotion()) return;
    const animation = panel.current.animate(
      [
        { translate: vertical ? `0 ${direction * 14}px` : `${direction * 12}px 0`, opacity: 0.45 },
        { translate: "0 0", opacity: 1 },
      ],
      { duration: 200, easing: "cubic-bezier(0.2, 0.75, 0.25, 1)" },
    );
    return () => animation.cancel();
  }, [index, vertical]);
  return panel;
}
