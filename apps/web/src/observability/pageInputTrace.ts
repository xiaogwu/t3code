import * as Effect from "effect/Effect";

import { runtime } from "../lib/runtime";

// Diagnoses the desktop freeze where clicks reach the page (desktop.window.focusInput)
// but nothing responds: shows whether Blink dispatches them, and to which element.
const describe = (node: EventTarget | Element | null | undefined) => {
  if (!(node instanceof Element)) return node ? String(node.constructor?.name) : "none";
  const slot = node.getAttribute("data-slot");
  const role = node.getAttribute("role");
  return [node.tagName.toLowerCase(), slot && `[${slot}]`, role && `(${role})`]
    .filter(Boolean)
    .join("");
};

const emit = (event: string, attributes: Record<string, unknown>) => {
  runtime.runFork(
    Effect.void.pipe(
      Effect.withSpan("web.pageInput", {
        attributes: {
          event,
          hasFocus: document.hasFocus(),
          visibility: document.visibilityState,
          active: describe(document.activeElement),
          ...attributes,
        },
      }),
    ),
  );
};

export function tracePageInput(): () => void {
  const reachedBubble = new WeakSet<Event>();

  const onPointerDownCapture = (event: PointerEvent) => {
    setTimeout(() => {
      emit("pointerdown", {
        target: describe(event.target),
        atPoint: describe(document.elementFromPoint(event.clientX, event.clientY)),
        buttons: event.buttons,
        defaultPrevented: event.defaultPrevented,
        reachedWindowBubble: reachedBubble.has(event),
        inert: document.querySelectorAll("[inert]").length,
        bodyPointerEvents: getComputedStyle(document.body).pointerEvents,
        pointerLock: describe(document.pointerLockElement),
      });
    }, 0);
  };
  const onPointerDownBubble = (event: PointerEvent) => reachedBubble.add(event);
  const onCapture = (event: PointerEvent) =>
    emit(event.type, { target: describe(event.target), pointerId: event.pointerId });
  const onState = (event: Event) => emit(event.type, {});

  const listeners: Array<[string, (event: never) => void, boolean]> = [
    ["pointerdown", onPointerDownCapture, true],
    ["pointerdown", onPointerDownBubble, false],
    ["gotpointercapture", onCapture, true],
    ["lostpointercapture", onCapture, true],
    ["pointercancel", onCapture, true],
    ["focus", onState, false],
    ["blur", onState, false],
  ];
  for (const [type, listener, capture] of listeners) {
    window.addEventListener(type, listener as EventListener, { capture, passive: true });
  }
  document.addEventListener("visibilitychange", onState);
  return () => {
    for (const [type, listener, capture] of listeners) {
      window.removeEventListener(type, listener as EventListener, { capture });
    }
    document.removeEventListener("visibilitychange", onState);
  };
}
