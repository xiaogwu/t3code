import { isEditableFocused } from "./editableFocus";

const EDITING_KEYS = new Set(["Backspace", "Delete", "Enter", "Tab"]);
const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

function isTextEditableTarget(target: EventTarget | null): boolean {
  if (!isEditableFocused(target)) return false;
  let element = target instanceof Element ? target : null;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  if (!element) return false;
  if (element.tagName === "SELECT") return false;
  if (element instanceof HTMLInputElement && NON_TEXT_INPUT_TYPES.has(element.type.toLowerCase())) {
    return false;
  }
  return true;
}

export function shouldHideCursorForKey(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey">,
): boolean {
  if (event.metaKey || event.ctrlKey) return false;
  return event.key.length === 1 || [...event.key].length === 1 || EDITING_KEYS.has(event.key);
}

/** Hide the pointer while typing in an editable; real pointer activity brings it back. */
export function installHideCursorWhileTyping(target: Window): () => void {
  const root = target.document.documentElement;
  let hidden = false;
  let lastPointerX: number | null = null;
  let lastPointerY: number | null = null;
  const setTyping = (typing: boolean) => {
    if (hidden === typing) return;
    hidden = typing;
    if (typing) root.dataset.typing = "";
    else delete root.dataset.typing;
  };
  const clear = () => setTyping(false);
  const onKeyDown = (event: KeyboardEvent) => {
    if (hidden) return;
    if (shouldHideCursorForKey(event) && isTextEditableTarget(event.target)) setTyping(true);
  };
  // Chromium fires zero-delta moves when layout shifts under a still cursor,
  // while WebKit leaves movementX/Y at 0 outside pointer lock — check both.
  const onPointerMove = (event: PointerEvent) => {
    const movedByDelta = event.movementX !== 0 || event.movementY !== 0;
    const movedByCoords =
      lastPointerX !== null &&
      lastPointerY !== null &&
      (event.clientX !== lastPointerX || event.clientY !== lastPointerY);
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    if (hidden && (movedByDelta || movedByCoords)) clear();
  };

  target.addEventListener("keydown", onKeyDown, true);
  target.addEventListener("pointermove", onPointerMove, true);
  target.addEventListener("pointerdown", clear, true);
  target.addEventListener("blur", clear);
  target.document.addEventListener("visibilitychange", clear);
  return () => {
    target.removeEventListener("keydown", onKeyDown, true);
    target.removeEventListener("pointermove", onPointerMove, true);
    target.removeEventListener("pointerdown", clear, true);
    target.removeEventListener("blur", clear);
    target.document.removeEventListener("visibilitychange", clear);
    clear();
  };
}
