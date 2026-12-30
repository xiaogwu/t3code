import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type AssistantCitation,
} from "@t3tools/contracts/assistantCitations";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import type { readHtmlRenderSelection } from "@t3tools/shared/htmlRender";
import { MARKDOWN_CHROME_SELECTOR, mathWrapperOf } from "@t3tools/shared/markdownClipboard";
import type { MouseEvent } from "react";

export {
  createAssistantTextSelector,
  findAssistantCitationText,
} from "@t3tools/shared/assistantCitations";
import {
  createAssistantTextSelector,
  findAssistantCitationText,
  splitsSurrogatePair,
  type AssistantTextSelector,
} from "@t3tools/shared/assistantCitations";
export type { AssistantTextSelector } from "@t3tools/shared/assistantCitations";

/** A quote in a sandboxed frame, whose text this page can place but not reach. */
type FrameQuote = { frame: HTMLIFrameElement; getBoundingClientRect: () => DOMRect };

export type AssistantCitationSourceAnchor = {
  source: HTMLElement;
  range: Range | FrameQuote;
  viewport: HTMLElement;
  /** Where Cite was clicked, relative to `source`. */
  clickedAt?: { x: number; y: number };
};

/** Undefined for the full-screen preview, which is outside the timeline and closes on Cite. */
export function frameCitationSourceAnchor(
  frame: HTMLIFrameElement,
  selection: NonNullable<ReturnType<typeof readHtmlRenderSelection>>,
): AssistantCitationSourceAnchor | undefined {
  const source = frame.closest<HTMLElement>("[data-assistant-citation-source]");
  const viewport = source?.closest<HTMLElement>("[data-assistant-citation-viewport]");
  if (!source || !viewport) return undefined;
  const { left, right, top, bottom } = selection;
  const getBoundingClientRect = () => {
    const box = frame.getBoundingClientRect();
    return new DOMRect(box.left + left, box.top + top, (right ?? box.width) - left, bottom - top);
  };
  return { source, viewport, range: { frame, getBoundingClientRect } };
}

/** Keyboard activation reports detail 0. Keep the editor clear of a tapping finger. */
export function withCiteClick(
  anchor: AssistantCitationSourceAnchor,
  event: MouseEvent<HTMLButtonElement>,
): AssistantCitationSourceAnchor {
  if (
    event.detail === 0 ||
    ("pointerType" in event.nativeEvent && event.nativeEvent.pointerType === "touch")
  ) {
    return anchor;
  }
  const source = anchor.source.getBoundingClientRect();
  return {
    ...anchor,
    clickedAt: { x: event.clientX - source.left, y: event.clientY - source.top },
  };
}

export function findAssistantCitationSourceAnchor(
  document: Document,
  citation: AssistantCitation,
): AssistantCitationSourceAnchor | null {
  const source = [
    ...document.querySelectorAll<HTMLElement>("[data-assistant-citation-source]"),
  ].find(
    (element) =>
      element.dataset.assistantCitationSource === citation.messageId &&
      element.dataset.assistantCitationEnvironment === citation.environmentId &&
      element.dataset.assistantCitationThread === citation.threadId,
  );
  const viewport = source?.closest<HTMLElement>("[data-assistant-citation-viewport]");
  if (!source || !viewport) return null;
  const range = resolveAssistantCitationRange(source, citation);
  return range ? { source, range, viewport } : null;
}

const CONTROL_SELECTOR = "button, input, textarea, select, [role=button], [contenteditable]";
const EXCLUDED_SELECTOR = `${CONTROL_SELECTOR}, ${MARKDOWN_CHROME_SELECTOR}, [hidden], [aria-hidden=true], script, style, template, noscript, svg`;
const BLOCK_SELECTOR =
  "address, article, aside, blockquote, dd, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, td, th, tr, ul";

/** A text node, or a whole rendered formula standing for its TeX. */
type TextChunk = { node: Text | Element; start: number; end: number };

const isText = (node: Node): node is Text => node.nodeType === 3;

