/** Every endpoint the console uses. Responses are checked here, so an upstream change fails in one visible place. */
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { request, stream } from "./api";
import { dayKey, type Range } from "./format";

const num = z
  .number()
  .nullish()
  .transform((value) => value ?? null);
const text = z
  .string()
  .nullish()
  .transform((value) => value ?? null);
const anything = z.unknown();

const balanceSchema = z.object({
  limited: z.boolean(),
  granted: z.number().nullable(),
  spend: z.number(),
  available: z.number().nullable(),
  /** What was available right after the last top-up. Null without a limit, or when there was no top-up. */
  full: num,
});
export type Balance = z.output<typeof balanceSchema>;

const ledgerSchema = z.object({
  total: z.number(),
  items: z.array(
    z.object({
      id: z.number(),
      /** Missing in a team's ledger. */
      user_id: text,
      user_email: text,
      kind: z.enum(["topup", "deduct", "clear", "limit", "unlimit", "redeem", "payment"]),
      amount: z.number(),
      balance_after: z.number().nullable(),
      note: z.string(),
      operator_id: text,
      created_at: z.string(),
    }),
  ),
});
export type LedgerEntry = z.output<typeof ledgerSchema>["items"][number];

/** groups is null while the tags without an order of their own follow the administrator's. */
const choiceFields = {
  groups: z
    .array(z.string())
    .nullish()
    .transform((value) => value ?? null),
  tags: z.record(z.string(), z.array(z.string())).default({}),
};

const keySchema = z.object({
  token: z.string(),
  key_name: text,
  key_alias: text,
  user_id: text,
  team_id: text,
  spend: z.number(),
  max_budget: num,
  models: z.array(z.string()).nullish(),
  expires: text,
  blocked: z.boolean().nullish(),
  rpm_limit: num,
  tpm_limit: num,
  created_at: text,
  last_active: text,
  metadata: z
    .object({
      loom_groups: z.object(choiceFields).nullish().catch({ groups: [], tags: {} }),
    })
    .nullish(),
  user: z.object({ user_email: text, user_alias: text }).nullish(),
});
export type Key = z.output<typeof keySchema>;

/** The groups a key uses, best first: an order for each tag, and one for all the others. */
export type GroupChoice = {
  groups: readonly string[] | null;
  tags: Readonly<Record<string, readonly string[]>>;
};

const groupSchema = z.object({
  id: z.string(),
  name: z.string(),
  icon: z.string(),
  note: z.string(),
  ratio: z.number(),
  /** The tags of the models it offers. Nobody sets them by hand. */
  tags: z.array(z.string()),
  automatic: z.boolean(),
  /** What can answer for each tag now. Groups that share a number fail together. */
  sources: z.record(z.string(), z.array(z.number())),
});
/** What a user may know about a group. Its channels are for administrators. */
export type OfferedGroup = z.output<typeof groupSchema>;

const fullGroupSchema = groupSchema.extend({
  /** In the order in which they are tried. */
  channels: z.array(z.string()),
  /** Those that share requests with the one before them. */
  together: z.array(z.string()),
  enabled: z.boolean(),
  selectable: z.boolean(),
  /** Who may use it although it is not open to everyone. */
  members: z.array(z.string()),
});
export type Group = z.output<typeof fullGroupSchema>;

/** What kind of model it is. Every model has one tag at most: the first with a word that its name contains. */
const tagSchema = z.object({ name: z.string(), icon: z.string() });
export type Tag = z.output<typeof tagSchema>;
const fullTagSchema = tagSchema.extend({
  keywords: z.array(z.string()),
  /** Null follows the markup for all other models. */
  markup: z.object({ percentage: z.number(), fixed_amount: z.number() }).nullable(),
  models: z.array(z.string()),
});
export type FullTag = z.output<typeof fullTagSchema>;

const markupSchema = z.object({ percentage: z.number(), fixed_amount: z.number() });
/** A model whose price changes when the markups by provider are turned into markups by tag. */
const markupChangeSchema = z.object({ model: z.string(), before: markupSchema, after: markupSchema });
export type MarkupChange = z.output<typeof markupChangeSchema>;
export type Markup = NonNullable<FullTag["markup"]>;
/** was is the name before, so that keys keep their order for the tag. */
export type TagForm = Omit<FullTag, "models"> & { was?: string };
export type GroupForm = Omit<Group, "id" | "tags" | "sources">;

const keysSchema = z.object({ keys: z.array(keySchema), total_count: z.number().nullish() });

const metricsSchema = z.object({
  spend: z.number(),
  total_tokens: z.number(),
  api_requests: z.number(),
  failed_requests: z.number(),
});

const activitySchema = z.object({
  results: z.array(
    z.object({
      date: z.string(),
      metrics: metricsSchema,
      breakdown: z.object({
        model_groups: z.record(z.string(), z.object({ metrics: metricsSchema })).nullish(),
      }),
    }),
  ),
});
export type Activity = z.output<typeof activitySchema>;

const requestSchema = z.object({
  id: z.string(),
  at: z.string(),
  seconds: num,
  model: z.string().nullable(),
  key: text,
  key_alias: text,
  spend: z.number(),
  prompt_tokens: z.number(),
  completion_tokens: z.number(),
  failed: z.boolean(),
  /** It passed more than one group or model. */
  moved: z.boolean(),
  charge: z.object({ group: text, name: text, ratio: num }).nullable(),
  steps: z.array(
    z.object({
      model: z.string().nullable(),
      group: text,
      name: text,
      result: z.enum(["answered", "failed", "skipped"]),
      kind: text,
      code: z.union([z.string(), z.number()]).nullish(),
      seconds: num,
      channel: text,
      channel_name: text,
    }),
  ),
  error: z.object({ kind: text, code: z.union([z.string(), z.number()]).nullish(), message: text }).nullable(),
  user_id: text,
  user_email: text,
  user_alias: text,
  /** Set when a team's balance paid for it. */
  team_id: text,
  team_name: text,
});
/** One request as the logs show it. The user and the channels are there for administrators only. */
export type Request = z.output<typeof requestSchema>;
export type Stop = Request["steps"][number];

