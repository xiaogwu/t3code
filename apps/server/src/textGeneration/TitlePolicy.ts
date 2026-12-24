/**
 * The thread title policy (a fork setting): deterministic identifier prefixes
 * and exact title templates around the model's title, so the model never has
 * to guess whether or where a PR, issue, or Radar number goes.
 *
 * @module textGeneration/TitlePolicy
 */
import type { TitlePolicy, TitlePolicyRule } from "@t3tools/contracts/titlePolicy";

// Bounded, linear patterns only: no nested quantifiers over the same class,
// so untrusted policy text (urlMatches) can't trigger backtracking blowup.
const BUILT_IN_PATTERNS: Record<string, RegExp> = {
  github_pull: /github\.com\/[^/\s]+\/[^/\s]+\/pull\/(\d+)/,
  github_issue: /github\.com\/[^/\s]+\/[^/\s]+\/issues\/(\d+)/,
  radar: /r(?:dar|adar):\/\/(\d+)/,
};

// Agents cite PRs, issues, and Radars in passing, so URL rules read only the
// user's own words plus PRs linked to the thread (which is how a PR the agent
// opens or works on shows up). Leading untagged text counts as the user's.
function userMessages(context: string): string {
  const parts = context.split(/(?:^|\n\n)(USER|ASSISTANT):\n/);
  if (parts.length === 1) return context;
  return parts
    .flatMap((part, index) => (index === 0 || parts[index - 1] === "USER" ? [part] : []))
    .join("\n\n");
}