function readAssistantText(root: HTMLElement) {
  const parts: string[] = [];
  const chunks: TextChunk[] = [];
  let length = 0;
  let separator = false;

  const append = (node: Text | Element, text: string) => {
    if (separator && length > 0) {
      parts.push("\n");
      length += 1;
    }
    separator = false;
    chunks.push({ node, start: length, end: length + text.length });
    parts.push(text);
    length += text.length;
  };

  const visit = (node: Node) => {
    if (node.nodeType === 3) {
      const text = node as Text;
      if (text.length > 0) append(text, text.data);
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    if (element.matches(EXCLUDED_SELECTOR)) return;
    const block = element.matches(BLOCK_SELECTOR);
    if (block || element.tagName === "BR") separator = true;
    if (element.matches("[data-markdown-math]")) {
      append(element, element.getAttribute("data-markdown-copy")?.trim() ?? "");
    } else {
      for (const child of element.childNodes) visit(child);
    }
    if (block) separator = true;
  };

  visit(root);
  return { text: parts.join(""), chunks };
}

function excludedAncestor(node: Node): Element | null {
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  return element?.closest(EXCLUDED_SELECTOR) ?? null;
}

function isUsableRange(root: HTMLElement, range: Range): boolean {
  if (
    range.collapsed ||
    !root.contains(range.startContainer) ||
    !root.contains(range.endContainer) ||
    excludedAncestor(range.startContainer) !== null ||
    excludedAncestor(range.endContainer) !== null
  ) {
    return false;
  }
  return true;
}

function isUnselectable(text: Text): boolean {
  const element = mathWrapperOf(text.parentElement) ?? text.parentElement;
  if (element?.closest(MARKDOWN_CHROME_SELECTOR)) return true;
  const view = element?.ownerDocument?.defaultView;
  return !!element && !!view && view.getComputedStyle(element).userSelect === "none";
}

function selectedTextBoundary(
  range: Range,
  node: Node,
  last: boolean,
  skipExcluded = false,
): Text | null {
  if (!range.intersectsNode(node)) return null;
  // A block reply spans its own reply button; that control is not quoted text.
  if (skipExcluded && node.nodeType === 1 && (node as Element).matches(EXCLUDED_SELECTOR)) {
    return null;
  }
  if (node.nodeType === 3) {
    const text = node as Text;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : text.length;
    // Triple-click ranges include unselected text from unselectable rows and the next response.
    return start < end && !isUnselectable(text) ? text : null;
  }
  for (
    let child = last ? node.lastChild : node.firstChild;
    child !== null;
    child = last ? child.previousSibling : child.nextSibling
  ) {
    const boundary = selectedTextBoundary(range, child, last, skipExcluded);
    if (boundary !== null) return boundary;
  }
  return null;
}

export function captureAssistantTextSelection(
  viewport: HTMLElement,
  selection: Selection | null,
): { source: HTMLElement; selector: AssistantTextSelector; range: Range } | null {
  if (selection === null || selection.isCollapsed || selection.rangeCount !== 1) return null;
  return captureAssistantTextRange(viewport, selection.getRangeAt(0).cloneRange());
}

/**
 * A block reply: the whole rendered block (paragraph, list item, table, code)
 * cited as if the user had selected all of it. A block longer than a citation
 * allows keeps its first characters.
 */
export function captureAssistantBlockCitation(
  block: HTMLElement,
  threadRef: ScopedThreadRef,
): { citation: AssistantCitation; sourceAnchor: AssistantCitationSourceAnchor } | null {
  const viewport = block.closest<HTMLElement>("[data-assistant-citation-viewport]");
  if (!viewport) return null;
  const range = block.ownerDocument.createRange();
  range.selectNodeContents(block);
  const captured = captureAssistantTextRange(viewport, range, ASSISTANT_CITATION_MAX_TEXT_LENGTH);
  const messageId = captured?.source.dataset.assistantCitationSource;
  if (!captured || !messageId) return null;
  return {
    citation: {
      version: 1,
      ...threadRef,
      messageId: MessageId.make(messageId),
      ...captured.selector,
    },
    sourceAnchor: { source: captured.source, range: captured.range, viewport },
  };
}

/** Shared by selections and block replies; `blockMaxLength` turns on block trimming and clamping. */
export function captureAssistantTextRange(
  viewport: HTMLElement,
  range: Range,
  blockMaxLength?: number,
): { source: HTMLElement; selector: AssistantTextSelector; range: Range } | null {
  const block = blockMaxLength !== undefined;
  const first = selectedTextBoundary(range, range.commonAncestorContainer, false, block);
  const last = selectedTextBoundary(range, range.commonAncestorContainer, true, block);
  if (first === null || last === null) return null;
  const source = first.parentElement?.closest<HTMLElement>("[data-assistant-citation-source]");
  if (!source || !viewport.contains(source)) return null;

  // Paragraph selection can end at the next block's offset 0 or a parent
  // boundary. Validate the text actually selected, not that empty endpoint.
  // An endpoint inside a formula's glyphs takes in the whole formula.
  const startFormula = mathWrapperOf(first.parentElement);
  const endFormula = mathWrapperOf(last.parentElement);
  if (startFormula) range.setStartBefore(startFormula);
  else range.setStart(first, first === range.startContainer ? range.startOffset : 0);
  if (endFormula) range.setEndAfter(endFormula);
  else range.setEnd(last, last === range.endContainer ? range.endOffset : last.length);
  if (!isUsableRange(source, range)) return null;

  const stream = readAssistantText(source);
  let rawStart: number | null = null;
  let rawEnd = 0;
  for (const chunk of stream.chunks) {
    if (!range.intersectsNode(chunk.node)) continue;
    const start = range.startContainer === chunk.node ? range.startOffset : 0;
    const end = range.endContainer === chunk.node ? range.endOffset : chunk.end - chunk.start;
    if (start === end) continue;
    rawStart ??= chunk.start + start;
    rawEnd = chunk.start + end;
  }
  if (rawStart === null) return null;
  if (blockMaxLength !== undefined) {
    // A code block's text ends in its final line break; the quote does not.
    while (rawEnd > rawStart && /\s/.test(stream.text[rawEnd - 1]!)) rawEnd -= 1;
    if (rawEnd - rawStart > blockMaxLength) {
      rawEnd = rawStart + blockMaxLength;
      if (splitsSurrogatePair(stream.text, rawEnd)) rawEnd -= 1;
    }
    const end = stream.chunks.findLast((chunk) => chunk.start < rawEnd);
    if (end) {
      // A formula chunk is a whole element standing for its TeX; end after it.
      if (isText(end.node)) range.setEnd(end.node, Math.min(end.node.length, rawEnd - end.start));
      else range.setEndAfter(end.node);
    }
  }
  const selector = createAssistantTextSelector(stream.text, rawStart, rawEnd);
  return selector === null ? null : { source, selector, range };
}

/** How much of a response a reply carries: enough to recognise it, not to resend it. */
const RESPONSE_OPENING_LENGTH = 300;

/** The opening of a response. Falls back to the raw text when the source is virtualized away or
 * renders no text, as in an image-only response. */
export function captureAssistantMessageOpening(
  source: HTMLElement | null,
  fallbackText: string,
): AssistantTextSelector | null {
  const rendered = source ? readAssistantText(source).text : "";
  const text = rendered.trim() ? rendered : fallbackText;
  const rawStart = text.length - text.trimStart().length;
  let rawEnd = Math.min(text.trimEnd().length, rawStart + RESPONSE_OPENING_LENGTH);
  if (splitsSurrogatePair(text, rawEnd)) rawEnd -= 1;
  return createAssistantTextSelector(text, rawStart, rawEnd);
}

function rawTextOffset(text: string, normalizedOffset: number): number {
  let offset = 0;
  for (const match of text.matchAll(/\s+|\S+/g)) {
    const whitespace = /\s/.test(match[0][0]!);
    const length = whitespace ? 1 : match[0].length;
    if (normalizedOffset <= offset + length) {
      return (
        match.index +
        (whitespace && normalizedOffset > offset ? match[0].length : normalizedOffset - offset)
      );
    }
    offset += length;
  }
  return text.length;
}

export function resolveAssistantCitationRange(
  root: HTMLElement,
  selector: AssistantTextSelector,
): Range | null {
  if (excludedAncestor(root) !== null) return null;
  const stream = readAssistantText(root);
  const match = findAssistantCitationText(stream.text, selector);
  if (match === null) return null;

  const start = rawTextOffset(stream.text, match.start);
  const end = rawTextOffset(stream.text, match.end);
  const first = stream.chunks.find((chunk) => chunk.end > start);
  const last = stream.chunks.findLast((chunk) => chunk.start < end);
  if (first === undefined || last === undefined) return null;

  const range = root.ownerDocument.createRange();
  // A match that touches a formula covers the formula as rendered.
  if (isText(first.node)) range.setStart(first.node, Math.max(0, start - first.start));
  else range.setStartBefore(first.node);
  if (isText(last.node)) range.setEnd(last.node, Math.min(last.node.length, end - last.start));
  else range.setEndAfter(last.node);
  return isUsableRange(root, range) ? range : null;
}
