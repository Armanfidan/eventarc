import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

export function Expandable({
  open,
  id,
  className,
  render,
}: {
  open: boolean;
  id?: string;
  className: string;
  render: () => ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(open);
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    if (open) {
      setMounted(true);
      // Let the collapsed controls paint before the browser calculates their full height.
      const frame = requestAnimationFrame(() => {
        element.getBoundingClientRect();
        element.dataset.expanded = "true";
      });
      return () => cancelAnimationFrame(frame);
    }
    delete element.dataset.expanded;
    if (!mounted) return;
    // Keep the contents for the closing transition, then release the form controls.
    const transitions = panel.current?.getAnimations() ?? [];
    if (!transitions.length) {
      setMounted(false);
      return;
    }
    let cancelled = false;
    Promise.allSettled(transitions.map((t) => t.finished)).then(() => {
      if (!cancelled) setMounted(false);
    });
    return () => {
      cancelled = true;
    };
  }, [open, mounted]);
  if (!open && !mounted) return null;
  return (
    <div className={className} ref={panel} id={id} inert={!open}>
      <div>{render()}</div>
    </div>
  );
}
