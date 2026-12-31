import {
  EnvironmentId,
  MessageId,
  ThreadBookmarkId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { createRef } from "react";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { TimelineMinimap } from "./TimelineMinimap";
import type { TimelineMinimapItem } from "./timelineMinimapItems";

function prompt(id: string): TimelineMinimapItem {
  return { kind: "prompt", id, rowIndex: 0, userText: id, assistantText: null };
}

function bookmark(id: string): TimelineMinimapItem {
  return {
    kind: "bookmark",
    id,
    rowIndex: 0,
    userText: null,
    bookmark: {
      id: ThreadBookmarkId.make(id),
      citation: {
        version: 1,
        environmentId: EnvironmentId.make("env-1"),
        threadId: ThreadId.make("thread-1"),
        messageId: MessageId.make("assistant-1"),
        text: "quote",
        start: 0,
        end: 5,
        prefix: "",
        suffix: "",
      },
      createdAt: "2026-04-01T00:00:00.000Z",
    },
  };
}

// The rail portals into the scroller; capped at 4rem in a 300px one, it holds a dozen or so strips.
function scrollHost() {
  const node = document.createElement("div");
  node.style.position = "relative";
  node.style.height = "300px";
  document.body.append(node);
  return { node, [Symbol.dispose]: () => node.remove() };
}

function minimap(
  items: ReadonlyArray<TimelineMinimapItem>,
  stripMap: Map<string, HTMLSpanElement>,
  scrollNode: HTMLElement,
) {
  return (
    <TimelineMinimap
      environmentId={EnvironmentId.make("env-1")}
      scrollNode={scrollNode}
      hasPersistentGutter
      ref={createRef()}
      hitStrip={{ left: 32, width: 40 }}
      items={items}
      stripMap={stripMap}
      onMarksRegroup={() => {}}
      onSelect={() => {}}
    />
  );
}

function stripsIn(container: ParentNode = document) {
  return [...container.querySelectorAll<HTMLElement>("[data-minimap-strip]")];
}

describe("TimelineMinimap bookmark strips", () => {
  it("styles a bookmark's own strip as a bookmark and prompts as prompts", async () => {
    const items = [prompt("p1"), bookmark("b1"), prompt("p2")];
    const stripMap = new Map<string, HTMLSpanElement>();
    using host = scrollHost();
    await using _screen = await render(minimap(items, stripMap, host.node));
    const strips = stripsIn();

    expect(strips.map((strip) => strip.dataset.minimapStripKind)).toEqual([
      "prompt",
      "bookmark",
      "prompt",
    ]);
    expect(stripMap.get("b1")).toBe(strips[1]);
  });

  it("styles a grouped strip as a bookmark only when it holds a bookmark", async () => {
    const items = [
      ...Array.from({ length: 20 }, (_, index) => prompt(`a${index}`)),
      bookmark("b1"),
      ...Array.from({ length: 20 }, (_, index) => prompt(`c${index}`)),
    ];
    const stripMap = new Map<string, HTMLSpanElement>();
    using host = scrollHost();
    await using _screen = await render(minimap(items, stripMap, host.node));
    const strips = stripsIn();

    expect(strips.length).toBeLessThan(items.length);
    const bookmarkStrip = stripMap.get("b1");
    const groupedPrompts = items.filter(
      (item) => item.kind === "prompt" && stripMap.get(item.id) === bookmarkStrip,
    );
    expect(groupedPrompts.length).toBeGreaterThan(0);
    expect(bookmarkStrip?.dataset.minimapStripKind).toBe("bookmark");
    const others = strips.filter((strip) => strip !== bookmarkStrip);
    expect(others.length).toBeGreaterThan(0);
    expect(others.map((strip) => strip.dataset.minimapStripKind)).toEqual(
      others.map(() => "prompt"),
    );
    expect(
      others.some((strip) => [...stripMap.values()].filter((s) => s === strip).length > 1),
    ).toBe(true);
  });
});