/** Whose requests or balance a page shows. Only "all" comes with channels. */
export type Scope = "mine" | "all" | `team:${string}`;
/** Where a scope's own endpoints begin. */
const home = (scope: Scope) =>
  scope === "mine"
    ? "/loom/api/me"
    : scope === "all"
      ? "/loom/api/admin"
      : `/loom/api/teams/${encodeURIComponent(scope.slice(5))}`;
export type RequestFilter = {
  since: string;
  until: string;
  model?: string;
  key?: string;
  result?: "answered" | "failed";
  moved?: true;
  user_id?: string;
  team_id?: string;
  /** Leaves out what was paid from a team's balance. */
  own_balance?: true;
};
/** Teams can also be ranked by user, and administrators can use all of them. */
export type RankBy = "model" | "key" | "group" | "user" | "team" | "channel" | "provider";
const rankingSchema = z.object({
  total: z.number(),
  items: z.array(
    z.object({
      /** Null for requests that have none, such as those outside any group. */
      id: text,
      name: text,
      requests: z.number(),
      failed: z.number(),
      spend: z.number(),
      prompt_tokens: z.number(),
      completion_tokens: z.number(),
    }),
  ),
});
export type Ranked = z.output<typeof rankingSchema>["items"][number];
const requestsAt = (scope: Scope) => `${home(scope)}/requests`;

const latestSchema = z.object({ cursor: text, items: z.array(requestSchema) });
/** New requests since the cursor, oldest first. */
export const latestRequests = (scope: Scope, after: string | null, limit: number) =>
  request(`${requestsAt(scope)}/latest`, latestSchema, { query: { after: after ?? undefined, limit } });

const overTimeSchema = z.object({
  items: z.array(
    z.object({ at: z.string(), requests: z.number(), failed: z.number(), moved: z.number(), spend: z.number() }),
  ),
});
export type TimePart = z.output<typeof overTimeSchema>["items"][number];

const counts = { answered: z.number(), failed: z.number(), skipped: z.number() };
const byGroupSchema = z.object({
  items: z.array(
    z.object({
      group: z.string(),
      down: z.boolean(),
      ...counts,
      models: z.array(z.object({ model: z.string().nullable(), ...counts })),
    }),
  ),
});
/** What a group did in the last seven days. */
export type GroupWork = z.output<typeof byGroupSchema>["items"][number];

const trafficSchema = z.object({
  users: z.number(),
  requests: z.number(),
  spend: z.number(),
  items: z.array(
    z.object({
      user_id: text,
      user_email: text,
      user_alias: text,
      requests: z.number(),
      spend: z.number(),
      available: num,
    }),
  ),
});
export type Traffic = z.output<typeof trafficSchema>;

/** Prices are final. Group null stands for models that are in no channel. */
/** Lower prices at certain hours of the week, counted in UTC from Monday at midnight. Null while they are turned off. */
const offPeakSchema = z.object({ input: num, output: num, hours: z.array(z.number()) }).nullable();
export type OffPeak = NonNullable<z.output<typeof offPeakSchema>>;
const offerSchema = z.object({
  group: z.string().nullable(),
  automatic: z.boolean(),
  input: num,
  output: num,
  fee: z.number(),
  off_peak: offPeakSchema,
});
export type Offer = z.output<typeof offerSchema>;

const offeredModelSchema = z.object({
  name: z.string(),
  tag: text,
  mode: text,
  max_input_tokens: num,
  offers: z.array(offerSchema),
});
export type OfferedModel = z.output<typeof offeredModelSchema>;

const modelSchema = z.object({
  id: z.string(),
  name: z.string(),
  tag: text,
  target: text,
  provider: text,
  markup: z.object({ factor: z.number(), fee: z.number() }),
  price_key: text,
  /** The row of the price table it is billed by, where its own name has none. */
  priced_as: text,
  /** The price rises with the length of a request, and the highest is shown. */
  tiered: z.boolean(),
  editable: z.boolean(),
  blocked: z.boolean(),
  /** Why automatic updates switched it off: "gone" from the provider's list, or "unpriced". */
  paused: text,
  channel: text,
  api_base: text,
  own_price: z.boolean(),
  off_peak: offPeakSchema,
  priced: z.boolean(),
  input: num,
  output: num,
  cache_read: num,
  cache_write: num,
});
export type Model = z.output<typeof modelSchema>;

const settingsSchema = z.object({
  low_balance_threshold: z.number(),
  site_url: z.string(),
  verify_email: z.boolean(),
  notify_users: z.boolean(),
  notify_emails: z.array(z.string()),
  webhook_url: z.string(),
  webhook_format: z.string(),
  guide: z.string(),
  model_check_hours: z.number(),
  off_peak_prices: z.boolean(),
});
export type Settings = z.output<typeof settingsSchema>;

const healthSchema = z.object({
  every_hours: z.number(),
  items: z.array(
    z.object({
      model_id: z.string(),
      checks: z.number(),
      passed: z.number(),
      /** The last 48 checks, oldest first. */
      points: z.array(z.object({ at: z.string(), ok: z.boolean(), ms: num, error: text })),
    }),
  ),
});
export type Health = z.output<typeof healthSchema>["items"][number];

const changesSchema = z.object({
  added: z.array(z.string()),
  /** The part of added that waits for a price. */
  unpriced: z.array(z.string()),
  paused: z.array(z.string()),
  resumed: z.array(z.string()),
});
export type ModelChanges = z.output<typeof changesSchema>;

