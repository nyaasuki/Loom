/** How to point well-known tools and libraries at this gateway. Shown on the access guide. */
export type Snippet = { file: string; text: string };
type Values = { root: string; model: string };

const KEY = "你的密钥";

export const tools: readonly {
  id: string;
  name: string;
  note: string;
  /** Decision models answer questions instead of talking, so their examples need one of them. */
  decides?: boolean;
  snippets: (values: Values) => readonly Snippet[];
}[] = [
  {
    id: "curl",
    name: "命令行",
    note: "用于验证连接。",
    snippets: ({ root, model }) => [
      {
        file: "终端",
        text: `curl ${root}/v1/chat/completions \\
  -H "Authorization: Bearer ${KEY}" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "${model}", "messages": [{"role": "user", "content": "你好"}]}'`,
      },
    ],
  },
  {
    id: "claude-code",
    name: "Claude Code",
    note: "设置后在同一终端运行 claude。",
    snippets: ({ root, model }) => [
      {
        file: "终端",
        text: `export ANTHROPIC_BASE_URL="${root}"
export ANTHROPIC_AUTH_TOKEN="${KEY}"
export ANTHROPIC_MODEL="${model}"`,
      },
    ],
  },
  {
    id: "codex",
    name: "Codex",
    note: "密钥通过环境变量传入。",
    snippets: ({ root, model }) => [
      {
        file: "~/.codex/config.toml",
        text: `model = "${model}"
model_provider = "loom"

[model_providers.loom]
name = "Loom"
base_url = "${root}/v1"
env_key = "LOOM_API_KEY"
wire_api = "responses"`,
      },
      { file: "终端", text: `export LOOM_API_KEY="${KEY}"` },
    ],
  },
  {
    id: "opencode",
    name: "OpenCode",
    note: "可在 models 中添加其他模型。",
    snippets: ({ root, model }) => [
      {
        file: "opencode.json",
        text: JSON.stringify(
          {
            $schema: "https://opencode.ai/config.json",
            model: `loom/${model}`,
            providers: {
              loom: {
                name: "Loom",
                env: ["LOOM_API_KEY"],
                package: "@opencode/ai/providers/openai-compatible",
                settings: { baseURL: `${root}/v1` },
                models: { [model]: { name: model } },
              },
            },
          },
          null,
          2,
        ),
      },
      { file: "终端", text: `export LOOM_API_KEY="${KEY}"` },
    ],
  },
  {
    id: "python",
    name: "Python",
    note: "使用 OpenAI 官方 SDK。",
    snippets: ({ root, model }) => [
      {
        file: "main.py",
        text: `from openai import OpenAI

client = OpenAI(base_url="${root}/v1", api_key="${KEY}")
answer = client.chat.completions.create(
    model="${model}",
    messages=[{"role": "user", "content": "你好"}],
)
print(answer.choices[0].message.content)`,
      },
    ],
  },
  {
    id: "node",
    name: "Node.js",
    note: "使用 OpenAI 官方 SDK。",
    snippets: ({ root, model }) => [
      {
        file: "main.mjs",
        text: `import OpenAI from "openai";

const client = new OpenAI({ baseURL: "${root}/v1", apiKey: "${KEY}" });
const answer = await client.chat.completions.create({
  model: "${model}",
  messages: [{ role: "user", content: "你好" }],
});
console.log(answer.choices[0].message.content);`,
      },
    ],
  },
  {
    id: "google",
    name: "Google SDK",
    note: "使用 Google 官方 SDK，也可调用其他厂商的模型。",
    snippets: ({ root, model }) => [
      {
        file: "main.py",
        text: `from google import genai

client = genai.Client(api_key="${KEY}", http_options={"base_url": "${root}"})
answer = client.models.generate_content(model="${model}", contents="你好")
print(answer.text)`,
      },
      {
        file: "main.mjs",
        text: `import { GoogleGenAI } from "@google/genai";

const client = new GoogleGenAI({ apiKey: "${KEY}", httpOptions: { baseUrl: "${root}" } });
const answer = await client.models.generateContent({ model: "${model}", contents: "你好" });
console.log(answer.text);`,
      },
    ],
  },
  {
    id: "decisions",
    name: "决策模型",
    note: "用于是非、单选和打分，返回概率。Python 使用 typesafe-sdk。",
    decides: true,
    snippets: ({ root, model }) => [
      {
        file: "终端",
        text: `curl ${root}/v1/systemone \\
  -H "Authorization: Bearer ${KEY}" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "${model}", "state": "我的订单三周还没到",
       "questions": {"complaint": {"type": "noul", "instructions": "这是投诉吗？"}}}'`,
      },
      {
        file: "main.py",
        text: `from typesafe_sdk import Noul, TypeSafeClient

client = TypeSafeClient(api_key="${KEY}", base_url="${root}", model="${model}")
answer = client.system_one(
    state="我的订单三周还没到",
    questions={"complaint": Noul(instructions="这是投诉吗？")},
)
print(answer.answers["complaint"].noul)`,
      },
    ],
  },
];
