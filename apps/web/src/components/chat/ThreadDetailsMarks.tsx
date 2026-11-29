import type { AssistantThreadBookmark } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";

import type { ThreadMark } from "../../lib/threadBookmarks.logic";
import { Button } from "../ui/button";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { THREAD_DETAILS_PANEL_ROW_SURFACE_CLASS } from "./threadDetailsPanelStyles";

const COLLAPSED_COUNT = 3;

const flat = (text: string) => text.replace(/\s+/g, " ").trim();

const formatMarkDate = (isoDate: string) =>
  new Date(isoDate).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** Bookmarked assistant text in timeline order; a short card keeps only the latest mark. */
export function ThreadDetailsMarks({
  marks,
  compact,
  onOpen,
  onRemove,
}: {
  readonly marks: ReadonlyArray<ThreadMark>;
  readonly compact: boolean;
  readonly onOpen: (bookmark: AssistantThreadBookmark) => void;
  readonly onRemove?: ((bookmark: AssistantThreadBookmark) => void) | undefined;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);

  if (compact) {
    const latest = marks.at(-1);
    return (
      <ThreadDetailsSection
        headingId="thread-details-marks-heading"
        title={gt("Marks")}
        showHeading={false}
      >
        {latest ? (
          <button
            type="button"
            className={`flex h-6 w-full min-w-0 items-center gap-2 rounded-md px-2.5 text-left text-xs ${THREAD_DETAILS_PANEL_ROW_SURFACE_CLASS}`}
            onClick={() => onOpen(latest.bookmark)}
          >
            <span className="shrink-0 text-muted-foreground">{gt("Marks")}</span>
            <span className="min-w-0 flex-1 truncate text-foreground/80">
              {flat(latest.bookmark.citation.text)}
            </span>
            <span className="shrink-0 text-2xs font-medium text-muted-foreground tabular-nums">
              {marks.length}
            </span>
          </button>
        ) : null}
      </ThreadDetailsSection>
    );
  }

  const hidden = marks.length - COLLAPSED_COUNT;
  const visibleMarks = expanded ? marks : marks.slice(0, COLLAPSED_COUNT);
  return (
    <ThreadDetailsSection
      headingId="thread-details-marks-heading"
      title={gt("Marks")}
      actions={
        <span className="text-2xs font-medium text-muted-foreground tabular-nums">
          {marks.length}
        </span>
      }
    >
      <ul className="flex flex-col text-xs">
        {visibleMarks.map(({ bookmark, prompt }) => (
          <li key={bookmark.id} className="group/mark relative">
            <button
              type="button"
              className={`flex w-full min-w-0 gap-2 rounded-md px-2.5 py-1 text-left ${THREAD_DETAILS_PANEL_ROW_SURFACE_CLASS}`}
              onClick={() => onOpen(bookmark)}
            >
              <span aria-hidden className="w-0.5 shrink-0 self-stretch rounded-full bg-primary" />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 wrap-anywhere text-foreground/90">
                  {flat(bookmark.citation.text)}
                </span>
                <span className="block truncate text-3xs/4 text-muted-foreground/70">
                  {prompt === null
                    ? formatMarkDate(bookmark.createdAt)
                    : gt('from "{prompt}" · {date}', {
                        prompt: flat(prompt),
                        date: formatMarkDate(bookmark.createdAt),
                      })}
                </span>
              </span>
            </button>
            {onRemove ? (
              <span className="absolute top-1 right-1 opacity-0 group-focus-within/mark:opacity-100 group-hover/mark:opacity-100">
                <Button
                  variant="ghost-muted"
                  size="icon-micro"
                  aria-label={gt("Remove mark")}
                  onClick={() => onRemove(bookmark)}
                >
                  <XIcon aria-hidden />
                </Button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {hidden > 0 ? (
        <Button
          variant="ghost-muted"
          size="micro"
          className="mt-1 ml-2.5"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? gt("Show less") : gt("Show {count} more", { count: hidden })}
        </Button>
      ) : null}
    </ThreadDetailsSection>
  );
}
