import "~/index.css";

import type { AssistantThreadBookmark } from "@t3tools/contracts/assistantCitations";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ThreadDetailsMarks } from "./ThreadDetailsMarks";

const mark = (id: string, text: string, prompt: string | null) => ({
  bookmark: {
    id,
    citation: { text, messageId: `m-${id}`, start: 0, end: text.length },
    createdAt: "2026-01-05T12:00:00.000Z",
  } as unknown as AssistantThreadBookmark,
  prompt,
});

const marks = [
  mark("a", "alpha quote", "first question"),
  mark("b", "beta quote", null),
  mark("c", "gamma quote", "third"),
  mark("d", "delta quote", "fourth"),
  mark("e", "epsilon quote", "fifth"),
];

it("lists the first three marks in order and expands the rest", async () => {
  await using screen = await render(
    <ThreadDetailsMarks marks={marks} compact={false} onOpen={vi.fn()} />,
  );
  const rows = () =>
    page
      .getByRole("listitem")
      .elements()
      .map((el) => el.textContent ?? "");
  expect(rows()).toHaveLength(3);
  expect(rows()[0]).toContain("alpha quote");
  expect(rows()[0]).toContain('from "first question"');
  expect(rows()[1]).not.toContain("from");
  expect(rows()[2]).toContain("gamma quote");
  await page.getByRole("button", { name: "Show 2 more" }).click();
  expect(rows()).toHaveLength(5);
  await page.getByRole("button", { name: "Show less" }).click();
  expect(rows()).toHaveLength(3);
  expect(screen.container.querySelector(".line-clamp-2")).not.toBeNull();
});

it("opens a mark on click and removes it from the remove button", async () => {
  const onOpen = vi.fn();
  const onRemove = vi.fn();
  await using _screen = await render(
    <ThreadDetailsMarks marks={marks} compact={false} onOpen={onOpen} onRemove={onRemove} />,
  );
  await page.getByRole("button", { name: /beta quote/ }).click();
  expect(onOpen).toHaveBeenCalledWith(marks[1]!.bookmark);
  await page.getByRole("button", { name: "Remove mark" }).first().click({ force: true });
  expect(onRemove).toHaveBeenCalledWith(marks[0]!.bookmark);
  expect(onOpen).toHaveBeenCalledTimes(1);
});

it("offers no remove button without onRemove", async () => {
  await using _screen = await render(
    <ThreadDetailsMarks marks={marks} compact={false} onOpen={vi.fn()} />,
  );
  expect(page.getByRole("button", { name: "Remove mark" }).elements()).toHaveLength(0);
});

it("compact shows the latest mark and the count", async () => {
  const onOpen = vi.fn();
  await using _screen = await render(<ThreadDetailsMarks marks={marks} compact onOpen={onOpen} />);
  const row = page.getByRole("button", { name: /epsilon quote/ });
  expect(row.element().textContent).toMatch(/5$/);
  expect(page.getByText("alpha quote").elements()).toHaveLength(0);
  await row.click();
  expect(onOpen).toHaveBeenCalledWith(marks[4]!.bookmark);
});
