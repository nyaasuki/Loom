/** Brand marks from LobeHub's icon set (MIT). The trademarks belong to their owners. */
const files = import.meta.glob<string>(
  "../../node_modules/@lobehub/icons-static-svg/icons/{openai,anthropic,claude-color,google-color,gemini-color,deepseek-color,qwen-color,zhipu-color,moonshot,kimi-color,minimax-color,doubao-color,bytedance-color,hunyuan-color,wenxin-color,stepfun-color,yi-color,baichuan-color,spark-color,internlm-color,sensenova-color,xiaomimimo,xai,grok,meta-color,mistral-color,cohere-color,perplexity-color,nvidia-color,microsoft-color,ai21,stability-color,midjourney,flux,elevenlabs,azure-color,aws-color,bedrock-color,googlecloud-color,vertexai-color,alibabacloud-color,bailian-color,volcengine-color,tencentcloud-color,baiducloud-color,huaweicloud-color,siliconcloud-color,modelscope-color,ppio-color,infinigence-color,qiniu-color,openrouter-color,newapi-color,aihubmix-color,groq,cerebras-color,together-color,fireworks-color,replicate,deepinfra-color,novita-color,sambanova-color,huggingface-color,cloudflare-color,vercel,github,ollama,vllm-color,lmstudio,codex-color,claudecode-color,opencode,geminicli-color,githubcopilot,cursor,windsurf,cline,roocode,kilocode,antigravity-color,trae-color,qoder-color,kiro-color,codebuddy-color,junie-color,amp-color,goose,openhands-color,openclaw-color,zencoder-color,devin-color,replit-color,v0,lovable-color,codegeex-color,cherrystudio-color,openwebui,dify-color,n8n-color}.svg",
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
