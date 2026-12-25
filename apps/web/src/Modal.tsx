import {
  type ComponentPropsWithoutRef,
  type MouseEvent,
  type Ref,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { reducedMotion } from "./motion";

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
function value(field: Field) {
  if (field instanceof HTMLInputElement && ["checkbox", "radio"].includes(field.type))
    return field.checked;
  if (field instanceof HTMLSelectElement && field.multiple)
    return JSON.stringify(Array.from(field.selectedOptions, (o) => o.value));
  return field.value;
}

// Some browsers do not focus buttons on pointer activation.
let trigger: HTMLElement | null = null;
export function rememberTrigger(event: MouseEvent) {
  trigger = (event.target as Element).closest("button");
  requestAnimationFrame(() => {
    trigger = null;
  });
}

function origin(dialog: HTMLDialogElement, source: Element | null) {
  const rect = source?.getBoundingClientRect();
  if (rect?.width && rect.height && rect.bottom > 0 && rect.top < innerHeight) {
    const target = dialog.getBoundingClientRect();
    const top = Math.max(0, rect.top),
      bottom = Math.min(innerHeight, rect.bottom);
    const x = rect.left + rect.width / 2 - target.left - target.width / 2;
    const y = (top + bottom) / 2 - target.top - target.height / 2;
    return `translate(${x}px,${y}px) scale(${rect.width / target.width},${(bottom - top) / target.height})`;
  }
  return dialog.matches(".drawer:not(.workPopup)")
    ? "translateX(40px)"
    : "translateY(10px) scale(.98)";
}

// Capture the actual card and dialog as two states of one surface. Keeping
// the source in layout preserves scroll position and the return focus target.
function morph(
  dialog: HTMLDialogElement,
  source: HTMLElement,
  closing: boolean,
  done?: () => void,
) {
  const from = closing ? dialog : source,
    to = closing ? source : dialog;
  let cancelled = false;
  from.dataset.morph = "surface";
  to.dataset.morph = "hidden";
  const transition = document.startViewTransition(() => {
    if (cancelled) return;
    from.dataset.morph = "hidden";
    to.dataset.morph = "surface";
  });
  function settle() {
    from.dataset.morph = "hidden";
    delete to.dataset.morph;
  }
  transition.finished.then(() => {
    if (cancelled) return;
    settle();
    done?.();
  });
  return () => {
    cancelled = true;
    transition.skipTransition();
    settle();
  };
}

function outside(e: MouseEvent<HTMLDialogElement>) {
  if (e.target !== e.currentTarget) return false;
  const { left, right, top, bottom } = e.currentTarget.getBoundingClientRect();
  return e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom;
}

export function dismiss(e: MouseEvent<HTMLButtonElement>) {
  e.currentTarget.closest("dialog")?.requestClose();
}

export type ModalHandle = { finish: (after: () => void) => void };
type Props = ComponentPropsWithoutRef<"dialog"> & {
  onDismiss: () => void;
  dirty?: boolean;
  morphFromTrigger?: boolean;
  ref?: Ref<ModalHandle>;
};

export function Modal({
  children,
  onDismiss,
  dirty,
  morphFromTrigger = true,
  ref,
  ...props
}: Props) {
  const panel = useRef<HTMLDialogElement>(null);
  const source = useRef<HTMLElement | null>(null);
  const cancelMorph = useRef<(() => void) | null>(null);
  const animation = useRef<Animation | null>(null);
  const fields = useRef(new WeakMap<Field, ReturnType<typeof value>>());
  const touched = useRef(new Set<Field>());
  const [confirming, confirmDiscard] = useState(false);
  const backdrop = useRef(false);

  useLayoutEffect(() => {
    const dialog = panel.current;
    if (!dialog) return;
    const button = trigger ?? document.activeElement?.closest("button");
    const candidate =
      button?.closest<HTMLElement>(
        ".planGrid article, .personalRow, .workRow, .card, .goal, .track",
      ) ??
      button ??
      null;
    dialog.showModal();
    // Only return to an element we actually morphed from on opening.
    const card =
      morphFromTrigger && candidate?.isConnected && !candidate.contains(dialog) && !reducedMotion()
        ? candidate
        : null;
    source.current = card;
    if (card) {
      if (typeof document.startViewTransition === "function") {
        cancelMorph.current = morph(dialog, card, false);
      } else {
        card.dataset.morph = "hidden";
        animation.current = dialog.animate(
          [{ transform: origin(dialog, card) }, { transform: "none" }],
          { duration: 300, easing: "cubic-bezier(.2,.8,.25,1)" },
        );
      }
    } else if (!reducedMotion()) {
      animation.current = dialog.animate(
        [
          { transform: origin(dialog, null), opacity: 0 },
          { transform: "none", opacity: 1 },
        ],
        { duration: 220, easing: "ease-out" },
      );
    }
    // Team and blueprint options can arrive after the dialog opens.
    function snapshot() {
      dialog?.querySelectorAll<Field>("input,textarea,select").forEach((field) => {
        if (!touched.current.has(field)) fields.current.set(field, value(field));
      });
    }
    snapshot();
    const observer = new MutationObserver(snapshot);
    observer.observe(dialog, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      animation.current?.cancel();
      cancelMorph.current?.();
      if (card) delete card.dataset.morph;
      delete dialog.dataset.morph;
      dialog.close();
    };
  }, []);

  function finish(after: () => void) {
    const dialog = panel.current;
    if (!dialog || dialog.dataset.closing) return;
    dialog.dataset.closing = "true";
    if (reducedMotion()) return after();
    cancelMorph.current?.();
    const card = source.current;
    if (
      card?.isConnected &&
      card.dataset.morph === "hidden" &&
      typeof document.startViewTransition === "function"
    ) {
      cancelMorph.current = morph(dialog, card, true, after);
      return;
    }
    const current = getComputedStyle(dialog);
    const start = { transform: current.transform, opacity: current.opacity };
    const end = { transform: origin(dialog, card), opacity: card ? 1 : 0 };
    animation.current?.cancel();
    animation.current = dialog.animate([start, end], {
      duration: 200,
      easing: "cubic-bezier(.4,0,.7,1)",
      fill: "forwards",
    });
    animation.current.onfinish = () => {
      if (dialog.isConnected) after();
    };
  }
  useImperativeHandle(ref, () => ({ finish }));
  function requestDismiss() {
    if (
      dirty ||
      panel.current?.querySelector('[data-dirty="true"]') ||
      Array.from(touched.current).some(
        (field) => field.isConnected && fields.current.get(field) !== value(field),
      )
    ) {
      confirmDiscard(true);
    } else finish(onDismiss);
  }
  return (
    <>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Native Escape fires cancel. */}
      <dialog
        {...props}
        ref={panel}
        onChangeCapture={(e) => {
          const field = e.target;
          if (
            field instanceof HTMLInputElement ||
            field instanceof HTMLSelectElement ||
            field instanceof HTMLTextAreaElement
          ) {
            if (
              field.closest("dialog") === panel.current &&
              !field.closest(
                "section.subtasks, .graphUI, .editor .workflowSteps, .editor form > section",
              )
            )
              touched.current.add(field);
          }
        }}
        onPointerDown={(e) => {
          backdrop.current = outside(e);
        }}
        onClick={(e) => {
          if (backdrop.current && outside(e)) requestDismiss();
        }}
        onCancel={(e) => {
          e.preventDefault();
          e.stopPropagation();
          requestDismiss();
        }}
      >
        {children}
      </dialog>
      {confirming && (
        <Modal
          className="discardDialog"
          aria-label="Unsaved changes"
          onDismiss={() => confirmDiscard(false)}
        >
          <h2>Discard unsaved changes?</h2>
          <p>Your edits will be lost if you close this window.</p>
          <div>
            <button type="button" className="outline" onClick={() => confirmDiscard(false)}>
              Keep editing
            </button>
            <button
              type="button"
              className="discard"
              onClick={() => {
                confirmDiscard(false);
                finish(onDismiss);
              }}
            >
              Discard changes
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
