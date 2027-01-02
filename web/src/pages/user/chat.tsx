/** Trying a model out. The conversation lives in this page only. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { field, idle, isNarrow } from "@/dots/field.ts";
import { Glyph } from "@/dots/glyph.tsx";
import { halftone } from "@/dots/halftone.ts";
import { palette } from "@/dots/palette.ts";
import { box } from "@/dots/shapes.ts";
import { type Draw, Stage } from "@/dots/stage.tsx";
import { loadingMarks, useEvery, useTurning } from "@/dots/use-field.ts";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/cn.ts";
import { actions, type ChatMessage, type Offer, queries } from "@/lib/data";
import { count, money, perMillion } from "@/lib/format";
import { currentSession } from "@/lib/session.ts";
import { Notice, Page } from "@/ui/basics";
import { Icon } from "@/ui/icon";
import { LoadError } from "@/ui/table";

const Prose = lazy(() => import("@/components/prose.tsx"));

/** Other kinds of model, such as embeddings and images, have endpoints of their own. */
const TALKS = new Set([null, "chat", "responses"]);

type Turn = ChatMessage & {
  id: number;
  thinking?: string;
  model?: string;
  tokens?: { input: number; output: number };
  cost?: number;
  stopped?: boolean;
};

/** LiteLLM caps what one console session may spend, apart from the user's own balance. */
function explain(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const capped = error instanceof ApiError && /budget/i.test(message);
  return capped ? "这次登录的对话额度已用完。退出后重新登录，就能继续。" : message;
}

/** The model's name fills the room until someone speaks. */
const nameplate =
  (name: string): Draw =>
  ({ w, h }) => ({
    dots: name ? halftone(name, box(w, h, isNarrow() ? 22 : 90), isNarrow() ? 4.4 : 6.5, "ink") : [],
    tick: (pool, i, now, look) => {
      const wave = Math.sin(pool.toX[i]! * 0.014 - idle(now) * 0.002 + pool.toY[i]! * 0.01);
      look.r *= 1 + wave * 0.12;
      if (wave > 0.93) look.c = palette.blue;
    },
  });

const costOf = (offer: Offer | undefined, input: number, output: number) =>
  offer && offer.input !== null && offer.output !== null
    ? input * offer.input + output * offer.output + offer.fee
    : undefined;

