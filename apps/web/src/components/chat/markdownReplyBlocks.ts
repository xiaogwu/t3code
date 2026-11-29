type HastNode = {
  type?: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

/** Rendered as `data-reply-block` on each block an assistant message offers a reply for. */
export const REPLY_BLOCK_PROPERTY = "dataReplyBlock";

const QUOTABLE_TAGS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "table"]);
const BLOCK_TAGS = new Set([...QUOTABLE_TAGS, "ul", "ol", "blockquote", "div", "details", "hr"]);

function hasText(node: HastNode): boolean {
  return node.type === "text"
    ? (node.value ?? "").trim().length > 0
    : (node.children ?? []).some(hasText);
}

function markReplyBlocks(children: ReadonlyArray<HastNode>): void {
  for (const node of children) {
    if (node.type !== "element" || node.tagName === undefined) continue;
    if (QUOTABLE_TAGS.has(node.tagName)) {
      // A paragraph holding only an image has nothing to quote.
      if (hasText(node)) node.properties = { ...node.properties, [REPLY_BLOCK_PROPERTY]: "" };
    } else if (node.tagName === "ul" || node.tagName === "ol") {
      for (const item of node.children ?? []) {
        if (item.type !== "element" || item.tagName !== "li") continue;
        // An item holding paragraphs or a nested list offers each of those instead,
        // so every reply button sits inline at the end of the text it quotes.
        const holdsBlocks = (item.children ?? []).some(
          (child) => child.type === "element" && BLOCK_TAGS.has(child.tagName ?? ""),
        );
        if (holdsBlocks) markReplyBlocks(item.children ?? []);
        else if (hasText(item)) {
          item.properties = { ...item.properties, [REPLY_BLOCK_PROPERTY]: "" };
        }
      }
    } else if (node.tagName === "blockquote") {
      markReplyBlocks(node.children ?? []);
    }
  }
}

/**
 * Marks the blocks of an assistant response that each get an inline reply
 * button: top-level paragraphs, headings, code blocks and tables, plus list
 * items and quoted paragraphs. Runs after sanitizing, which would strip the mark.
 */
export function rehypeMarkReplyBlocks() {
  return (tree: HastNode) => markReplyBlocks(tree.children ?? []);
}

const INLINE_REPLY_TAGS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "li"]);

const REPLY_BUTTON_CLASS_NAME =
  "ms-1 inline-flex size-5 select-none items-center justify-center rounded align-middle text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:opacity-100 [[data-reply-block]:hover>&]:opacity-100";

// lucide's `reply` icon, as hast: markdown renders paragraphs as static HTML, not components.
function replyButton(): HastNode {
  const path = (d: string): HastNode => ({
    type: "element",
    tagName: "path",
    properties: { d },
    children: [],
  });
  return {
    type: "element",
    tagName: "button",
    properties: {
      type: "button",
      ariaLabel: "Reply to this block",
      dataReplyBlockButton: "",
      className: REPLY_BUTTON_CLASS_NAME.split(" "),
    },
    children: [
      {
        type: "element",
        tagName: "svg",
        properties: {
          xmlns: "http://www.w3.org/2000/svg",
          width: "24",
          height: "24",
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: "2",
          strokeLinecap: "round",
          strokeLinejoin: "round",
          ariaHidden: "true",
          className: ["size-3.5"],
        },
        children: [path("M20 18v-2a4 4 0 0 0-4-4H4"), path("m9 17-5-5 5-5")],
      },
    ],
  };
}

function appendReplyButtons(node: HastNode): void {
  for (const child of node.children ?? []) {
    if (child.type !== "element") continue;
    if (
      child.properties?.[REPLY_BLOCK_PROPERTY] !== undefined &&
      INLINE_REPLY_TAGS.has(child.tagName ?? "")
    ) {
      child.children = [...(child.children ?? []), replyButton()];
    }
    appendReplyButtons(child);
  }
}

/**
 * Marks reply blocks and ends each paragraph, heading and list item with its reply
 * button. Code blocks and tables put theirs in their own action row instead.
 */
export function addReplyBlocks(tree: HastNode): void {
  markReplyBlocks(tree.children ?? []);
  appendReplyButtons(tree);
}

/** The block whose inline reply button `target` is in, for one delegated click handler. */
export function replyBlockFromClick(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  return (
    target.closest("[data-reply-block-button]")?.closest<HTMLElement>("[data-reply-block]") ?? null
  );
}
