import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import { actions, type ChatMessage, queries } from "@/lib/data";
import { count, money, perMillion } from "@/lib/format";
import { currentSession } from "@/lib/session.ts";
import { Button, Field, Notice, Page, Select } from "@/ui/basics";
import { LoadError } from "@/ui/table";

/** Other kinds of model, such as embeddings and images, have endpoints of their own. */
const TALKS = new Set([null, "chat", "responses"]);

type Turn = ChatMessage & { id: number; thinking?: string; model?: string; tokens?: { input: number; output: number } };

/** LiteLLM caps what one console session may spend, apart from the user's own balance. */
function explain(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const capped = error instanceof ApiError && /budget/i.test(message);
  return capped ? "这次登录的对话测试额度已用完。退出后重新登录，就能继续测试。" : message;
}

export function Chat() {
  const client = useQueryClient();
  const { data: offered, error: loadError } = useQuery(queries.offeredModels());
  const models = offered?.filter((model) => TALKS.has(model.mode)) ?? [];
  const [chosen, setChosen] = useState("");
  const [system, setSystem] = useState("");
  const [text, setText] = useState("");
  const [turns, setTurns] = useState<readonly Turn[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [running, setRunning] = useState<AbortController | null>(null);
  const live = useRef<AbortController | null>(null);
  const [group, setGroup] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const isAdmin = currentSession()?.isAdmin === true;
  const uncapped = useRef(false);
  const model = models.find(({ name }) => name === chosen) ?? models[0];
  const names = useQuery(queries.offeredGroups()).data?.items;
  // Without a group the automatic ones answer, so a model outside them needs one.
  const automatic = model?.offers.find((offer) => offer.automatic);
  const choices = model?.offers.filter((offer) => offer.group !== null) ?? [];
  const offer = choices.find((other) => other.group === group) ?? automatic ?? choices[0];
  const asked = offer === automatic && offer?.group !== group ? null : offer?.group ?? null;

  useEffect(() => () => live.current?.abort(), []);
  useEffect(() => {
    // Newer browsers return a promise here, which React would take for a cleanup function.
    end.current?.scrollIntoView({ block: "nearest" });
  }, [turns]);

  async function ask(event: FormEvent) {
    event.preventDefault();
    const content = text.trim();
    if (!content || !model || running) return;
    const controller = new AbortController();
    live.current = controller;
    const id = Date.now();
    const question: Turn = { id, role: "user", content };
    const history = [...turns, question];
    let answer: Turn = { id: id + 1, role: "assistant", content: "", model: model.name };
    setRunning(controller);
    setProblem(null);
    setText("");
    setTurns([...history, answer]);
    try {
      const messages = [
        ...(system.trim() ? [{ role: "system" as const, content: system.trim() }] : []),
        ...history.map(({ role, content }) => ({ role, content })),
      ];
      if (isAdmin && !uncapped.current) {
        await actions.uncapSession();
        uncapped.current = true;
      }
      for await (const { choices, usage } of actions.chat(model.name, asked, messages, controller.signal)) {
        const delta = choices[0]?.delta;
        answer = {
          ...answer,
          content: answer.content + (delta?.content ?? ""),
          thinking: (answer.thinking ?? "") + (delta?.reasoning_content ?? ""),
          ...(usage ? { tokens: { input: usage.prompt_tokens, output: usage.completion_tokens } } : {}),
        };
        setTurns([...history, answer]);
      }
    } catch (error) {
      if (!controller.signal.aborted) setProblem(explain(error));
    }
    // A question without an answer goes back to the input, so the next request starts from a valid conversation.
    if (!answer.content) {
      setTurns(turns);
      setText(content);
    }
    live.current = null;
    setRunning(null);
    await client.invalidateQueries({ queryKey: ["me"] });
  }

  return (
    <Page
      title="对话测试"
      lead={`直接试用模型，${isAdmin ? "花费记在你自己名下" : "费用从你的余额扣除"}。对话只保存在这个页面，刷新后就会清空。`}
      actions={
        <Button disabled={turns.length === 0 || running !== null} onClick={() => setTurns([])}>
          清空对话
        </Button>
      }
    >
      {loadError ? <LoadError error={loadError} /> : null}
      {offered && models.length === 0 ? <Notice tone="warn">还没有可以对话的模型，请联系管理员开放。</Notice> : null}
      <Field
        label="模型"
        hint={
          offer
            ? `输入 ${perMillion(offer.input)}，输出 ${perMillion(offer.output)}，每百万 tokens${
                offer.fee > 0 ? `，每次请求另加 ${money(offer.fee)}` : ""
              }`
            : undefined
        }
      >
        {(id) => (
          <Select
            id={id}
            className="w-fit max-w-full min-w-60"
            disabled={running !== null}
            value={model?.name ?? ""}
            onChange={(event) => setChosen(event.target.value)}
          >
            {models.map(({ name }) => (
              <option key={name}>{name}</option>
            ))}
          </Select>
        )}
      </Field>
      {choices.length > 0 ? (
        <Field label="分组" hint="选“自动”时，失败后会换成其他自动分组，价格也可能随之变化。">
          {(id) => (
            <Select
              id={id}
              className="w-fit max-w-full min-w-60"
              disabled={running !== null}
              value={asked ?? ""}
              onChange={(event) => setGroup(event.target.value)}
            >
              {automatic ? <option value="">自动</option> : null}
              {choices.map(({ group: id }) => (
                <option key={id} value={id ?? ""}>
                  {names?.find((item) => item.id === id)?.name ?? id}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}
      <details>
        <summary className="w-fit cursor-pointer font-medium">系统提示词（可选）</summary>
        <textarea
          aria-label="系统提示词"
          rows={3}
          placeholder="例如：你是一名翻译，把我说的话翻译成英文。"
          className="border-line bg-raised mt-2 w-full rounded-md border px-3 py-2"
          value={system}
          onChange={(event) => setSystem(event.target.value)}
        />
      </details>
      <div role="log" aria-label="对话" aria-busy={running !== null} className="flex flex-col gap-5">
        {turns.map((turn) => (
          <TurnView key={turn.id} turn={turn} waiting={running !== null && turn === turns.at(-1)} />
        ))}
        <div ref={end} />
      </div>
      {problem ? <Notice tone="bad">{problem}</Notice> : null}
      <form className="flex items-end gap-2" onSubmit={ask}>
        <textarea
          aria-label="消息"
          rows={3}
          placeholder="输入消息，按 Enter 发送，按 Shift + Enter 换行"
          className="border-line bg-raised min-w-0 flex-1 rounded-md border px-3 py-2"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            // Enter also confirms a word in a Chinese input method.
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }}
        />
        {running ? (
          <Button onClick={() => running.abort()}>停止</Button>
        ) : (
          <Button type="submit" tone="primary" disabled={!text.trim() || !model}>
            发送
          </Button>
        )}
      </form>
    </Page>
  );
}

function TurnView({ turn, waiting }: { turn: Turn; waiting: boolean }) {
  const mine = turn.role === "user";
  return (
    <article className={mine ? "bg-panel max-w-[75ch] self-end rounded-lg px-4 py-3" : "max-w-[75ch]"}>
      <p className="text-muted mb-1 text-[13px]">
        {mine ? "你" : turn.model}
        {turn.tokens ? `，输入 ${count(turn.tokens.input)}，输出 ${count(turn.tokens.output)} tokens` : ""}
      </p>
      {turn.thinking ? (
        <details className="text-muted mb-2">
          <summary className="w-fit cursor-pointer">思考过程</summary>
          <p className="mt-1 break-words whitespace-pre-wrap">{turn.thinking}</p>
        </details>
      ) : null}
      <p className="break-words whitespace-pre-wrap">{turn.content || (waiting ? "正在回答…" : "")}</p>
    </article>
  );
}
