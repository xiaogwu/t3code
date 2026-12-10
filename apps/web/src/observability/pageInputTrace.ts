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

  // Page state is read at dispatch, before click handlers mutate it; propagation is read after.
  const snapshot = (event: MouseEvent) => ({
    target: describe(event.target),
    atPoint: describe(document.elementFromPoint(event.clientX, event.clientY)),
    x: Math.round(event.clientX),
    y: Math.round(event.clientY),
    buttons: event.buttons,
    hasFocusAtDispatch: document.hasFocus(),
    activeAtDispatch: describe(document.activeElement),
    inert: document.querySelectorAll("[inert]").length,
    bodyPointerEvents: getComputedStyle(document.body).pointerEvents,
    pointerLock: describe(document.pointerLockElement),
  });
  const onPointerDownCapture = (event: PointerEvent) => {
    const atDispatch = { ...snapshot(event), pointerType: event.pointerType };
    setTimeout(() => {
      emit("pointerdown", {
        ...atDispatch,
        defaultPrevented: event.defaultPrevented,
        reachedWindowBubble: reachedBubble.has(event),
      });
    }, 0);
  };
  const onMouseDownCapture = (event: MouseEvent) => emit("mousedown", snapshot(event));
  // Only the key class is logged, never what was typed.
  const onKeyDownCapture = (event: KeyboardEvent) => {
    if (event.repeat) return;
    emit("keydown", {
      key: event.key.length === 1 ? "char" : event.key,
      target: describe(event.target),
    });
  };
  const onPointerDownBubble = (event: PointerEvent) => reachedBubble.add(event);
  const onCapture = (event: PointerEvent) =>
    emit(event.type, { target: describe(event.target), pointerId: event.pointerId });
  const onState = (event: Event) => emit(event.type, {});

  const listeners: Array<[string, (event: never) => void, boolean]> = [
    ["pointerdown", onPointerDownCapture, true],
    ["pointerdown", onPointerDownBubble, false],
    ["mousedown", onMouseDownCapture, true],
    ["keydown", onKeyDownCapture, true],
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
