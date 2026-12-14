import { useGT } from "gt-react";
import { CalendarIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { useClientSettings } from "../hooks/useSettings";
import { getFormattingLocale } from "../i18n/runtime";
import { cn } from "~/lib/utils";

import { formatSnoozeForInput, parseSnoozeForInput } from "./Sidebar.snooze";
import { Button } from "./ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "./ui/popover";

const FALLBACK_ROW_HEIGHT = 36;
const LOOP_COUNT = 3;
const CENTER_LOOP = Math.floor(LOOP_COUNT / 2);

function loopingValues<Value>(values: readonly Value[]): readonly Value[] {
  return Array.from(
    { length: values.length * LOOP_COUNT },
    (_, index) => values[index % values.length]!,
  );
}

// offsetHeight ignores the popover's opening scale transform; getBoundingClientRect does not.
function measureRowHeight(viewport: HTMLElement | null): number {
  const row = viewport?.firstElementChild;
  const height = row instanceof HTMLElement ? row.offsetHeight : 0;
  return height > 0 ? height : FALLBACK_ROW_HEIGHT;
}

function LoopingTimeColumn<Value extends number | string>(props: {
  readonly label: string;
  readonly values: readonly Value[];
  readonly value: Value;
  readonly format: (value: Value) => string;
  readonly onChange: (value: Value) => void;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const skipAutoPinValueRef = useRef<Value | null>(null);
  const repeated = useMemo(() => loopingValues(props.values), [props.values]);

  const pinToTop = (value: Value, behavior: ScrollBehavior = "smooth") => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const valueIndex = props.values.indexOf(value);
    if (valueIndex === -1) return;
    const rowHeight = measureRowHeight(viewport);
    viewport.scrollTo({
      top: (CENTER_LOOP * props.values.length + valueIndex) * rowHeight,
      behavior,
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs the looping scroll column to the controlled value when opened or changed externally
  useEffect(() => {
    if (skipAutoPinValueRef.current === props.value) {
      skipAutoPinValueRef.current = null;
      return;
    }
    pinToTop(props.value, "auto");
  }, [props.value]);

  return (
    <div className="min-w-14">
      <div className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">{props.label}</div>
      <div
        ref={viewportRef}
        className="h-36 snap-y snap-mandatory overflow-y-auto overscroll-contain rounded-md bg-muted/35 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onScroll={(event) => {
          const viewport = event.currentTarget;
          const cycleHeight = props.values.length * measureRowHeight(viewport);
          if (cycleHeight <= 0) return;
          if (viewport.scrollTop < cycleHeight * 0.5 || viewport.scrollTop > cycleHeight * 2) {
            viewport.scrollTop = CENTER_LOOP * cycleHeight + (viewport.scrollTop % cycleHeight);
          }
        }}
      >
        {repeated.map((candidate, index) => {
          const isCenterCopy = Math.floor(index / props.values.length) === CENTER_LOOP;
          const isSelected = candidate === props.value;
          return (
            <button
              key={`${candidate}-${index}`}
              type="button"
              tabIndex={isCenterCopy ? 0 : -1}
              aria-hidden={isCenterCopy ? undefined : true}
              className={cn(
                "flex h-9 w-full snap-start items-center justify-center rounded-md text-sm tabular-nums hover:bg-accent hover:text-accent-foreground",
                isSelected && "bg-primary text-primary-foreground hover:bg-primary",
              )}
              aria-label={isCenterCopy ? `${props.label} ${props.format(candidate)}` : undefined}
              aria-pressed={isCenterCopy ? isSelected : undefined}
              onClick={() => {
                skipAutoPinValueRef.current = candidate;
                props.onChange(candidate);
                pinToTop(candidate, "smooth");
              }}
            >
              {props.format(candidate)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const PERIODS: readonly ("AM" | "PM")[] = ["AM", "PM"];

function PeriodToggle(props: {
  readonly label: string;
  readonly value: "AM" | "PM";
  readonly onChange: (value: "AM" | "PM") => void;
}) {
  return (
    <div className="min-w-14">
      <div className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">{props.label}</div>
      <div className="flex h-18 flex-col justify-between rounded-md bg-muted/35">
        {PERIODS.map((period) => {
          const isSelected = period === props.value;
          return (
            <button
              key={period}
              type="button"
              className={cn(
                "flex h-9 w-full items-center justify-center rounded-md text-sm hover:bg-accent hover:text-accent-foreground",
                isSelected && "bg-primary text-primary-foreground hover:bg-primary",
              )}
              aria-pressed={isSelected}
              onClick={() => props.onChange(period)}
            >
              {period}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function monthDays(month: Date, firstDayOfWeek: number): readonly Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = new Date(first);
  const leadingDays = (first.getDay() - firstDayOfWeek + 7) % 7;
  start.setDate(1 - leadingDays);
  return Array.from({ length: 42 }, (_, index) => {
    const day = new Date(start);
    day.setDate(start.getDate() + index);
    return day;
  });
}

export function resolveFirstDayOfWeek(
  desktopFirstDay: number | null | undefined,
  locale = new Intl.DateTimeFormat().resolvedOptions().locale,
): number {
  if (desktopFirstDay !== null && desktopFirstDay !== undefined) return desktopFirstDay;
  try {
    const localeInfo = new Intl.Locale(locale) as Intl.Locale & {
      readonly weekInfo?: { readonly firstDay: number };
      readonly getWeekInfo?: () => { readonly firstDay: number };
    };
    const weekInfo = localeInfo.weekInfo ?? localeInfo.getWeekInfo?.();
    if (weekInfo && weekInfo.firstDay >= 1 && weekInfo.firstDay <= 7) {
      return weekInfo.firstDay % 7;
    }
  } catch {
    // Invalid or unsupported locales use the conventional Sunday fallback.
  }
  return 0;
}

function sameDay(left: Date, right: Date): boolean {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

function selectedDate(value: string): Date {
  const parsed = parseSnoozeForInput(value, { now: new Date(0) });
  return parsed.ok ? parsed.value : new Date();
}

export function SnoozeDateTimePicker(props: {
  readonly id: string;
  readonly form: string;
  readonly value: string;
  readonly invalid: boolean;
  readonly error?: string | null;
  readonly describedBy?: string;
  readonly onChange: (value: string) => void;
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const locale = getFormattingLocale();
  const [open, setOpen] = useState(false);
  const selected = useMemo(() => selectedDate(props.value), [props.value]);
  const [month, setMonth] = useState(
    () => new Date(selected.getFullYear(), selected.getMonth(), 1),
  );
  const [choosingMonth, setChoosingMonth] = useState(false);
  const firstDayOfWeek = useMemo(
    () => resolveFirstDayOfWeek(window.desktopBridge?.getFirstDayOfWeek?.(), locale),
    [locale],
  );
  const days = useMemo(() => monthDays(month, firstDayOfWeek), [firstDayOfWeek, month]);
  const usesTwelveHourTime = useMemo(() => {
    if (timestampFormat === "12-hour") return true;
    if (timestampFormat === "24-hour") return false;
    return new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hour12 === true;
  }, [locale, timestampFormat]);
  const hourValues = useMemo(
    () =>
      usesTwelveHourTime
        ? Array.from({ length: 12 }, (_, index) => index + 1)
        : Array.from({ length: 24 }, (_, index) => index),
    [usesTwelveHourTime],
  );
  const minuteValues = useMemo(() => Array.from({ length: 60 }, (_, index) => index), []);
  const yearValues = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const minYear = Math.min(currentYear, month.getFullYear());
    const maxYear = Math.max(currentYear + 10, month.getFullYear());
    return Array.from({ length: maxYear - minYear + 1 }, (_, index) => minYear + index);
  }, [month]);
  const monthLabels = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(locale, { month: "short" });
    return Array.from({ length: 12 }, (_, monthIndex) =>
      formatter.format(new Date(2026, monthIndex, 1)),
    );
  }, [locale]);
  const weekdayLabels = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(locale, { weekday: "narrow" });
    return Array.from({ length: 7 }, (_, index) =>
      formatter.format(new Date(2026, 7, 2 + ((firstDayOfWeek + index) % 7))),
    );
  }, [firstDayOfWeek, locale]);
  const displayHour = usesTwelveHourTime ? selected.getHours() % 12 || 12 : selected.getHours();

  const update = (mutate: (next: Date) => void) => {
    const next = new Date(selected);
    mutate(next);
    props.onChange(formatSnoozeForInput(next));
  };

  const displayValue = selected.toLocaleString(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: usesTwelveHourTime,
  });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        id={props.id}
        aria-invalid={props.invalid}
        aria-describedby={props.describedBy}
        className="flex h-9 w-full items-center justify-between rounded-lg border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20"
      >
        <span className="tabular-nums">{displayValue}</span>
        <CalendarIcon className="size-4 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverPopup
        align="start"
        className="w-[min(34rem,calc(100vw-2rem))] rounded-lg"
        padding="compact"
      >
        <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={gt`Previous month`}
                onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
              >
                <ChevronLeftIcon />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="gap-1 px-2 font-semibold"
                aria-expanded={choosingMonth}
                onClick={() => setChoosingMonth((current) => !current)}
              >
                {month.toLocaleDateString(locale, { month: "long", year: "numeric" })}
                <ChevronDownIcon className="size-3.5" />
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={gt`Next month`}
                onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
              >
                <ChevronRightIcon />
              </Button>
            </div>
            {choosingMonth ? (
              <div className="mb-2 rounded-lg border border-border/70 bg-muted/20 p-2">
                <label className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                  {gt`Year`}
                  <select
                    className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    value={month.getFullYear()}
                    onChange={(event) =>
                      setMonth(new Date(Number(event.currentTarget.value), month.getMonth(), 1))
                    }
                  >
                    {yearValues.map((year) => (
                      <option key={year} value={year}>
                        {year}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="grid grid-cols-4 gap-1">
                  {monthLabels.map((label, monthIndex) => (
                    <button
                      key={monthIndex}
                      type="button"
                      className={cn(
                        "h-8 rounded-md text-xs hover:bg-accent hover:text-accent-foreground",
                        monthIndex === month.getMonth() &&
                          "bg-primary text-primary-foreground hover:bg-primary",
                      )}
                      onClick={() => {
                        setMonth(new Date(month.getFullYear(), monthIndex, 1));
                        setChoosingMonth(false);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="grid grid-cols-7 text-center text-[11px] font-medium text-muted-foreground">
              {weekdayLabels.map((label, index) => (
                <div key={index} className="py-1">
                  {label}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-0.5">
              {days.map((day) => (
                <button
                  key={day.toISOString()}
                  type="button"
                  className={cn(
                    "size-8 rounded-md text-sm tabular-nums hover:bg-accent hover:text-accent-foreground",
                    day.getMonth() !== month.getMonth() && "text-muted-foreground/45",
                    sameDay(day, selected) && "bg-primary text-primary-foreground hover:bg-primary",
                  )}
                  aria-pressed={sameDay(day, selected)}
                  onClick={() =>
                    update((next) =>
                      next.setFullYear(day.getFullYear(), day.getMonth(), day.getDate()),
                    )
                  }
                >
                  {day.getDate()}
                </button>
              ))}
            </div>
            {props.error ? (
              <p className="mt-2 text-xs text-destructive" role="alert">
                {props.error}
              </p>
            ) : null}
            <div className="mt-2 flex justify-between border-border/70 border-t pt-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  const today = new Date();
                  setMonth(new Date(today.getFullYear(), today.getMonth(), 1));
                  setChoosingMonth(false);
                  update((next) =>
                    next.setFullYear(today.getFullYear(), today.getMonth(), today.getDate()),
                  );
                }}
              >
                {gt`Today`}
              </Button>
              <Button form={props.form} type="submit" size="sm">
                {gt`Snooze`}
              </Button>
            </div>
          </div>
          <div className="flex gap-2 border-border sm:border-l sm:pl-4">
            <LoopingTimeColumn
              label={gt`Hour`}
              values={hourValues}
              value={displayHour}
              format={(value) => String(value).padStart(2, "0")}
              onChange={(value) =>
                update((next) =>
                  next.setHours(
                    usesTwelveHourTime
                      ? next.getHours() >= 12
                        ? (value % 12) + 12
                        : value % 12
                      : value,
                  ),
                )
              }
            />
            <LoopingTimeColumn
              label={gt`Minute`}
              values={minuteValues}
              value={selected.getMinutes()}
              format={(value) => String(value).padStart(2, "0")}
              onChange={(value) => update((next) => next.setMinutes(value))}
            />
            {usesTwelveHourTime ? (
              <PeriodToggle
                label={gt`Period`}
                value={selected.getHours() >= 12 ? "PM" : "AM"}
                onChange={(period) =>
                  update((next) =>
                    next.setHours((next.getHours() % 12) + (period === "PM" ? 12 : 0)),
                  )
                }
              />
            ) : null}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