export function Chat() {
  const client = useQueryClient();
  const { data: offered, error: loadError } = useQuery(queries.offeredModels());
  const models = offered?.filter((model) => TALKS.has(model.mode)) ?? [];
  const [chosen, setChosen] = useState("");
  const [group, setGroup] = useState("");
  const [system, setSystem] = useState("");
  const [guided, setGuided] = useState(false);
  const [text, setText] = useState("");
  const [turns, setTurns] = useState<readonly Turn[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [running, setRunning] = useState<AbortController | null>(null);
  const live = useRef<AbortController | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const isAdmin = currentSession()?.isAdmin === true;
  const uncapped = useRef(false);
  const model = models.find(({ name }) => name === chosen) ?? models[0];
  const groups = useQuery(queries.offeredGroups()).data?.items;
  // Without a group the automatic ones answer, so a model outside them needs one.
  const automatic = model?.offers.find((offer) => offer.automatic);
  const choices = model?.offers.filter((offer) => offer.group !== null) ?? [];
  const offer = choices.find((other) => other.group === group) ?? automatic ?? choices[0] ?? model?.offers[0];
  const asked = offer === automatic && offer?.group !== group ? null : offer?.group ?? null;
  // The automatic groups can differ in price, and the answer does not tell which one it came from.
  const sure = asked !== null || new Set(model?.offers.filter((o) => o.automatic).map((o) => o.output)).size <= 1;
  const empty = turns.length === 0;
  const draw = useMemo(() => nameplate(empty ? model?.name ?? "" : ""), [empty, model?.name]);

  useEffect(() => () => live.current?.abort(), []);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [turns]);
  useEvery(900, () => {
    const mark = running && log.current?.querySelector("[data-speaking]");
    if (mark) field.ringOn(mark, "blue", 0.45);
  });

  async function ask(event: FormEvent) {
    event.preventDefault();
    const content = text.trim();
    if (!content || !model || running) return;
    const controller = new AbortController();
    live.current = controller;
    const id = Date.now();
    const history = [...turns, { id, role: "user", content } satisfies Turn];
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
          ...(usage
            ? {
                tokens: { input: usage.prompt_tokens, output: usage.completion_tokens },
                cost: costOf(sure ? offer : undefined, usage.prompt_tokens, usage.completion_tokens),
              }
            : {}),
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
    } else if (controller.signal.aborted) setTurns([...history, { ...answer, stopped: true }]);
    live.current = null;
    setRunning(null);
    await client.invalidateQueries({ queryKey: ["me"] });
  }

  return (
    <Page
      title="直接和模型对话。"
      lead={isAdmin ? "你的额度不限，花费照样记账。" : "费用从你的余额扣。"}
      actions={
        <>
          <Select
            label="模型"
            className="min-h-11 w-auto max-w-72 min-w-44"
            disabled={running !== null || models.length === 0}
            placeholder="没有模型"
            value={model?.name ?? ""}
            options={models.map(({ name }) => ({ value: name, text: name }))}
            onChange={setChosen}
          />
          {choices.length > 0 ? (
            <Select
              label="分组"
              className="min-h-11 w-auto max-w-72 min-w-36"
              disabled={running !== null}
              value={asked ?? ""}
              options={[
                ...(automatic ? [{ value: "", text: "自动选分组" }] : []),
                ...choices.map(({ group: id }) => {
                  const found = groups?.find((item) => item.id === id);
                  const name = found?.name ?? "分组";
                  return {
                    value: id ?? "",
                    text: name,
                    icon: <Icon icon={found?.icon ?? ""} name={name} size="sm" />,
                  };
                }),
              ]}
              onChange={setGroup}
            />
          ) : null}
          <Button variant={guided ? "dark" : "secondary"} aria-expanded={guided} onClick={() => setGuided(!guided)}>
            系统提示词
          </Button>
          <Button variant="secondary" disabled={empty || running !== null} onClick={() => setTurns([])}>
            清空对话
          </Button>
        </>
      }
    >
      {loadError ? <LoadError error={loadError} /> : null}
      {offered && models.length === 0 ? <Notice tone="warn">还没有可以对话的模型，请联系管理员开放。</Notice> : null}
      {guided ? (
        <Textarea
          aria-label="系统提示词"
          placeholder="例如：用一句话回答，不要用术语"
          boxClassName="animate-[rise_300ms_var(--ease-out)]"
          value={system}
          onChange={(event) => setSystem(event.target.value)}
        />
      ) : null}
      <Stage
        label={empty ? `${model?.name ?? "模型"}，还没有对话` : "对话"}
        draw={draw}
        flight={{ ms: 800, spread: 300 }}
        className="h-[clamp(260px,42vh,620px)] md:h-[clamp(320px,52vh,620px)] overflow-hidden"
      >
        <div
          ref={log}
          role="log"
          aria-label="对话"
          aria-busy={running !== null}
          // The list scrolls, so it has to be reachable with the keyboard.
          tabIndex={0}
          className="absolute inset-0 z-[2] flex flex-col gap-5 overflow-y-auto rounded-[24px] p-5 md:p-7"
        >
          {turns.map((turn) => (
            <TurnView key={turn.id} turn={turn} waiting={running !== null && turn === turns.at(-1)} />
          ))}
        </div>
      </Stage>
      {problem ? <Notice tone="bad">{problem}</Notice> : null}
      <form className="flex items-end gap-2.5" onSubmit={ask}>
        <Textarea
          aria-label="消息"
          rows={1}
          placeholder="问点什么，按 Enter 发送"
          className="max-h-40"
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
          <Button variant="dark" size="lg" onClick={() => running.abort()}>
            停止
          </Button>
        ) : (
          <Button type="submit" size="lg" disabled={!text.trim() || !model}>
            发送
          </Button>
        )}
      </form>
      <p className="text-muted-foreground -mt-3 text-sm">
        {offer
          ? `输入 ${perMillion(offer.input)}，输出 ${perMillion(offer.output)}，每百万 tokens${
              offer.fee > 0 ? `，每次请求另加 ${money(offer.fee)}` : ""
            }。`
          : ""}
        {isAdmin ? "" : "每次登录最多试用 $1。"}对话只留在这个页面，刷新就会清空。
      </p>
    </Page>
  );
}

function TurnView({ turn, waiting }: { turn: Turn; waiting: boolean }) {
  const mark = useTurning(waiting, loadingMarks, 110, "loom");
  if (turn.role === "user")
    return (
      <article
        aria-label="你"
        className="bg-primary text-primary-foreground max-w-[min(70ch,85%)] shrink-0 animate-[rise_320ms_var(--ease-out)] self-end rounded-[24px] rounded-br-lg px-5 py-3 break-words whitespace-pre-wrap"
      >
        {turn.content}
      </article>
    );
  const facts = [
    turn.model,
    turn.tokens && `输入 ${count(turn.tokens.input)}，输出 ${count(turn.tokens.output)} tokens`,
    turn.cost !== undefined && `约 ${money(turn.cost)}`,
    turn.stopped && "已停止",
  ].filter(Boolean);
  return (
    <article
      aria-label={turn.model}
      className="grid max-w-[min(78ch,96%)] shrink-0 animate-[rise_320ms_var(--ease-out)] grid-cols-[30px_minmax(0,1fr)] gap-x-3"
    >
      <span data-speaking={waiting || undefined} className="text-brand pt-2.5">
        <Glyph mark={mark} size={24} />
      </span>
      <div className="bg-card min-w-0 rounded-[24px] rounded-tl-lg px-5 py-3">
        {turn.thinking ? (
          <details className="text-muted-foreground mb-2">
            <summary className="w-fit cursor-pointer">思考过程</summary>
            <p className="mt-1 break-words whitespace-pre-wrap">{turn.thinking}</p>
          </details>
        ) : null}
        {turn.content ? (
          <Suspense fallback={<p className="break-words whitespace-pre-wrap">{turn.content}</p>}>
            <Prose text={turn.content} />
          </Suspense>
        ) : (
          <p className={cn("text-muted-foreground", waiting && "animate-pulse")}>{waiting ? "正在想" : ""}</p>
        )}
        {waiting ? null : <p className="text-muted-foreground mt-1.5 text-sm">{facts.join("，")}</p>}
      </div>
    </article>
  );
}