const channelSchema = z.object({
  id: z.string(),
  name: z.string(),
  icon: z.string(),
  provider: z.string(),
  enabled: z.boolean(),
  address: text,
  key_hint: text,
  rules: z.object({ weight: z.number(), rpm: num, tpm: num, timeout: num, cooldown: num }),
  models: z.array(modelSchema),
  /** Null until automatic updates are turned on for the first time. */
  follow: z
    .object({
      automatic: z.boolean(),
      checked_at: z.string(),
      error: z.string(),
      changed_at: text,
      changes: changesSchema.nullable(),
    })
    .nullable(),
});
export type Channel = z.output<typeof channelSchema>;
export type ChannelForm = Pick<Channel, "name" | "icon" | "rules"> & { key?: string; address?: string };

const routerSettingsSchema = z.object({
  current_values: z.object({
    fallbacks: z.array(z.record(z.string(), z.array(z.unknown()))).nullish(),
    routing_strategy: z.string(),
    num_retries: num,
    timeout: num,
    allowed_fails: num,
    cooldown_time: num,
  }),
  source: z.record(z.string(), z.string()),
});
export type RouterSettings = z.output<typeof routerSettingsSchema>;

const chatChunkSchema = z.object({
  choices: z
    .array(z.object({ delta: z.object({ content: text, reasoning_content: text }).nullish() }))
    .nullish()
    .transform((value) => value ?? []),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).nullish(),
});
export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

const usersSchema = z.object({
  total: z.number(),
  items: z.array(
    z.object({
      user_id: z.string(),
      user_email: text,
      user_alias: text,
      user_role: text,
      created_at: text,
      spend: z.number(),
      max_budget: num,
      available: num,
      key_count: z.number(),
      /** LiteLLM keeps null for users that were made before it had the field. */
      models: z
        .array(z.string())
        .nullable()
        .transform((models) => models ?? []),
      rpm_limit: num,
      tpm_limit: num,
      /** Exceptions to what each group allows by itself. */
      groups: z.record(z.string(), z.boolean()),
      full: num,
      /** Null when the user follows the setting for everyone. */
      low_balance_threshold: num,
    }),
  ),
});
export type User = z.output<typeof usersSchema>["items"][number];

const overviewSchema = z.object({
  users: z.number(),
  unlimited_users: z.number(),
  low_balance_users: z.number(),
  available: z.number(),
  spend: z.number(),
  low_balance_threshold: z.number(),
  gaps: z.object({
    team_keys_skip_balance: z.boolean(),
    ownerless_keys: z.number(),
    unpriced_models: z.array(z.string()),
    unpriced_models_refused: z.boolean(),
  }),
});
export type Overview = z.output<typeof overviewSchema>;

const priceStatusSchema = z.object({
  source: z.object({
    source: z.string(),
    url: text,
    fallback_reason: text,
    loaded_at: text,
    model_count: z.number(),
  }),
  schedule: z.object({ scheduled: z.boolean(), interval_hours: num, last_run: text, next_run: text }),
  recorded: z.object({ recorded_at: z.string() }).nullable(),
});

const priceChangesSchema = z.object({
  total: z.number(),
  items: z.array(
    z.object({
      id: z.number(),
      model: z.string(),
      provider: z.string(),
      old_input: num,
      new_input: num,
      old_output: num,
      new_output: num,
      old_cache_read: num,
      new_cache_read: num,
      old_cache_write: num,
      new_cache_write: num,
      detected_at: z.string(),
    }),
  ),
});
export type PriceChange = z.output<typeof priceChangesSchema>["items"][number];

const sessionsSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      current: z.boolean(),
      agent: text,
      address: text,
      created_at: text,
      seen_at: text,
      expires_at: text,
    }),
  ),
});
export type Session = z.output<typeof sessionsSchema>["items"][number];

const meSchema = z.object({
  user_id: z.string(),
  email: text,
  alias: text,
  role: text,
  low_balance_threshold: z.number(),
  /** True when it is this user's own line, false when it follows the one for everybody. */
  own_low_balance_threshold: z.boolean().default(false),
  /** Whether this user wants a mail when the balance runs low. */
  balance_mail: z.boolean().default(true),
  balance: balanceSchema,
});
export type Me = z.output<typeof meSchema>;

export const PAGE_SIZE = 20;

const registrationSchema = z.object({ mode: z.enum(["closed", "code", "open"]) });
export type RegistrationMode = z.output<typeof registrationSchema>["mode"];

const batchesSchema = z.object({
  total: z.number(),
  items: z.array(
    z.object({
      id: z.number(),
      amount: z.number(),
      note: z.string(),
      expires_at: text,
      created_at: z.string(),
      codes: z.number(),
      used: z.number(),
      unused: z.number(),
    }),
  ),
});
export type CodeBatch = z.output<typeof batchesSchema>["items"][number];

const codesSchema = z.object({
  total: z.number(),
  items: z.array(
    z.object({
      id: z.number(),
      hint: z.string(),
      status: z.enum(["unused", "used", "expired", "disabled"]),
      used_by: text,
      used_by_email: text,
      used_at: text,
    }),
  ),
});
export type Code = z.output<typeof codesSchema>["items"][number];

export type LedgerFilter = { userId?: string; kind?: string; since?: string; until?: string };

function ledgerPage(scope: Scope, filter: LedgerFilter, page: number, pageSize: number) {
  return request(`${home(scope)}/ledger`, ledgerSchema, {
    query: {
      page,
      page_size: pageSize,
      user_id: scope === "all" ? filter.userId : undefined,
      kind: filter.kind,
      since: filter.since && new Date(`${filter.since}T00:00:00`).toISOString(),
      until: filter.until && new Date(Date.parse(`${filter.until}T00:00:00`) + 86_400_000).toISOString(),
    },
  });
}

export async function wholeLedger(scope: Scope, filter: LedgerFilter): Promise<LedgerEntry[]> {
  const entries = new Map<number, LedgerEntry>();
  for (let page = 1; ; page++) {
    const { items } = await ledgerPage(scope, filter, page, 200);
    for (const entry of items) entries.set(entry.id, entry);
    if (items.length < 200) return [...entries.values()];
  }
}

const REFUSE_UNPRICED = "/config/block_requests_for_models_without_pricing";

