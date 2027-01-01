/** Chinese wording for the failures that server/loom_server/failures.py describes. */

const kinds: Readonly<Record<string, string>> = {
  ContextWindowExceededError: "输入太长",
  ContentPolicyViolationError: "内容被拦截",
  UnsupportedParamsError: "不支持某个参数",
  UnprocessableEntityError: "请求无效",
  BadRequestError: "请求无效",
  AuthenticationError: "服务配置有误",
  PermissionDeniedError: "服务配置有误",
  NotFoundError: "模型不存在",
  RateLimitError: "请求太多",
  Timeout: "超时",
  ServiceUnavailableError: "暂时不可用",
  InternalServerError: "服务出错",
};

export const failureKind = (kind: string | null) => kinds[kind ?? ""] ?? "没有成功";

const advice: readonly (readonly [string, string])[] = [
  ["The input is longer than this model allows.", "输入超过了这个模型的长度上限。"],
  ["The content filter refused this request.", "内容审核拒绝了这次请求。"],
  ["This model does not support one of the request's parameters.", "这个模型不支持请求里的某个参数。"],
  [
    "The request was refused as invalid. Check its parameters and messages.",
    "请求被判定为无效，请检查参数和消息内容。",
  ],
  ["This service is not set up correctly. Tell the administrator.", "服务配置有误，请联系管理员。"],
  ["This model is not available. Tell the administrator.", "这个模型现在不能用，请联系管理员。"],
  ["Too many requests right now. Try again shortly.", "现在请求太多，请稍后再试。"],
  ["The model took too long to answer.", "模型回答超时。"],
  ["The model is unavailable right now. Try again shortly.", "模型暂时不可用，请稍后再试。"],
  ["The model failed to answer. Try again shortly.", "模型没有回答成功，请稍后再试。"],
];

/** Null when the message is not one of Loom's. */
export function translateFailure(message: string): string | null {
  const found = advice.find(([english]) => message.startsWith(english));
  if (!found) return null;
  const [english, chinese] = found;
  const groups = message.slice(english.length).replace(/^ Groups: /, "");
  return groups
    ? `${chinese}分组情况：${groups.replaceAll(" (not tried)", "（未尝试）").replaceAll(", ", "，")}`
    : chinese;
}