function interpolate(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

const MAX_POLICY_CONTEXT_LENGTH = 32_768;

interface CompiledGlob {
  readonly regex: RegExp;
  readonly captureNames: ReadonlyArray<string>;
  readonly requiredLiterals: ReadonlyArray<string>;
}

// Escape literals before substituting `*` and `{name}` so no user-controlled
// quantifier reaches the regex. Collapse consecutive `*`, bound every wildcard
// and capture, and require a leading `*` to start on a token/path boundary so
// long non-matching tokens stay linear instead of backtracking quadratically.
function compileGlobPattern(pattern: string): CompiledGlob | null {
  const collapsed = pattern.replace(/\*+/g, "*");
  const captureNames: Array<string> = [];
  const requiredLiterals: Array<string> = [];
  let source = collapsed.startsWith("*") ? "(?:^|(?<=[\\s/()\\[\\]<>|\"'*]))" : "";
  const tokenRegex = /\*|\{(\w+)\}/g;
  let lastIndex = 0;
  for (const match of collapsed.matchAll(tokenRegex)) {
    const index = match.index ?? 0;
    const literal = collapsed.slice(lastIndex, index);
    if (literal.length > 0) {
      if (literal.length >= 2) requiredLiterals.push(literal);
      source += literal.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    }
    if (match[0] === "*") {
      source += "[^/\\s]{1,256}";
    } else if (match[1] !== undefined) {
      captureNames.push(match[1]);
      source += "([\\w-]{1,128})";
    }
    lastIndex = index + match[0].length;
  }
  const trailing = collapsed.slice(lastIndex);
  if (trailing.length > 0) {
    if (trailing.length >= 2) requiredLiterals.push(trailing);
    source += trailing.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  // A pattern without a `{name}` capture never matches.
  if (captureNames.length === 0) return null;
  return { regex: new RegExp(source), captureNames, requiredLiterals };
}

function matchRule(
  context: string,
  urlSource: string,
  rule: TitlePolicyRule,
): Record<string, string> | null {
  if (rule.when.initialCommand !== undefined) {
    const firstUserLine = context.match(/(?:^|\n)USER:\n([^\n]*)/i)?.[1]?.trim();
    return firstUserLine?.split(/\s+/)[0] === rule.when.initialCommand
      ? {
          command: rule.when.initialCommand,
          number: rule.when.initialCommand,
          identifier: rule.when.initialCommand,
        }
      : null;
  }
  if (rule.when.urlKind !== undefined) {
    const pattern = BUILT_IN_PATTERNS[rule.when.urlKind];
    if (pattern !== undefined) {
      const matched = urlSource.match(pattern)?.[1];
      if (matched !== undefined) return { number: matched, identifier: matched };
    }
  }
  if (rule.when.urlMatches !== undefined) {
    const compiled = compileGlobPattern(rule.when.urlMatches);
    if (compiled === null) return null;
    for (const literal of compiled.requiredLiterals) {
      if (!urlSource.includes(literal)) return null;
    }
    const matched = urlSource.match(compiled.regex);
    if (matched === null) return null;
    const values: Record<string, string> = {};
    for (const [index, name] of compiled.captureNames.entries()) {
      const value = matched[index + 1];
      if (value !== undefined) values[name] = value;
    }
    const first = matched[1];
    if (first !== undefined) {
      values.number ??= first;
      values.identifier ??= first;
    }
    return values;
  }
  return null;
}

/**
 * The highest-priority rule matching a `USER:`/`ASSISTANT:` transcript and the
 * thread's linked PR URLs, with its prefix filled in. Equal priorities resolve
 * to the earlier rule.
 */
export function resolveTitlePolicyRule(
  context: string,
  rules: ReadonlyArray<TitlePolicyRule>,
  linkedPullRequestUrls: ReadonlyArray<string> = [],
): { readonly rule: TitlePolicyRule; readonly prefix: string } | null {
  const boundedContext =
    context.length > MAX_POLICY_CONTEXT_LENGTH
      ? context.slice(0, MAX_POLICY_CONTEXT_LENGTH)
      : context;
  const rawUrlSource = [...linkedPullRequestUrls, userMessages(boundedContext)].join("\n");
  const urlSource =
    rawUrlSource.length > MAX_POLICY_CONTEXT_LENGTH
      ? rawUrlSource.slice(0, MAX_POLICY_CONTEXT_LENGTH)
      : rawUrlSource;
  let best: { readonly rule: TitlePolicyRule; readonly prefix: string } | null = null;
  for (const rule of rules) {
    const values = matchRule(boundedContext, urlSource, rule);
    if (values === null) continue;
    if (best === null || rule.priority > best.rule.priority) {
      best = { rule, prefix: interpolate(rule.prefix, values) };
    }
  }
  return best;
}

/** "{prefix} {description}", truncated with an ellipsis to `maxCharacters`. */
export function composeTitle(input: {
  readonly protectedPrefix: string | null;
  readonly description: string;
  readonly maxCharacters: number;
}): string {
  const description = input.description.trim();
  if (input.protectedPrefix === null) {
    if (description.length <= input.maxCharacters) return description;
    if (input.maxCharacters <= 1) return description.slice(0, Math.max(0, input.maxCharacters));
    return `${description.slice(0, input.maxCharacters - 1).trimEnd()}…`;
  }
  const prefix = `${input.protectedPrefix} `;
  const available = Math.max(0, input.maxCharacters - prefix.length);
  if (available === 0) return input.protectedPrefix;
  if (description.length <= available) return `${prefix}${description}`.trim();
  if (available === 1) return input.protectedPrefix;
  const truncated = `${description.slice(0, available - 1).trimEnd()}…`;
  return `${prefix}${truncated}`.trim();
}

/**
 * Expand `{today:MM/DD/YYYY}` and `{now:HH:mm}` in the host's timezone. Callers
 * pass the thread's creation time: the policy re-expands templates on later
 * turns, and anchoring to thread start keeps the time from ticking forward
 * and the date from flipping on a thread that crosses midnight.
 */
export function expandTitleTemplate(template: string, at: number): string {
  const date = new Intl.DateTimeFormat("en-US", {
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
  }).format(at);
  const time = new Intl.DateTimeFormat("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);
  return template.replaceAll("{today:MM/DD/YYYY}", date).replaceAll("{now:HH:mm}", time).trim();
}

/**
 * What the policy makes of a thread: an exact title, or a model title to
 * compose behind `prefix` with `instructions` passed to the model.
 */
export type TitlePlan =
  | { readonly type: "template"; readonly title: string }
  | {
      readonly type: "generate";
      readonly prefix: string | null;
      readonly instructions: string | undefined;
      readonly maxCharacters: number | null;
    };

const UNCHANGED: TitlePlan = {
  type: "generate",
  prefix: null,
  instructions: undefined,
  maxCharacters: null,
};

/** `context` is a `USER:`/`ASSISTANT:` transcript; `createdAt` anchors templates. */
export function planTitle(
  policy: TitlePolicy,
  context: string,
  createdAt: number,
  linkedPullRequestUrls: ReadonlyArray<string> = [],
): TitlePlan {
  if (!policy.enabled) return UNCHANGED;
  const matched = resolveTitlePolicyRule(context, policy.rules, linkedPullRequestUrls);
  if (matched?.rule.titleTemplate !== undefined) {
    return { type: "template", title: expandTitleTemplate(matched.rule.titleTemplate, createdAt) };
  }
  const prefix = matched?.prefix ?? null;
  const lines = [
    ...(prefix === null
      ? []
      : [
          `The title is shown after the fixed prefix ${JSON.stringify(prefix)}, so leave the prefix and any PR, issue, or Radar number out of it, and keep it under ${Math.max(10, policy.defaults.maxCharacters - prefix.length - 1)} characters.`,
        ]),
    ...(matched?.rule.guidance ? [matched.rule.guidance] : []),
    ...policy.suggestions,
  ];
  return {
    type: "generate",
    prefix,
    instructions: lines.length === 0 ? undefined : lines.map((line) => `- ${line}`).join("\n"),
    maxCharacters: policy.defaults.maxCharacters,
  };
}

/**
 * The instructions a generated title is asked to follow: the user's own title
 * instructions setting, then the plan's rule guidance. `undefined` when neither has any.
 */
export function titleInstructions(
  userInstructions: string | undefined,
  planInstructions: string | undefined,
): string | undefined {
  const parts = [userInstructions?.trim(), planInstructions?.trim()].filter(
    (part): part is string => part !== undefined && part.length > 0,
  );
  return parts.length === 0 ? undefined : parts.join("\n\n");
}

/** The model's title behind the plan's prefix. A model that repeated the prefix anyway loses it. */
export function finishTitle(
  plan: Extract<TitlePlan, { readonly type: "generate" }>,
  generated: string,
): string {
  if (plan.maxCharacters === null) return generated;
  const description =
    plan.prefix !== null && generated.startsWith(plan.prefix)
      ? generated.slice(plan.prefix.length).trim()
      : generated;
  return composeTitle({
    protectedPrefix: plan.prefix,
    description,
    maxCharacters: plan.maxCharacters,
  });
}