/** What visitors and users get to see, depending on what the administrator has set up. */
const featuresSchema = z.object({
  registration: z.enum(["closed", "code", "open"]),
  email_code: z.boolean(),
  password_reset: z.boolean(),
  payments: z
    .object({
      currency: z.string(),
      rate: z.number(),
      minimum: z.number(),
      maximum: z.number(),
      presets: z.array(z.number()),
    })
    .nullable(),
});
export type PaymentTerms = NonNullable<z.output<typeof featuresSchema>["payments"]>;

const paymentSchema = z.object({
  id: z.string(),
  user_id: text,
  user_email: text,
  user_alias: text,
  /** In US dollars. */
  credit: z.number(),
  /** In the currency's smallest unit. */
  charged: z.number(),
  currency: z.string(),
  status: z.enum(["open", "processing", "paid", "failed", "expired"]),
  created_at: z.string(),
  credited_at: text,
});
export type Payment = z.output<typeof paymentSchema>;

const stripeSchema = z.object({
  configured: z.boolean(),
  enabled: z.boolean(),
  key_hint: text,
  has_webhook_secret: z.boolean().default(false),
  webhook_url: text,
  // Nothing below is there before the first save.
  currency: z.string().default("usd"),
  rate: z.number().default(1),
  minimum: z.number().default(5),
  maximum: z.number().default(1000),
  presets: z.array(z.number()).default([10, 20, 50, 100]),
});
export type StripeSettings = z.output<typeof stripeSchema>;
export type StripeForm = PaymentTerms & { secret_key: string | null; webhook_secret: string | null };

const mailSchema = z.object({
  configured: z.boolean(),
  host: text,
  port: num,
  security: text,
  username: text,
  has_password: z.boolean().nullish(),
  sender: text,
  sender_name: text,
  failed_at: text,
  failure: text,
});
export type MailSettings = z.output<typeof mailSchema>;
export type MailForm = {
  host: string;
  port: number;
  security: string;
  username: string;
  password: string | null;
  sender: string;
  sender_name: string;
};

const announcementSchema = z.object({
  id: z.number(),
  title: z.string(),
  body: z.string(),
  level: z.enum(["info", "warning"]),
  pinned: z.boolean(),
  starts_at: z.string(),
  ends_at: text,
  created_at: z.string(),
  updated_at: z.string(),
  seen: z.boolean().nullish(),
});
export type Announcement = z.output<typeof announcementSchema>;
export type AnnouncementForm = Pick<Announcement, "title" | "body" | "level" | "pinned" | "ends_at"> & {
  starts_at: string | null;
};

const operationSchema = z.object({
  id: z.number(),
  operator_id: text,
  operator_email: text,
  operator_alias: text,
  action: z.string(),
  target: text,
  target_email: text,
  fields: z.array(z.string()).nullish(),
  details: z.record(z.string(), z.unknown()).nullish(),
  address: text,
  created_at: z.string(),
});
/** One change an administrator made. */
export type Operation = z.output<typeof operationSchema>;

const teamFields = {
  id: z.string(),
  name: z.string(),
  models: z.array(z.string()),
  rpm_limit: num,
  tpm_limit: num,
  blocked: z.boolean(),
  created_at: text,
  spend: z.number(),
  max_budget: num,
  available: num,
  full: num,
  member_count: z.number(),
  key_count: z.number(),
};
const teamSchema = z.object(teamFields);
export type Team = z.output<typeof teamSchema>;
const roleSchema = z.enum(["manager", "member"]);
export type TeamRole = z.output<typeof roleSchema>;
const memberSchema = z.object({
  user_id: z.string(),
  user_email: text,
  user_alias: text,
  role: roleSchema,
  created_at: text,
  key_count: z.number(),
  spend: z.number(),
});
export type Member = z.output<typeof memberSchema>;
const teamDetailSchema = z.object({
  ...teamFields,
  manager: z.boolean(),
  balance: balanceSchema,
  members: z.array(memberSchema),
});
export type TeamDetail = z.output<typeof teamDetailSchema>;
/** LiteLLM keeps the sessions of its console in a team of its own, which is no team to anyone else. */
export const CONSOLE_TEAM = "litellm-dashboard";
/** The team whose balance a key spends. */
export const teamOf = (key: Key) => (key.team_id === CONSOLE_TEAM ? null : key.team_id);
/** A team's key in the shape of any other key, so that the same parts can show it. */
const teamKeySchema = z
  .object({
    token: z.string(),
    key_name: text,
    key_alias: text,
    spend: z.number(),
    max_budget: num,
    models: z.array(z.string()).nullish(),
    blocked: z.boolean().nullish(),
    expires: text,
    created_at: text,
    last_active: text,
    groups: z.object(choiceFields).nullish(),
    user_id: text,
    user_email: text,
    user_alias: text,
  })
  .transform(
    ({ groups, user_email, user_alias, ...key }): Key => ({
      ...key,
      team_id: null,
      rpm_limit: null,
      tpm_limit: null,
      metadata: { loom_groups: groups },
      user: { user_email, user_alias },
    }),
  );
const page = <T extends z.ZodType>(item: T) => z.object({ total: z.number(), items: z.array(item) });
type Since = { since?: string; until?: string; operator_id?: string };

