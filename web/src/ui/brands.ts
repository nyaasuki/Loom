/** Brand marks from LobeHub's icon set (MIT). The trademarks belong to their owners. */
const files = import.meta.glob<string>(
  "../../node_modules/@lobehub/icons-static-svg/icons/{openai,azure-color,bedrock-color,aws-color,anthropic,claude-color,google-color,gemini-color,vertexai-color,deepseek-color,qwen-color,alibabacloud-color,zhipu-color,moonshot,kimi-color,minimax-color,doubao-color,volcengine-color,hunyuan-color,wenxin-color,stepfun-color,siliconcloud-color,mistral-color,xai,grok,meta-color,cohere-color,groq,openrouter-color,perplexity-color,together-color,cloudflare-color,nvidia-color,ollama,github}.svg",
  { query: "?url", import: "default", eager: true },
);

const names = [
  ["openai", "OpenAI"],
  ["azure", "Azure"],
  ["bedrock", "AWS Bedrock"],
  ["aws", "AWS"],
  ["anthropic", "Anthropic"],
  ["claude", "Claude"],
  ["google", "Google"],
  ["gemini", "Gemini"],
  ["vertexai", "Vertex AI"],
  ["deepseek", "DeepSeek"],
  ["qwen", "通义千问"],
  ["alibabacloud", "阿里云"],
  ["zhipu", "智谱"],
  ["moonshot", "月之暗面"],
  ["kimi", "Kimi"],
  ["minimax", "MiniMax"],
  ["doubao", "豆包"],
  ["volcengine", "火山引擎"],
  ["hunyuan", "混元"],
  ["wenxin", "文心"],
  ["stepfun", "阶跃星辰"],
  ["siliconcloud", "硅基流动"],
  ["mistral", "Mistral"],
  ["xai", "xAI"],
  ["grok", "Grok"],
  ["meta", "Meta"],
  ["cohere", "Cohere"],
  ["groq", "Groq"],
  ["openrouter", "OpenRouter"],
  ["perplexity", "Perplexity"],
  ["together", "Together AI"],
  ["cloudflare", "Cloudflare"],
  ["nvidia", "NVIDIA"],
  ["ollama", "Ollama"],
  ["github", "GitHub"],
] as const;

const urls = new Map(
  Object.entries(files).map(([path, url]) => [
    path
      .split("/")
      .at(-1)
      ?.replace(/(-color)?\.svg$/, "") ?? "",
    url,
  ]),
);

const PREFIX = "brand:";

export const brands = names.map(([id, label]) => ({ icon: `${PREFIX}${id}`, label }));

/** The address to load an icon from, or null when it is text. */
export function pictureOf(icon: string): string | null {
  if (icon.startsWith("data:")) return icon;
  return icon.startsWith(PREFIX) ? urls.get(icon.slice(PREFIX.length)) ?? null : null;
}
