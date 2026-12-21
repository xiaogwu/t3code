import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import { msg, useMessages } from "gt-react";
import { SearchIcon, XIcon } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";

import { type PromptHistoryEntry } from "../../promptHistoryStore";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { Button } from "../ui/button";
import { Command, CommandGroup, CommandItem, CommandList } from "../ui/command";
import { Input } from "../ui/input";
import { cn } from "~/lib/utils";
import { ComposerBanner } from "./ComposerBanner";
import { searchPromptHistoryEntries } from "./promptHistorySearch";

const SNIPPET_MAX_CHARS = 180;

function historyEntrySnippet(text: string): string {
  const compact = assistantCitationsToPlainText(text).trim().replace(/\s+/g, " ");
  return compact.length > SNIPPET_MAX_CHARS ? `${compact.slice(0, SNIPPET_MAX_CHARS)}…` : compact;
}

export function scrollPromptHistoryEntryIntoView(entry: HTMLElement | null | undefined): void {
  entry?.scrollIntoView({ block: "nearest" });
}

export const ComposerPromptHistorySearch = memo(function ComposerPromptHistorySearch(props: {
  entries: ReadonlyArray<PromptHistoryEntry>;
  onSelect: (entry: PromptHistoryEntry) => void;
  onClose: (restoreFocus?: boolean) => void;
}) {
  const { entries, onClose, onSelect } = props;
  const m = useMessages();
  const drawerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [query, setQuery] = useState("");
  const matches = searchPromptHistoryEntries(entries, query);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const clampedHighlightedIndex =
    matches.length === 0 ? 0 : Math.min(highlightedIndex, matches.length - 1);
  const highlightedEntry = matches[clampedHighlightedIndex];

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the search input when the prompt history drawer opens
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the keyboard-highlighted entry scrolled into view
  useEffect(() => {
    scrollPromptHistoryEntryIntoView(itemRefs.current[clampedHighlightedIndex]);
  }, [clampedHighlightedIndex]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the drawer on pointerdown outside without stealing focus back
  useEffect(() => {
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const drawer = drawerRef.current;
      if (drawer && event.composedPath().includes(drawer)) return;
      onClose(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer, true);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer, true);
  }, [onClose]);

  const moveHighlight = (offset: -1 | 1) => {
    if (matches.length === 0) return;
    setHighlightedIndex((current) => {
      const base = Math.min(current, matches.length - 1);
      return Math.max(0, Math.min(matches.length - 1, base + offset));
    });
  };

  return (
    <Command autoHighlight={false} mode="none">
      <ComposerBanner.Surface
        ref={drawerRef}
        // The forced background paints on this element rather than the shared
        // rounded pseudo-layer, so it has to carry the same top radius.
        className="w-full overflow-hidden rounded-t-[16px] bg-(--chat-composer-attached-surface)! pb-(--chat-composer-attachment-overlap)"
        data-composer-prompt-history-search="true"
      >
        <div className="flex items-center gap-2 border-b border-border/60 p-2">
          <SearchIcon className="ml-1 size-3.5 shrink-0 text-secondary-label" />
          <Input
            ref={inputRef}
            nativeInput
            type="search"
            size="compact"
            className="flex-1 border-0 bg-transparent shadow-none ring-0 before:hidden"
            value={query}
            placeholder={m(msg("Search prompt history"))}
            aria-label={m(msg("Search prompt history"))}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setHighlightedIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onClose(true);
                return;
              }
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                moveHighlight(event.key === "ArrowDown" ? 1 : -1);
                return;
              }
              if (
                event.key.toLowerCase() === "r" &&
                event.ctrlKey &&
                !event.metaKey &&
                !event.altKey &&
                !event.shiftKey
              ) {
                event.preventDefault();
                moveHighlight(1);
                return;
              }
              if (event.key === "Enter" && highlightedEntry) {
                event.preventDefault();
                onSelect(highlightedEntry);
              }
            }}
          />
          <span className="shrink-0 text-[10px] text-secondary-label">Ctrl+R</span>
          <Button
            variant="ghost-muted"
            size="icon-micro"
            aria-label={m(msg("Close prompt history search"))}
            onClick={() => onClose(true)}
          >
            <XIcon className="size-3" />
          </Button>
        </div>
        <CommandList className="max-h-72 scroll-pb-6">
          <CommandGroup>
            {matches.length === 0 ? (
              <p className="px-3 py-3 text-secondary-label text-xs">
                {entries.length === 0
                  ? m(msg("No prompts have been recorded yet."))
                  : m(msg("No prompts match your search."))}
              </p>
            ) : (
              matches.map((entry, index) => (
                <CommandItem
                  ref={(element) => {
                    itemRefs.current[index] = element;
                  }}
                  key={`${entry.createdAt}:${entry.text}`}
                  value={`${entry.createdAt}:${entry.text}`}
                  className={cn(
                    "cursor-pointer select-none gap-3 rounded-lg px-3 py-2! hover:bg-transparent hover:text-inherit data-highlighted:bg-transparent data-highlighted:text-inherit",
                    index === clampedHighlightedIndex && "bg-accent! text-accent-foreground!",
                  )}
                  onMouseMove={() => setHighlightedIndex(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onSelect(entry)}
                >
                  <span className="min-w-0 flex-1 truncate text-xs">
                    {historyEntrySnippet(entry.text)}
                  </span>
                  <span className="shrink-0 text-[10px] text-secondary-label max-sm:hidden">
                    {formatRelativeTimeLabel(entry.createdAt, m)}
                  </span>
                </CommandItem>
              ))
            )}
          </CommandGroup>
        </CommandList>
      </ComposerBanner.Surface>
    </Command>
  );
});