export const queries = {
  features: () =>
    queryOptions({ queryKey: ["features"], queryFn: () => request("/loom/api/features", featuresSchema) }),
  payments: (scope: "mine" | "all", filter: { user_id?: string; status?: string }, at: number) =>
    queryOptions({
      queryKey: ["payments", scope, filter, at],
      queryFn: () =>
        request(`${home(scope)}/payments`, page(paymentSchema), {
          query: { ...filter, page: at, page_size: PAGE_SIZE },
        }),
    }),
  stripe: () => queryOptions({ queryKey: ["stripe"], queryFn: () => request("/loom/api/admin/stripe", stripeSchema) }),
  mail: () => queryOptions({ queryKey: ["mail"], queryFn: () => request("/loom/api/admin/mail", mailSchema) }),
  news: () =>
    queryOptions({
      queryKey: ["announcements", "mine"],
      queryFn: async () =>
        (await request("/loom/api/me/announcements", z.object({ items: z.array(announcementSchema) }))).items,
      refetchInterval: 120_000,
    }),
  announcements: () =>
    queryOptions({
      queryKey: ["announcements", "all"],
      queryFn: async () =>
        (await request("/loom/api/admin/announcements", z.object({ items: z.array(announcementSchema) }))).items,
    }),
  guide: () =>
    queryOptions({
      queryKey: ["guide"],
      queryFn: () => request("/loom/api/me/guide", z.object({ base_url: text, text: text })),
    }),
  operations: (filter: Since, at: number) =>
    queryOptions({
      queryKey: ["operations", filter, at],
      queryFn: () =>
        request("/loom/api/admin/operations", page(operationSchema), {
          query: { ...filter, page: at, page_size: PAGE_SIZE },
        }),
    }),
  myTeams: () =>
    queryOptions({
      queryKey: ["teams", "mine"],
      queryFn: async () =>
        (
          await request(
            "/loom/api/me/teams",
            z.object({ items: z.array(z.object({ ...teamFields, role: roleSchema.nullish() })) }),
          )
        ).items,
    }),
  team: (id: string) =>
    queryOptions({
      queryKey: ["teams", "one", id],
      queryFn: () => request(home(`team:${id}`), teamDetailSchema),
      refetchInterval: 30_000,
    }),
  teamKeys: (id: string) =>
    queryOptions({
      queryKey: ["teams", "keys", id],
      queryFn: async () =>
        (await request(`${home(`team:${id}`)}/keys`, z.object({ items: z.array(teamKeySchema) }))).items.map(
          (key): Key => ({ ...key, team_id: id }),
        ),
    }),
  teams: (search: string, at: number) =>
    queryOptions({
      queryKey: ["teams", "all", search, at],
      queryFn: () =>
        request("/loom/api/admin/teams", page(teamSchema), { query: { search, page: at, page_size: PAGE_SIZE } }),
    }),
  me: () =>
    queryOptions({ queryKey: ["me"], queryFn: () => request("/loom/api/me", meSchema), refetchInterval: 30_000 }),
  sessions: () =>
    queryOptions({
      queryKey: ["sessions"],
      queryFn: async () => (await request("/loom/api/me/sessions", sessionsSchema)).items,
    }),
  ledger: (scope: Scope, filter: LedgerFilter, page: number) =>
    queryOptions({
      queryKey: ["ledger", scope, filter, page],
      queryFn: () => ledgerPage(scope, filter, page, PAGE_SIZE),
    }),
  keys: (filter: { page: number; userId?: string; search?: string }) =>
    queryOptions({
      queryKey: ["keys", filter],
      queryFn: () =>
        request("/key/list", keysSchema, {
          query: {
            page: filter.page,
            size: PAGE_SIZE,
            return_full_object: true,
            expand: "user",
            user_id: filter.userId,
            search: filter.search,
            sort_by: "created_at",
            sort_order: "desc",
          },
        }),
    }),
  activity: (scope: "mine" | "all", range: Range) =>
    queryOptions({
      queryKey: ["activity", scope, dayKey(range.from), dayKey(range.to)],
      queryFn: () =>
        request(scope === "mine" ? "/loom/api/me/activity" : "/user/daily/activity/aggregated", activitySchema, {
          query: {
            start_date: dayKey(range.from),
            end_date: dayKey(range.to),
            timezone: new Date().getTimezoneOffset(),
          },
        }),
    }),
  requests: (scope: Scope, filter: RequestFilter, page: number) =>
    queryOptions({
      queryKey: ["requests", scope, filter, page],
      queryFn: () =>
        request(requestsAt(scope), z.object({ total: z.number(), items: z.array(requestSchema) }), {
          query: { ...filter, page, page_size: PAGE_SIZE },
        }),
    }),
  requestsOverTime: (scope: Scope, filter: RequestFilter, parts: number) =>
    queryOptions({
      queryKey: ["requests", scope, "over-time", filter, parts],
      queryFn: async () =>
        (await request(`${requestsAt(scope)}/over-time`, overTimeSchema, { query: { ...filter, parts } })).items,
    }),
  ranking: (scope: Scope, filter: RequestFilter, by: RankBy, limit = 100) =>
    queryOptions({
      queryKey: ["requests", scope, "ranking", filter, by, limit],
      queryFn: () => request(`${requestsAt(scope)}/ranking`, rankingSchema, { query: { ...filter, by, limit } }),
    }),
  groupWork: (scope: Scope, key?: string) =>
    queryOptions({
      queryKey: ["requests", scope, "by-group", key],
      queryFn: async () => (await request(`${requestsAt(scope)}/by-group`, byGroupSchema, { query: { key } })).items,
      refetchInterval: 30_000,
    }),
  traffic: (since: string) =>
    queryOptions({
      queryKey: ["traffic", since],
      queryFn: () => request("/loom/api/admin/traffic", trafficSchema, { query: { since, limit: 10_000 } }),
      refetchInterval: 60_000,
    }),
  key: (token: string) =>
    queryOptions({
      queryKey: ["keys", "one", token],
      queryFn: async () =>
        (
          await request("/key/list", keysSchema, {
            query: { key_hash: token, return_full_object: true, expand: "user", size: 1 },
          })
        ).keys[0] ?? null,
    }),
  offeredModels: () =>
    queryOptions({
      queryKey: ["offered-models"],
      queryFn: async () =>
        (await request("/loom/api/me/models", z.object({ items: z.array(offeredModelSchema) }))).items,
    }),
  offeredGroups: () =>
    queryOptions({
      queryKey: ["groups", "mine"],
      queryFn: () =>
        request("/loom/api/me/groups", z.object({ items: z.array(groupSchema), tags: z.array(tagSchema) })),
    }),
  groups: () =>
    queryOptions({
      queryKey: ["groups", "all"],
      queryFn: () =>
        request("/loom/api/admin/groups", z.object({ items: z.array(fullGroupSchema), tags: z.array(tagSchema) })),
    }),
  /** In the order in which they are matched. other is the markup of models without a tag of their own. */
  tags: () =>
    queryOptions({
      queryKey: ["tags"],
      queryFn: () =>
        request(
          "/loom/api/admin/tags",
          z.object({
            items: z.array(fullTagSchema),
            other: markupSchema,
            changes: z.array(markupChangeSchema),
          }),
        ),
    }),
  channels: () =>
    queryOptions({
      queryKey: ["channels"],
      queryFn: async () =>
        (await request("/loom/api/admin/channels", z.object({ items: z.array(channelSchema) }))).items,
    }),
  routerSettings: () =>
    queryOptions({
      queryKey: ["router-settings"],
      queryFn: () => request("/router/settings", routerSettingsSchema),
    }),
  overview: () =>
    queryOptions({ queryKey: ["overview"], queryFn: () => request("/loom/api/admin/overview", overviewSchema) }),
  users: (filter: { page: number; search?: string; show: "all" | "low" | "unlimited" }) =>
    queryOptions({
      queryKey: ["users", filter],
      queryFn: () => request("/loom/api/admin/users", usersSchema, { query: { ...filter, page_size: PAGE_SIZE } }),
    }),
  registration: () =>
    queryOptions({
      queryKey: ["registration"],
      queryFn: () => request("/loom/api/registration", registrationSchema),
    }),
  codeBatches: (page: number) =>
    queryOptions({
      queryKey: ["codes", page],
      queryFn: () => request("/loom/api/admin/codes/batches", batchesSchema, { query: { page, page_size: PAGE_SIZE } }),
    }),
  codes: (batchId: number, status: string, page: number) =>
    queryOptions({
      queryKey: ["codes", batchId, status, page],
      queryFn: () =>
        request("/loom/api/admin/codes", codesSchema, {
          query: { batch_id: batchId, status, page, page_size: PAGE_SIZE },
        }),
    }),
  refuseUnpriced: () =>
    queryOptions({
      queryKey: ["refuse-unpriced"],
      queryFn: () => request(REFUSE_UNPRICED, z.object({ enabled: z.boolean() })),
    }),
  models: () =>
    queryOptions({
      queryKey: ["models"],
      queryFn: async () => (await request("/loom/api/admin/models", z.object({ items: z.array(modelSchema) }))).items,
    }),
  modelHealth: () =>
    queryOptions({
      queryKey: ["models", "health"],
      queryFn: () => request("/loom/api/admin/models/health", healthSchema, { query: { days: 30 } }),
    }),
  settings: () =>
    queryOptions({ queryKey: ["settings"], queryFn: () => request("/loom/api/admin/settings", settingsSchema) }),
  priceStatus: () =>
    queryOptions({
      queryKey: ["prices", "status"],
      queryFn: () => request("/loom/api/admin/prices/status", priceStatusSchema),
    }),
  priceChanges: (scope: "mine" | "all", page: number) =>
    queryOptions({
      queryKey: ["prices", "changes", scope, page],
      queryFn: () =>
        request("/loom/api/admin/prices/changes", priceChangesSchema, { query: { scope, page, page_size: PAGE_SIZE } }),
    }),
};

