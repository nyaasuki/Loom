import { z } from "zod";
import { currentSession, forgetSession } from "./session.ts";

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type Options = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
};

/** LiteLLM wraps error text in several shapes, sometimes with a printed Python dict inside. */
export function errorMessage(body: unknown): string {
  if (typeof body === "string") return /^\{'error': ['"](.*)['"]\}$/s.exec(body)?.[1] ?? body;
  if (Array.isArray(body)) return body.map((item) => errorMessage(item?.msg ?? item)).join("；");
  if (body && typeof body === "object") {
    const { detail, error, message } = body as Record<string, unknown>;
    return errorMessage(detail ?? error ?? message ?? "请求失败");
  }
  return "请求失败";
}

const translations: readonly (readonly [RegExp, string])[] = [
  [/^Invalid credentials used to access UI/, "账号或密码不正确。"],
  [/balance is lower than the amount/, "扣减金额超过了可用余额。"],
  [/balance changed while this request ran/, "余额刚刚发生了变化，请确认后重试。"],
  [/no balance to clear/, "该用户没有可清零的余额。"],
  [/already limited by balance/, "该用户已经按余额限制。"],
  [/User with email .* already exists|user_email.*exists/i, "这个邮箱已经有账号了。"],
  [/key with alias .* already exists/i, "已经有同名的密钥，请换一个名称。"],
  [/^This code does not exist/, "没有这个兑换码，请检查是否输错。"],
  [/^This code is used/, "这个兑换码已经用过了。"],
  [/^This code is expired/, "这个兑换码已经过期。"],
  [/^This code is disabled/, "这个兑换码已经停用。"],
  [/has no spending limit, so it does not need/, "你的账号不限额度，不需要兑换。"],
  [/^Registration is closed/, "现在不开放注册，请联系管理员。"],
  [/^A code is required to register/, "请填写兑换码。"],
  [/^Too many accounts were created/, "这个网络注册的账号太多，请一小时后再试。"],
  [/^Password does not meet the required policy/, "密码不符合要求。"],
  [/^This password appears in known data breaches/, "这个密码在已知的泄露数据里出现过，请换一个。"],
  [/Current password is incorrect/i, "当前密码不正确。"],
  [/max_budget .* cannot exceed the caller's own max_budget/, "密钥的花费上限不能超过你的累计额度。"],
  [/^No deployments available for selected model/, "所选分组现在没有可用的渠道，请稍后再试，或者换一个分组。"],
  [/^None of your groups offers this model/, "所选分组不提供这个模型，请换一个分组。"],
  [/^You cannot use some of these groups/, "有些分组不允许你使用，请重新选择。"],
  [/^Another group has this name/, "已经有同名的分组，请换一个名称。"],
  [/^LiteLLM has no provider named/, "LiteLLM 不认识这个供应商，请从列表里选择。"],
  [/^The channel is for/, "渠道和模型的供应商不同，不能移入。"],
  [/^ExceededBudget: User/, "余额已用完，充值后才能继续。"],
];

/** Falls back to the server's own words, which are more useful than a generic Chinese message. */
export const translate = (message: string) => translations.find(([known]) => known.test(message))?.[1] ?? message;

async function send(path: string, options: Options): Promise<Response> {
  const query = Object.entries(options.query ?? {}).filter(([, value]) => value !== undefined && value !== "");
  const search = new URLSearchParams(query.map(([key, value]) => [key, String(value)])).toString();
  const session = currentSession();
  const response = await fetch(search ? `${path}?${search}` : path, {
    method: options.method ?? "GET",
    headers: {
      Accept: "application/json",
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(session ? { Authorization: `Bearer ${session.key}` } : {}),
      ...options.headers,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
  });
  if (response.ok) return response;
  const message = errorMessage(parseJson(await response.text())) || `请求失败（${response.status}）`;
  if (response.status === 401 && session && isExpired(message)) {
    forgetSession();
    window.location.assign("/loom/login");
  }
  throw new ApiError(translate(message), response.status);
}

export async function request<T extends z.ZodType>(
  path: string,
  schema: T,
  options: Options = {},
): Promise<z.output<T>> {
  const response = await send(path, options);
  return schema.parse(parseJson(await response.text()));
}

/** Yields each event of a server-sent stream. A failure after the stream has started arrives as an event too. */
export async function* stream<T extends z.ZodType>(
  path: string,
  schema: T,
  options: Options,
): AsyncGenerator<z.output<T>> {
  const response = await send(path, options);
  if (!response.body) return;
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let waiting = "";
  while (true) {
    const { done, value } = await reader.read();
    const lines = (waiting + (value ?? "")).split("\n");
    waiting = done ? "" : lines.pop() ?? "";
    for (const line of lines) {
      const data = /^data:\s*(.+?)\s*$/.exec(line)?.[1];
      if (!data || data === "[DONE]") continue;
      const event = parseJson(data);
      if (event && typeof event === "object" && "error" in event) {
        throw new ApiError(translate(errorMessage(event.error)), response.status);
      }
      yield schema.parse(event);
    }
    if (done) return;
  }
}

const isExpired = (message: string) => /expired|invalid proxy server token|token_not_found/i.test(message);

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
