import { z } from "zod";
import { translateFailure } from "./failures.ts";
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
  [/^None of your groups offers this model/, "所选分组不提供这个模型，请换一个分组。"],
  [/^You cannot use some of these groups/, "有些分组不允许你使用，请重新选择。"],
  [/^Another group has this name/, "已经有同名的分组，请换一个名称。"],
  [/^LiteLLM has no provider named/, "LiteLLM 不认识这个供应商，请从列表里选择。"],
  [/^The channel is for/, "渠道和模型的供应商不同，不能移入。"],
  [/^ExceededBudget: User/, "余额已用完，充值后才能继续。"],
  [/^ExceededBudget: Team/, "团队余额已用完，充值后才能继续。"],
  [/^No mail server is set up/, "还没有设置发信邮箱。"],
  [/^The mail server did not accept the message\. /, "邮件服务器没有接受这封邮件："],
  [/^Enter the password again when you change/, "换了服务器或账号，要重新填写密码。"],
  [/^Too many requests from this address/, "这个网络请求得太频繁，请过一会儿再试。"],
  [/^A code was sent less than a minute ago/, "验证码刚刚发过，请一分钟后再试。"],
  [/^The email code is wrong or has expired/, "验证码不对或已过期，请重新发送。"],
  [/^This link has expired or was already used/, "这个链接已经过期或用过了，请重新申请。"],
  [/^No webhook is set up/, "还没有设置通知地址。"],
  [/^The webhook did not accept the message\. /, "通知地址没有接受这条消息："],
  [/^Only managers of this team can do this/, "只有团队管理者能这样做。"],
  [/^You have no such team|^This team does not exist/, "没有这个团队，或者你不在里面。"],
  [/^They are in this team already/, "这个人已经在团队里了。"],
  [/^No such account/, "没有这个账号，请先让对方注册。"],
  [/^They are not in this team/, "这个人已经不在团队里了。"],
  [/^You have no such key|^There is no such key/, "没有这个密钥，它可能已经被删除。"],
  [/^This announcement does not exist/, "这条公告已经被删除。"],
  [/^Enter the secret key/, "请填写 Stripe 密钥。"],
  [/^Online payment is not/, "现在不能在线充值，请联系管理员。"],
  [/^This payment does not exist/, "没有这笔充值。"],
  [/^Stripe charged a different amount/, "Stripe 收到的金额和这笔充值不一致，没有入账。请联系管理员核对。"],
  [/^Stripe could not be reached/, "暂时连不上 Stripe，请稍后再试。"],
  [/^Stripe refused the request: /, "Stripe 拒绝了请求："],
  [/^This provider has no list of models/, "这个供应商不提供模型列表，请在下面手动填写。"],
  [/^The provider refused the request: /, "上游拒绝了请求："],
  [/^The provider could not be reached: /, "连不上上游："],
  [/^The provider's answer is not a list of models/, "上游返回的不是模型列表，请检查接口地址。"],
  [/^The provider's list of models is empty/, "上游返回的模型列表是空的。"],
  [/^Something went wrong in Loom/, "Loom 出错了，原因在服务器日志里。"],
];

/** Falls back to the server's own words, which are more useful than a generic Chinese message. */
export function translate(message: string): string {
  const failure = translateFailure(message);
  if (failure) return failure;
  const between = /^Choose between (\S+) and (\S+) dollars/.exec(message);
  if (between) return `充值金额要在 $${between[1]} 和 $${between[2]} 之间。`;
  const [known, text] = translations.find(([known]) => known.test(message)) ?? [];
  if (!known || !text) return message;
  // What comes after a colon is the reason that another service gave.
  return text.endsWith("：") ? message.replace(known, text) : text;
}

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