/** An empty list of models means all of them. */
export type TeamForm = { name: string; models: readonly string[]; rpm_limit: number | null; tpm_limit: number | null };

/** What people may change about their own keys and a team's. Fields left out stay as they are. */
export type KeyChange = {
  key_alias?: string;
  models?: string[];
  max_budget?: number | null;
  duration?: string;
  groups?: GroupChoice | null;
};

export const actions = {
  sendEmailCode: (email: string) =>
    request("/loom/api/register/email-code", anything, { method: "POST", body: { email } }),
  forgotPassword: (email: string) =>
    request("/loom/api/password/forgot", anything, { method: "POST", body: { email } }),
  resetPassword: (token: string, password: string) =>
    request("/loom/api/password/reset", anything, { method: "POST", body: { token, password } }),
  /** Returns the page where the person pays. */
  pay: (amount: string) =>
    request("/loom/api/me/payments", z.object({ id: z.string(), url: z.string() }), {
      method: "POST",
      body: { amount },
    }),
  /** Asks Stripe about a payment, and credits it when it is paid. */
  refreshPayment: (scope: "mine" | "all", id: string) =>
    request(`${home(scope)}/payments/${encodeURIComponent(id)}/refresh`, paymentSchema, { method: "POST" }),
  saveStripe: (form: StripeForm) => request("/loom/api/admin/stripe", anything, { method: "PUT", body: form }),
  deleteStripe: () => request("/loom/api/admin/stripe", anything, { method: "DELETE" }),
  testStripe: () => request("/loom/api/admin/stripe/test", anything, { method: "POST" }),
  saveMail: (form: MailForm) => request("/loom/api/admin/mail", anything, { method: "PUT", body: form }),
  deleteMail: () => request("/loom/api/admin/mail", anything, { method: "DELETE" }),
  testMail: (to: string) => request("/loom/api/admin/mail/test", anything, { method: "POST", body: { to } }),
  testWebhook: () => request("/loom/api/admin/webhook/test", anything, { method: "POST" }),
  seeNews: () => request("/loom/api/me/announcements/seen", anything, { method: "POST" }),
  saveAnnouncement: (id: number | null, form: AnnouncementForm) =>
    request(`/loom/api/admin/announcements${id === null ? "" : `/${id}`}`, anything, {
      method: id === null ? "POST" : "PUT",
      body: form,
    }),
  deleteAnnouncement: (id: number) => request(`/loom/api/admin/announcements/${id}`, anything, { method: "DELETE" }),
  createTeam: (team: TeamForm) =>
    request("/loom/api/admin/teams", z.object({ id: z.string() }), { method: "POST", body: team }),
  updateTeam: (id: string, change: Partial<TeamForm> & { blocked?: boolean }) =>
    request(`/loom/api/admin/teams/${encodeURIComponent(id)}`, anything, { method: "PATCH", body: change }),
  deleteTeam: (id: string) =>
    request(`/loom/api/admin/teams/${encodeURIComponent(id)}`, anything, { method: "DELETE" }),
  changeTeamBalance: (id: string, change: { kind: string; amount: string; note: string }, idempotencyKey: string) =>
    request(`/loom/api/admin/teams/${encodeURIComponent(id)}/balance`, anything, {
      method: "POST",
      body: change,
      headers: { "Idempotency-Key": idempotencyKey },
    }),
  addMember: (team: string, email: string, role: TeamRole) =>
    request(`${home(`team:${team}`)}/members`, anything, { method: "POST", body: { email, role } }),
  setMemberRole: (team: string, user: string, role: TeamRole) =>
    request(`${home(`team:${team}`)}/members/${encodeURIComponent(user)}`, anything, {
      method: "PUT",
      body: { role },
    }),
  removeMember: (team: string, user: string) =>
    request(`${home(`team:${team}`)}/members/${encodeURIComponent(user)}`, anything, { method: "DELETE" }),
  createTeamKey: (team: string, key: { key_alias: string; models: string[]; max_budget?: number; duration?: string }) =>
    request(`${home(`team:${team}`)}/keys`, z.object({ key: z.string(), token: z.string() }), {
      method: "POST",
      body: key,
    }),
  login: (username: string, password: string) =>
    request("/v2/login", z.object({ token: z.string() }), { method: "POST", body: { username, password } }),
  logout: () => request("/session/logout", anything, { method: "POST" }),
  updateMe: (change: { alias?: string; low_balance_threshold?: number | null; balance_mail?: boolean }) =>
    request("/loom/api/me", anything, { method: "PATCH", body: change }),
  endSession: (id: string) =>
    request(`/loom/api/me/sessions/${encodeURIComponent(id)}`, anything, { method: "DELETE" }),
  endOtherSessions: () => request("/loom/api/me/sessions", z.object({ ended: z.number() }), { method: "DELETE" }),
  changePassword: (current_password: string, new_password: string) =>
    request("/user/password/change", anything, { method: "POST", body: { current_password, new_password } }),
  createKey: ({
    groups,
    ...key
  }: {
    key_alias: string;
    max_budget?: number;
    duration?: string;
    models: string[];
    user_id?: string;
    groups: GroupChoice | null;
  }) =>
    request("/key/generate", z.object({ key: z.string(), token: z.string() }), {
      method: "POST",
      body: { ...key, ...(groups ? { metadata: { loom_groups: groups } } : {}) },
    }),
  uncapSession: () => request("/loom/api/admin/session/uncap", anything, { method: "POST" }),
  setKeyGroups: (token: string, groups: GroupChoice | null) =>
    request(`/loom/api/admin/keys/${encodeURIComponent(token)}/groups`, anything, { method: "PUT", body: { groups } }),
  setUserGroups: (user_id: string, groups: Record<string, boolean>) =>
    request("/loom/api/admin/users/groups", anything, { method: "PUT", body: { user_id, groups } }),
  createGroup: (group: GroupForm) => request("/loom/api/admin/groups", anything, { method: "POST", body: group }),
  updateGroup: ({ id, ...group }: GroupForm & { id: string }) =>
    request(`/loom/api/admin/groups/${id}`, anything, { method: "PUT", body: group }),
  deleteGroup: (id: string) => request(`/loom/api/admin/groups/${id}`, anything, { method: "DELETE" }),
  orderGroups: (groups: readonly string[]) =>
    request("/loom/api/admin/groups/order", anything, { method: "PUT", body: { groups } }),
  /** Replaces all tags. Their order decides which one a model gets. */
  saveTags: (tags: readonly TagForm[], other: Markup) =>
    request("/loom/api/admin/tags", anything, { method: "PUT", body: { items: tags, other } }),
  convertMarkups: () => request("/loom/api/admin/tags/convert", anything, { method: "POST" }),
  createChannel: (channel: ChannelForm & { provider: string }) =>
    request("/loom/api/admin/channels", z.object({ id: z.string() }), { method: "POST", body: channel }),
  updateChannel: (id: string, channel: ChannelForm) =>
    request(`/loom/api/admin/channels/${id}`, anything, { method: "PUT", body: channel }),
  setChannelEnabled: (id: string, enabled: boolean) =>
    request(`/loom/api/admin/channels/${id}/enabled`, anything, { method: "PUT", body: { enabled } }),
  deleteChannel: (id: string) => request(`/loom/api/admin/channels/${id}`, anything, { method: "DELETE" }),
  addChannelModels: async (id: string, models: readonly { name: string; target: string }[]) => {
    // Each model takes the server a moment, and a provider can offer hundreds.
    for (let at = 0; at < models.length; at += 50)
      await request(`/loom/api/admin/channels/${id}/models`, anything, {
        method: "POST",
        body: { models: models.slice(at, at + 50) },
      });
  },
  /** Asks the provider, so it takes as long as the provider does. */
  offeredModels: async (id: string) =>
    (
      await request(
        `/loom/api/admin/channels/${id}/offered-models`,
        z.object({ items: z.array(z.object({ target: z.string(), priced: z.boolean() })) }),
      )
    ).items,
  followProvider: (id: string, enabled: boolean) =>
    request(`/loom/api/admin/channels/${id}/follow`, changesSchema, { method: "PUT", body: { enabled } }),
  moveModel: (id: string, channel: string) =>
    request(`/loom/api/admin/models/${encodeURIComponent(id)}/channel`, anything, {
      method: "PUT",
      body: { channel },
    }),
  deleteKey: (key: Key) => {
    const team = teamOf(key);
    return team
      ? request(`${home(`team:${team}`)}/keys/${encodeURIComponent(key.token)}`, anything, { method: "DELETE" })
      : request("/key/delete", anything, { method: "POST", body: { keys: [key.token] } });
  },
  setKeyBlocked: (token: string, blocked: boolean) =>
    request(blocked ? "/key/block" : "/key/unblock", anything, { method: "POST", body: { key: token } }),
  createUser: (user: { user_email: string; user_alias?: string; user_role: string; max_budget: number | null }) =>
    request("/user/new", z.object({ user_id: z.string() }), {
      method: "POST",
      body: { ...user, auto_create_key: false },
    }),
  updateKey: (key: {
    key: string;
    user_id?: string;
    key_alias?: string;
    models?: string[];
    max_budget?: number | null;
    rpm_limit?: number | null;
    tpm_limit?: number | null;
    duration?: string;
  }) => request("/key/update", anything, { method: "POST", body: key }),
  /** For one's own keys and a team's. */
  changeKey: (key: Key, change: KeyChange) => {
    const team = teamOf(key);
    return request(`${home(team ? `team:${team}` : "mine")}/keys/${encodeURIComponent(key.token)}`, anything, {
      method: "PATCH",
      body: change,
    });
  },
  updateUser: (user: {
    user_id: string;
    password?: string;
    user_role?: string;
    user_alias?: string;
    models?: string[];
    rpm_limit?: number | null;
    tpm_limit?: number | null;
  }) => request("/user/update", anything, { method: "POST", body: user }),
  deleteUser: (user_id: string) => request("/user/delete", anything, { method: "POST", body: { user_ids: [user_id] } }),
  changeBalance: (change: { user_id: string; kind: string; amount: string; note: string }, idempotencyKey: string) =>
    request("/loom/api/admin/balance", anything, {
      method: "POST",
      body: change,
      headers: { "Idempotency-Key": idempotencyKey },
    }),
  saveThreshold: (low_balance_threshold: number) =>
    request("/loom/api/admin/settings", anything, { method: "PUT", body: { low_balance_threshold } }),
  /** Null lets the user follow the line for everyone. */
  saveUserThreshold: (user_id: string, low_balance_threshold: number | null) =>
    request("/loom/api/admin/users/low-balance", anything, { method: "PUT", body: { user_id, low_balance_threshold } }),
  saveRegistration: (registration: RegistrationMode) =>
    request("/loom/api/admin/settings", anything, { method: "PUT", body: { registration } }),
  register: (account: { email: string; password: string; code: string; email_code?: string }) =>
    request("/loom/api/register", anything, { method: "POST", body: account }),
  redeem: (code: string) => request("/loom/api/me/redeem", anything, { method: "POST", body: { code } }),
  createCodes: (batch: { amount: string; count: number; note: string; expires_at?: string }) =>
    request("/loom/api/admin/codes/batches", z.object({ codes: z.array(z.string()) }), {
      method: "POST",
      body: batch,
    }),
  disableCodes: (wanted: { batch_id: number; code_id?: number }) =>
    request("/loom/api/admin/codes/disable", anything, { method: "POST", body: wanted }),
  syncPrices: () =>
    request("/loom/api/admin/prices/sync", z.object({ changed: z.number(), models: z.number() }), { method: "POST" }),
  schedulePrices: (hours: number | null) =>
    request("/loom/api/admin/prices/schedule", anything, { method: "PUT", body: { hours } }),
  createModel: (model: { model_name: string; litellm_params: Record<string, unknown> }) =>
    request("/model/new", anything, { method: "POST", body: { ...model, model_info: {} } }),
  updateModel: (
    id: string,
    change: {
      model_name?: string;
      blocked?: boolean;
      litellm_params?: Record<string, string | number | null>;
      model_info?: { base_model: string };
    },
  ) => request(`/model/${encodeURIComponent(id)}/update`, anything, { method: "PATCH", body: change }),
  /** Looks for the official price of every model that has none. The server does this by itself once an hour. */
  matchPrices: () => request("/loom/api/admin/prices/official/refresh", anything, { method: "POST" }),
  /** Sends one real request to the provider and keeps the result in the model's history. */
  checkModel: (id: string) =>
    request(
      `/loom/api/admin/models/${encodeURIComponent(id)}/check`,
      z.object({ ok: z.boolean(), ms: num, error: text }),
      { method: "POST" },
    ),
  saveSettings: (change: Partial<Settings>) =>
    request("/loom/api/admin/settings", anything, { method: "PUT", body: change }),
  /** One price for a model whichever channel it comes from. Null follows the official price. */
  setPrice: (name: string, price: { input: number; output: number } | null) =>
    request("/loom/api/admin/models/price", anything, { method: "PUT", body: { name, price } }),
  saveFallback: (model: string, fallback_models: string[]) =>
    request("/fallback", anything, { method: "POST", body: { model, fallback_models, fallback_type: "general" } }),
  deleteFallback: (model: string) =>
    request(`/fallback/${encodeURIComponent(model)}`, anything, {
      method: "DELETE",
      query: { fallback_type: "general" },
    }),
  saveRouterSettings: (router_settings: Record<string, string | number>) =>
    request("/config/update", anything, { method: "POST", body: { router_settings } }),
  /** Charged to the signed-in user like any other request. Without a group, the automatic ones answer. */
  chat: (model: string, group: string | null, messages: readonly ChatMessage[], signal: AbortSignal) =>
    stream("/v1/chat/completions", chatChunkSchema, {
      method: "POST",
      body: {
        model,
        messages,
        stream: true,
        stream_options: { include_usage: true },
        ...(group ? { metadata: { loom_groups: { groups: [group] } } } : {}),
      },
      signal,
    }),
  refuseUnpriced: (enabled: boolean) => request(REFUSE_UNPRICED, anything, { method: "PATCH", body: { enabled } }),
  deleteModel: (id: string) => request("/model/delete", anything, { method: "POST", body: { id } }),
};
