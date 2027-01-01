/** Every endpoint the console uses. Responses are checked here, so an upstream change fails in one visible place. */
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { errorMessage, request, stream } from "./api";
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
});
export type Balance = z.output<typeof balanceSchema>;

const ledgerSchema = z.object({
  total: z.number(),
  items: z.array(
    z.object({
      id: z.number(),
      user_id: z.string(),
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
      loom_groups: z
        .object({ groups: z.array(z.string()), tags: z.record(z.string(), z.array(z.string())).default({}) })
        .nullish()
        .catch({ groups: [], tags: {} }),
    })
    .nullish(),
  user: z.object({ user_email: text, user_alias: text }).nullish(),
});
export type Key = z.output<typeof keySchema>;

/** The groups a key uses, best first. tags holds another order for the models that a tag covers. */
export type GroupChoice = { groups: readonly string[]; tags: Readonly<Record<string, readonly string[]>> };

const groupSchema = z.object({
  id: z.string(),
  name: z.string(),
  icon: z.string(),
  note: z.string(),
  ratio: z.number(),
  tags: z.array(z.string()),
  automatic: z.boolean(),
});
/** What a user may know about a group. Its channels are for administrators. */
export type OfferedGroup = z.output<typeof groupSchema>;

const fullGroupSchema = groupSchema.extend({
  channels: z.array(z.string()),
  enabled: z.boolean(),
  selectable: z.boolean(),
});
export type Group = z.output<typeof fullGroupSchema>;

const tagSchema = z.object({ name: z.string(), keywords: z.array(z.string()) });
export type Tag = z.output<typeof tagSchema>;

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

/** One stop on a request's way. group is null outside any channel. Only administrators get the deployment. */
const stepSchema = z.object({
  model: z.string(),
  group: text,
  name: text,
  result: z.enum(["answered", "failed", "skipped"]),
  deployment: text,
  kind: text,
  code: num,
  seconds: num,
});
export type Step = z.output<typeof stepSchema>;

const logsSchema = z.object({
  total: z.number(),
  data: z.array(
    z.object({
      request_id: z.string(),
      spend: z.number(),
      prompt_tokens: z.number(),
      completion_tokens: z.number(),
      startTime: z.string(),
      endTime: text,
      model: text,
      model_id: text,
      model_group: text,
      user: text,
      status: text,
      metadata: z
        .object({
          user_api_key_alias: text,
          user_api_key_user_email: text,
          status: text,
          cost_breakdown: z
            .object({ original_cost: num, margin_percent: num, margin_fixed_amount: num })
            .nullish()
            .catch(null),
          spend_logs_metadata: z
            .object({
              loom_charge: z
                .object({
                  group: z.string(),
                  name: z.string(),
                  ratio: z.number(),
                })
                .nullish(),
              loom_trail: z.array(stepSchema).nullish(),
            })
            .nullish()
            .catch(null),
          error_information: z.object({ error_code: text, error_class: text, error_message: text }).nullish(),
        })
        .nullish(),
    }),
  ),
});
export type LogRow = z.output<typeof logsSchema>["data"][number];

/** Prices are final. Group null stands for models that are in no channel. */
const offerSchema = z.object({
  group: z.string().nullable(),
  automatic: z.boolean(),
  input: num,
  output: num,
  fee: z.number(),
});
export type Offer = z.output<typeof offerSchema>;

const offeredModelSchema = z.object({
  name: z.string(),
  mode: text,
  max_input_tokens: num,
  offers: z.array(offerSchema),
});
export type OfferedModel = z.output<typeof offeredModelSchema>;

const modelSchema = z.object({
  id: z.string(),
  name: z.string(),
  target: text,
  provider: text,
  markup: z.object({ factor: z.number(), fee: z.number() }),
  price_key: text,
  editable: z.boolean(),
  blocked: z.boolean(),
  channel: text,
  api_base: text,
  own_price: z.boolean(),
  priced: z.boolean(),
  input: num,
  output: num,
  cache_read: num,
  cache_write: num,
});
export type Model = z.output<typeof modelSchema>;

const channelSchema = z.object({
  id: z.string(),
  name: z.string(),
  icon: z.string(),
  provider: z.string(),
  enabled: z.boolean(),
  address: text,
  key_hint: text,
  rules: z.object({ priority: z.number(), weight: z.number(), rpm: num, tpm: num, timeout: num, cooldown: num }),
  models: z.array(modelSchema),
});
export type Channel = z.output<typeof channelSchema>;
export type ChannelForm = Pick<Channel, "name" | "icon" | "rules"> & { key?: string; address?: string };

const marginSchema = z.union([
  z.number().transform((percentage) => ({ percentage, fixed_amount: 0 })),
  z.object({ percentage: z.number().default(0), fixed_amount: z.number().default(0) }),
]);
export type Margin = z.output<typeof marginSchema>;

const marginsSchema = z.object({ values: z.record(z.string(), marginSchema), editable: z.boolean() });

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
      models: z.array(z.string()),
      rpm_limit: num,
      tpm_limit: num,
      /** Exceptions to what each group allows by itself. */
      groups: z.record(z.string(), z.boolean()),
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

const meSchema = z.object({
  user_id: z.string(),
  email: text,
  alias: text,
  role: text,
  low_balance_threshold: z.number(),
  balance: balanceSchema,
});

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

function ledgerPage(scope: "mine" | "all", filter: LedgerFilter, page: number, pageSize: number) {
  return request(scope === "mine" ? "/loom/api/me/ledger" : "/loom/api/admin/ledger", ledgerSchema, {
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

export async function wholeLedger(scope: "mine" | "all", filter: LedgerFilter): Promise<LedgerEntry[]> {
  const entries = new Map<number, LedgerEntry>();
  for (let page = 1; ; page++) {
    const { items } = await ledgerPage(scope, filter, page, 200);
    for (const entry of items) entries.set(entry.id, entry);
    if (items.length < 200) return [...entries.values()];
  }
}

const utc = (date: Date) => date.toISOString().slice(0, 19).replace("T", " ");

const REFUSE_UNPRICED = "/config/block_requests_for_models_without_pricing";
const MARGINS = "/config/cost_margin_config";

export const queries = {
  me: () =>
    queryOptions({ queryKey: ["me"], queryFn: () => request("/loom/api/me", meSchema), refetchInterval: 30_000 }),
  ledger: (scope: "mine" | "all", filter: LedgerFilter, page: number) =>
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
  /** Users get a version without channels, providers and addresses. */
  logs: (filter: {
    scope: "mine" | "all";
    page: number;
    range: Range;
    userId?: string;
    model?: string;
    keyAlias?: string;
    failed?: boolean;
  }) =>
    queryOptions({
      queryKey: ["logs", filter],
      queryFn: () =>
        request(filter.scope === "mine" ? "/loom/api/me/logs" : "/spend/logs/v2", logsSchema, {
          query: {
            page: filter.page,
            page_size: PAGE_SIZE,
            start_date: utc(filter.range.from),
            end_date: utc(filter.range.to),
            user_id: filter.scope === "mine" ? undefined : filter.userId,
            model_group: filter.model,
            key_alias: filter.keyAlias,
            status_filter: filter.failed ? "failure" : undefined,
          },
        }),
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
  channels: () =>
    queryOptions({
      queryKey: ["channels"],
      queryFn: async () =>
        (await request("/loom/api/admin/channels", z.object({ items: z.array(channelSchema) }))).items,
    }),
  margins: () => queryOptions({ queryKey: ["margins"], queryFn: () => request(MARGINS, marginsSchema) }),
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

export const actions = {
  login: (username: string, password: string) =>
    request("/v2/login", z.object({ token: z.string() }), { method: "POST", body: { username, password } }),
  logout: () => request("/session/logout", anything, { method: "POST" }),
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
    request("/key/generate", z.object({ key: z.string() }), {
      method: "POST",
      body: { ...key, ...(groups ? { metadata: { loom_groups: groups } } : {}) },
    }),
  uncapSession: () => request("/loom/api/admin/session/uncap", anything, { method: "POST" }),
  setKeyGroups: (token: string, groups: GroupChoice | null) =>
    request(`/loom/api/admin/keys/${encodeURIComponent(token)}/groups`, anything, { method: "PUT", body: { groups } }),
  setUserGroups: (user_id: string, groups: Record<string, boolean>) =>
    request("/loom/api/admin/users/groups", anything, { method: "PUT", body: { user_id, groups } }),
  createGroup: (group: Omit<Group, "id">) =>
    request("/loom/api/admin/groups", anything, { method: "POST", body: group }),
  updateGroup: ({ id, ...group }: Group) =>
    request(`/loom/api/admin/groups/${id}`, anything, { method: "PUT", body: group }),
  deleteGroup: (id: string) => request(`/loom/api/admin/groups/${id}`, anything, { method: "DELETE" }),
  orderGroups: (groups: readonly string[]) =>
    request("/loom/api/admin/groups/order", anything, { method: "PUT", body: { groups } }),
  saveTag: (tag: Tag) => request("/loom/api/admin/tags", anything, { method: "PUT", body: tag }),
  deleteTag: (name: string) => request("/loom/api/admin/tags", anything, { method: "DELETE", query: { name } }),
  createChannel: (channel: ChannelForm & { provider: string }) =>
    request("/loom/api/admin/channels", anything, { method: "POST", body: channel }),
  updateChannel: (id: string, channel: ChannelForm) =>
    request(`/loom/api/admin/channels/${id}`, anything, { method: "PUT", body: channel }),
  setChannelEnabled: (id: string, enabled: boolean) =>
    request(`/loom/api/admin/channels/${id}/enabled`, anything, { method: "PUT", body: { enabled } }),
  deleteChannel: (id: string) => request(`/loom/api/admin/channels/${id}`, anything, { method: "DELETE" }),
  addChannelModels: (id: string, models: readonly { name: string; target: string }[]) =>
    request(`/loom/api/admin/channels/${id}/models`, anything, { method: "POST", body: { models } }),
  moveModel: (id: string, channel: string) =>
    request(`/loom/api/admin/models/${encodeURIComponent(id)}/channel`, anything, {
      method: "PUT",
      body: { channel },
    }),
  deleteKey: (token: string) => request("/key/delete", anything, { method: "POST", body: { keys: [token] } }),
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
    key_alias: string;
    models: string[];
    max_budget: number | null;
    rpm_limit: number | null;
    tpm_limit: number | null;
    duration?: string;
  }) => request("/key/update", anything, { method: "POST", body: key }),
  updateOwnKey: (
    token: string,
    change: {
      key_alias: string;
      models: string[];
      max_budget: number | null;
      duration?: string;
      groups: GroupChoice | null;
    },
  ) => request(`/loom/api/me/keys/${encodeURIComponent(token)}`, anything, { method: "PATCH", body: change }),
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
  saveRegistration: (registration: RegistrationMode) =>
    request("/loom/api/admin/settings", anything, { method: "PUT", body: { registration } }),
  register: (account: { email: string; password: string; code: string }) =>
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
    change: { model_name?: string; blocked?: boolean; litellm_params?: Record<string, string | number | null> },
  ) => request(`/model/${encodeURIComponent(id)}/update`, anything, { method: "PATCH", body: change }),
  /** Sends one real request to the provider. */
  testModel: async (id: string, target: string) => {
    const { status, result } = await request(
      "/health/test_connection",
      z.object({ status: z.string(), result: z.object({ error: z.unknown() }) }),
      { method: "POST", body: { litellm_params: { model: target }, model_info: { id } } },
    );
    if (status !== "success") throw new Error(errorMessage(result.error));
  },
  /** Replaces every margin, so pass on the ones that stay. */
  saveMargins: (margins: Record<string, Margin>) =>
    request(MARGINS, anything, {
      method: "PATCH",
      body: Object.fromEntries(
        Object.entries(margins).map(([name, margin]) => [name, margin.fixed_amount ? margin : margin.percentage]),
      ),
    }),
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
