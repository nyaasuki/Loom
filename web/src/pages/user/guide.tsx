/** How to connect: the address, ready-made settings for common tools, and what the administrator adds. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { lazy, Suspense, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Glyph } from "@/dots/glyph.tsx";
import { cellSize } from "@/dots/field.ts";
import { type Draw, Stage } from "@/dots/stage.tsx";
import { queries } from "@/lib/data";
import { type Snippet, tools } from "@/lib/tools.ts";
import { figure } from "@/pictures/figure.ts";
import { Page, Panel } from "@/ui/basics";
import { CopyField } from "@/ui/dialog";
import { Loading, LoadError } from "@/ui/table";

const Prose = lazy(() => import("@/components/prose.tsx"));

/** An address is long, so its dots are as fine as its letters need. */
const address =
  (text: string): Draw =>
  (size, focus) =>
    figure(text, "ink", Math.min(cellSize(), (size.w - 36) / text.length / 4.6))(size, focus);

const options = tools.map(({ id, name }) => [id, name] as const);

export function Guide() {
  const { data, error } = useQuery(queries.guide());
  const offered = useQuery(queries.offeredModels()).data;
  const [tool, setTool] = useState(tools[0]!.id);
  const [chosen, setChosen] = useState("");
  const root = data?.base_url?.replace(/\/$/, "") || window.location.origin;
  const { note, snippets, decides = false } = tools.find(({ id }) => id === tool) ?? tools[0]!;
  const models = offered?.filter(({ mode }) => (mode === "decisions") === decides);
  const model = models?.find(({ name }) => name === chosen)?.name ?? models?.[0]?.name ?? "模型名称";
  const host = root.replace(/^https?:\/\//, "");
  const draw = useMemo(() => (data ? address(host) : null), [data, host]);
  return (
    <Page
      title="换个地址，就能接进来。"
      lead="支持 OpenAI、Anthropic 和 Google 接口的工具都能用，也能调用决策模型。"
      actions={
        <Button variant="secondary" asChild>
          <Link to="/keys">去拿密钥</Link>
        </Button>
      }
    >
      {error ? <LoadError error={error} /> : null}
      <Stage label={host} draw={draw} className="h-[clamp(130px,22vh,210px)]" />
      <div className="grid gap-5 lg:grid-cols-2">
        <CopyField label="OpenAI 接口的地址" value={`${root}/v1`} />
        <CopyField label="Anthropic 接口的地址" value={root} />
        <CopyField label="Google 接口的地址" value={root} />
        <CopyField label="决策模型的请求地址" value={`${root}/v1/systemone`} />
      </div>
      <section aria-label="常用工具的设置" className="flex flex-col gap-4 pt-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <Segmented label="工具" value={tool} options={options} onChange={setTool} />
          {models && models.length > 1 ? (
            <Select
              label="示例用的模型"
              className="min-h-11 md:ml-auto"
              value={model}
              options={models.map(({ name }) => ({ value: name, text: name }))}
              onChange={setChosen}
            />
          ) : null}
        </div>
        <p className="text-muted-foreground">{note}</p>
        <div key={tool} className="grid animate-[rise_420ms_var(--ease-out)] gap-4">
          {snippets({ root, model }).map((snippet) => (
            <Code key={snippet.file} snippet={snippet} />
          ))}
        </div>
      </section>
      {data?.text ? (
        <Panel title="管理员的补充说明">
          <Suspense fallback={<Loading />}>
            <Prose text={data.text} className="max-w-[80ch] border-t pt-4 pb-3" />
          </Suspense>
        </Panel>
      ) : null}
    </Page>
  );
}

function Code({ snippet: { file, text } }: { snippet: Snippet }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <figure className="bg-secondary min-w-0 rounded-[22px]">
      <figcaption className="text-muted-foreground flex min-h-14 items-center justify-between gap-3 pr-2.5 pl-[22px] text-[15px]">
        {file}
        <Button
          size="sm"
          variant="secondary"
          className="bg-card"
          onClick={async () => {
            setCopied(
              await navigator.clipboard.writeText(text).then(
                () => true,
                () => false,
              ),
            );
            setTimeout(() => setCopied(null), 1600);
          }}
        >
          <Glyph mark={copied ? "check" : "copy"} size={15} />
          {copied ? "已复制" : copied === false ? "请手动选择复制" : "复制"}
        </Button>
      </figcaption>
      {/* Long lines scroll, so the block has to be reachable with the keyboard. */}
      <pre tabIndex={0} className="overflow-x-auto rounded-[22px] px-[22px] pb-5 text-[15px] leading-relaxed">
        <code>{text}</code>
      </pre>
    </figure>
  );
}
