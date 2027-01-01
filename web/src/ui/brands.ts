/** Brand marks from LobeHub's icon set (MIT). The trademarks belong to their owners. */
const files = import.meta.glob<string>(
  "../../node_modules/@lobehub/icons-static-svg/icons/{openai,anthropic,claude,google,gemini,deepseek,qwen,zhipu,moonshot,kimi,minimax,doubao,bytedance,hunyuan,wenxin,stepfun,yi,baichuan,spark,internlm,sensenova,xiaomimimo,xai,grok,meta,mistral,cohere,perplexity,nvidia,microsoft,ai21,stability,midjourney,flux,elevenlabs,azure,aws,bedrock,googlecloud,vertexai,alibabacloud,bailian,volcengine,tencentcloud,baiducloud,huaweicloud,siliconcloud,modelscope,ppio,infinigence,qiniu,openrouter,newapi,aihubmix,groq,cerebras,together,fireworks,replicate,deepinfra,novita,sambanova,huggingface,cloudflare,vercel,github,ollama,vllm,lmstudio,codex,claudecode,opencode,geminicli,githubcopilot,cursor,windsurf,cline,roocode,kilocode,antigravity,trae,qoder,kiro,codebuddy,junie,amp,goose,openhands,openclaw,zencoder,devin,replit,v0,lovable,codegeex,cherrystudio,openwebui,dify,n8n}.svg",
  { query: "?url", import: "default", eager: true },
);

const names = [
  [
    "模型",
    [
      ["openai", "OpenAI"],
      ["anthropic", "Anthropic"],
      ["claude", "Claude"],
      ["google", "Google"],
      ["gemini", "Gemini"],
      ["deepseek", "DeepSeek"],
      ["qwen", "通义千问"],
      ["zhipu", "智谱"],
      ["moonshot", "月之暗面"],
      ["kimi", "Kimi"],
      ["minimax", "MiniMax"],
      ["doubao", "豆包"],
      ["bytedance", "字节跳动"],
      ["hunyuan", "混元"],
      ["wenxin", "文心"],
      ["stepfun", "阶跃星辰"],
      ["yi", "零一万物"],
      ["baichuan", "百川"],
      ["spark", "讯飞星火"],
      ["internlm", "书生"],
      ["sensenova", "商汤"],
      ["xiaomimimo", "小米 MiMo"],
      ["xai", "xAI"],
      ["grok", "Grok"],
      ["meta", "Meta"],
      ["mistral", "Mistral"],
      ["cohere", "Cohere"],
      ["perplexity", "Perplexity"],
      ["nvidia", "NVIDIA"],
      ["microsoft", "Microsoft"],
      ["ai21", "AI21"],
      ["stability", "Stability"],
      ["midjourney", "Midjourney"],
      ["flux", "Flux"],
      ["elevenlabs", "ElevenLabs"],
    ],
  ],
  [
    "云和平台",
    [
      ["azure", "Azure"],
      ["aws", "AWS"],
      ["bedrock", "AWS Bedrock"],
      ["googlecloud", "Google Cloud"],
      ["vertexai", "Vertex AI"],
      ["alibabacloud", "阿里云"],
      ["bailian", "阿里云百炼"],
      ["volcengine", "火山引擎"],
      ["tencentcloud", "腾讯云"],
      ["baiducloud", "百度智能云"],
      ["huaweicloud", "华为云"],
      ["siliconcloud", "硅基流动"],
      ["modelscope", "魔搭"],
      ["ppio", "PPIO"],
      ["infinigence", "无问芯穹"],
      ["qiniu", "七牛云"],
      ["openrouter", "OpenRouter"],
      ["newapi", "New API"],
      ["aihubmix", "AiHubMix"],
      ["groq", "Groq"],
      ["cerebras", "Cerebras"],
      ["together", "Together AI"],
      ["fireworks", "Fireworks"],
      ["replicate", "Replicate"],
      ["deepinfra", "DeepInfra"],
      ["novita", "Novita"],
      ["sambanova", "SambaNova"],
      ["huggingface", "Hugging Face"],
      ["cloudflare", "Cloudflare"],
      ["vercel", "Vercel"],
      ["github", "GitHub"],
      ["ollama", "Ollama"],
      ["vllm", "vLLM"],
      ["lmstudio", "LM Studio"],
    ],
  ],
  [
    "编程工具",
    [
      ["codex", "Codex"],
      ["claudecode", "Claude Code"],
      ["opencode", "OpenCode"],
      ["geminicli", "Gemini CLI"],
      ["githubcopilot", "GitHub Copilot"],
      ["cursor", "Cursor"],
      ["windsurf", "Windsurf"],
      ["cline", "Cline"],
      ["roocode", "Roo Code"],
      ["kilocode", "Kilo Code"],
      ["antigravity", "Antigravity"],
      ["trae", "Trae"],
      ["qoder", "Qoder"],
      ["kiro", "Kiro"],
      ["codebuddy", "CodeBuddy"],
      ["junie", "Junie"],
      ["amp", "Amp"],
      ["goose", "Goose"],
      ["openhands", "OpenHands"],
      ["openclaw", "OpenClaw"],
      ["zencoder", "Zencoder"],
      ["devin", "Devin"],
      ["replit", "Replit"],
      ["v0", "v0"],
      ["lovable", "Lovable"],
      ["codegeex", "CodeGeeX"],
      ["cherrystudio", "Cherry Studio"],
      ["openwebui", "Open WebUI"],
      ["dify", "Dify"],
      ["n8n", "n8n"],
    ],
  ],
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

export const brands = names.map(([kind, marks]) => ({
  kind,
  marks: marks.map(([id, label]) => ({ icon: `${PREFIX}${id}`, label })),
}));

/** The address to load an icon from, or null when it is text. */
export function pictureOf(icon: string): string | null {
  if (icon.startsWith("data:")) return icon;
  return icon.startsWith(PREFIX) ? urls.get(icon.slice(PREFIX.length)) ?? null : null;
}
