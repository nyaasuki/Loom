/** Where channels usually come from: LiteLLM's code for the provider, what to call it, and the mark it starts with. */
const known = [
  ["openai", "OpenAI", "openai"],
  ["anthropic", "Anthropic", "anthropic"],
  ["gemini", "Google Gemini", "gemini"],
  ["azure", "Azure OpenAI", "azure"],
  ["bedrock", "AWS Bedrock", "bedrock"],
  ["vertex_ai", "Google Vertex AI", "vertexai"],
  ["openrouter", "OpenRouter", "openrouter"],
  ["deepseek", "DeepSeek", "deepseek"],
  ["dashscope", "阿里云百炼", "bailian"],
  ["zai", "智谱", "zhipu"],
  ["moonshot", "月之暗面", "moonshot"],
  ["minimax", "MiniMax", "minimax"],
  ["volcengine", "火山引擎", "volcengine"],
  ["tencent", "腾讯云", "tencentcloud"],
  ["xiaomi_mimo", "小米 MiMo", "xiaomimimo"],
  ["xai", "xAI", "xai"],
  ["mistral", "Mistral", "mistral"],
  ["groq", "Groq", "groq"],
  ["cerebras", "Cerebras", "cerebras"],
  ["together_ai", "Together AI", "together"],
  ["fireworks_ai", "Fireworks", "fireworks"],
  ["novita", "Novita", "novita"],
  ["ollama", "Ollama", "ollama"],
  ["hosted_vllm", "vLLM", "vllm"],
] as const;

/** A relay that speaks OpenAI's language. To LiteLLM it is OpenAI at another address. */
export const RELAY = "relay";
export const OTHER = "other";

export const providerOptions = [
  ...known.slice(0, 1).map(([value, text]) => ({ value: value as string, text: text as string })),
  { value: RELAY, text: "兼容 OpenAI 的中转服务" },
  ...known.slice(1).map(([value, text]) => ({ value: value as string, text: text as string })),
  { value: OTHER, text: "其他供应商" },
];

export const providerText = (code: string | null): string =>
  known.find(([other]) => other === code)?.[1] ?? code ?? "未知供应商";

export const RELAY_TEXT = "OpenAI 兼容接口";

/** A channel that speaks OpenAI's language at another address is not OpenAI. */
export const sourceText = (provider: string | null, address: string | null): string =>
  provider === "openai" && address && !address.includes("//api.openai.com") ? RELAY_TEXT : providerText(provider);

/** A row of the price table without the maker in front, which the name tells anyway. */
export const officialName = (row: string) => row.slice(row.indexOf("/") + 1);

export const iconOf = (choice: string): string => {
  const mark = choice === RELAY ? "newapi" : known.find(([code]) => code === choice)?.[2];
  return mark ? `brand:${mark}` : "";
};
