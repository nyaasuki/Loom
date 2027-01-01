/** What everybody reads: announcements, and the administrator's part of the access guide. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useState } from "react";
import { SaveBar } from "@/components/save-bar";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { type Art, Danger } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { patterns } from "@/dots/patterns.ts";
import { bigMark } from "@/dots/shapes.ts";
import { cn } from "@/lib/cn.ts";
import { actions, type Announcement, queries } from "@/lib/data";
import { clock, count } from "@/lib/format";
import { Badge, Field, fieldLegend, Page, TextField } from "@/ui/basics";
import { FormDialog } from "@/ui/dialog";
import { Loading, LoadError } from "@/ui/table";
import { Notification } from "@/components/notification.tsx";

const Prose = lazy(() => import("@/components/prose.tsx"));

type State = "now" | "later" | "over";
function stateOf(item: Announcement, now = Date.now()): State {
  if (Date.parse(item.starts_at) > now) return "later";
  return item.ends_at && Date.parse(item.ends_at) <= now ? "over" : "now";
}

export function Announcements() {
  const { data, error } = useQuery(queries.announcements());
  const [open, setOpen] = useState<Announcement | "new" | null>(null);
  const showing = data?.filter((item) => stateOf(item) === "now").length ?? 0;
  return (
    <Page
      title={!data ? "公告。" : showing > 0 ? `用户现在能看到 ${count(showing)} 条公告。` : "现在没有公告。"}
      lead={data ? "新发布的会出现在每个人的页面顶上，看过就收起。" : "正在读取。"}
      actions={<Button onClick={() => setOpen("new")}>发布公告</Button>}
    >
      {error ? <LoadError error={error} /> : null}
      {!data && !error ? <Loading /> : null}
      <ul>
        {data?.map((item, index) => <Row key={item.id} item={item} index={index} onEdit={() => setOpen(item)} />)}
      </ul>
      <GuideText />
      {open ? <Edit target={open === "new" ? null : open} onClose={() => setOpen(null)} /> : null}
    </Page>
  );
}

function Row({ item, index, onEdit }: { item: Announcement; index: number; onEdit: () => void }) {
  const state = stateOf(item);
  const ends = item.ends_at ? `${clock(item.ends_at)} 结束` : "一直展示";
  const time = {
    now: `${clock(item.starts_at)} 开始，${ends}`,
    later: `${clock(item.starts_at)} 开始，${ends}`,
    over: `${item.ends_at ? clock(item.ends_at) : ""} 已经结束`,
  }[state];
  return (
    <li
      style={{ "--i": Math.min(index, 12) }}
      className={cn(
        "rise grid min-h-[80px] grid-cols-[30px_minmax(0,1fr)_auto] items-center gap-x-5 border-t py-3 leading-snug",
        state === "over" && "opacity-60",
      )}
    >
      <Notification item={item} />
      <span className="min-w-0">
        <b className="block truncate text-[17px] font-semibold">{item.title}</b>
        <span className="text-muted-foreground flex flex-wrap items-center gap-x-3 text-sm">
          {time}
          {item.pinned ? <Badge>置顶</Badge> : null}
          {state === "later" ? <span className="text-brand font-medium">还没开始</span> : null}
        </span>
      </span>
      <Button size="sm" variant="secondary" aria-label={`修改${item.title}`} onClick={onEdit}>
        修改
      </Button>
    </li>
  );
}

/** What a datetime-local field holds: the reader's own time without a zone. */
function localTime(value: string | null): string {
  if (!value) return "";
  const at = new Date(value);
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
const exact = (value: string) => (value ? new Date(value).toISOString() : null);

function Edit({ target, onClose }: { target: Announcement | null; onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [title, setTitle] = useState(target?.title ?? "");
  const [body, setBody] = useState(target?.body ?? "");
  const [level, setLevel] = useState<Announcement["level"]>(target?.level ?? "info");
  const [pinned, setPinned] = useState(target?.pinned ?? false);
  const [starts, setStarts] = useState(localTime(target?.starts_at ?? null));
  const [ends, setEnds] = useState(localTime(target?.ends_at ?? null));
  const art: Art = useCallback(
    (area) =>
      bigMark(level === "warning" ? patterns.warn : patterns.bell, area, level === "warning" ? "coral" : "blue"),
    [level],
  );
  const backwards = ends !== "" && ends <= (starts || localTime(new Date().toISOString())) && ends !== starts;
  return (
    <FormDialog
      wide
      title={target ? "修改公告" : "发布公告"}
      lead={target ? "保存后，每个人会重新看到它。" : undefined}
      art={art}
      artHeight={96}
      submit={target ? "保存" : starts && exact(starts)! > new Date().toISOString() ? "到时间自动发布" : "发布"}
      done={target ? "公告已保存" : "公告已发布"}
      disabled={backwards}
      onClose={onClose}
      onSubmit={() =>
        actions.saveAnnouncement(target?.id ?? null, {
          title: title.trim(),
          body: body.trim(),
          level,
          pinned,
          starts_at: exact(starts),
          ends_at: exact(ends),
        })
      }
      after={
        target ? (
          <Danger
            text="以后用不到这条公告"
            action="删除"
            question="删除后不能恢复。"
            onConfirm={async () => {
              await actions.deleteAnnouncement(target.id);
              await client.invalidateQueries({ queryKey: ["announcements"] });
              toast("公告已删除");
            }}
          />
        ) : null
      }
    >
      <TextField
        label="标题"
        placeholder="例如：周日凌晨维护半小时"
        maxLength={200}
        required
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <MarkdownField label="正文（可选）" value={body} limit={20_000} onChange={setBody} />
      <div>
        <p className={fieldLegend}>级别</p>
        <Segmented
          label="级别"
          value={level}
          options={[
            ["info", "普通"],
            ["warning", "重要，用红色"],
          ]}
          onChange={setLevel}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="开始时间"
          hint="留空就是马上。"
          type="datetime-local"
          value={starts}
          onChange={(event) => setStarts(event.target.value)}
        />
        <TextField
          label="结束时间"
          hint="留空就是一直展示。"
          error={backwards ? "结束时间要晚于开始时间。" : null}
          type="datetime-local"
          value={ends}
          onChange={(event) => setEnds(event.target.value)}
        />
      </div>
      <label className="flex items-center justify-between gap-4">
        <span>排在最前面</span>
        <Switch aria-label="排在最前面" checked={pinned} onCheckedChange={setPinned} />
      </label>
    </FormDialog>
  );
}

function MarkdownField({
  label,
  value,
  limit,
  onChange,
}: {
  label: string;
  value: string;
  limit: number;
  onChange: (value: string) => void;
}) {
  const [view, setView] = useState<"write" | "read">("write");
  return (
    <div>
      <div className="mb-2 flex items-end justify-between gap-3">
        <span className="text-muted-foreground text-[15px]">{label}</span>
        <Segmented
          label="编辑或预览"
          tone="dark"
          value={view}
          options={[
            ["write", "编辑"],
            ["read", "预览"],
          ]}
          onChange={setView}
        />
      </div>
      {view === "write" ? (
        <Field label={<span className="sr-only">{label}</span>} hint="支持 Markdown：**加粗**、- 列表、[文字](网址)。">
          {(id) => (
            <Textarea
              id={id}
              rows={6}
              maxLength={limit}
              value={value}
              onChange={(event) => onChange(event.target.value)}
            />
          )}
        </Field>
      ) : (
        <div className="min-h-40 rounded-[26px] border px-5 py-4">
          {value.trim() ? (
            <Suspense fallback={null}>
              <Prose text={value} />
            </Suspense>
          ) : (
            <p className="text-muted-foreground">还没有写内容。</p>
          )}
        </div>
      )}
    </div>
  );
}

function GuideText() {
  const client = useQueryClient();
  const toast = useToast();
  const saved = useQuery(queries.settings()).data?.guide;
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (saved === undefined) return null;
  const save = async () => {
    setBusy(true);
    try {
      await actions.saveSettings({ guide: draft ?? "" });
      await client.invalidateQueries({ queryKey: ["settings"] });
      await client.invalidateQueries({ queryKey: ["guide"] });
      setDraft(null);
      toast("接入说明已保存");
    } catch (error) {
      toast(`没有保存：${error instanceof Error ? error.message : String(error)}`);
    }
    setBusy(false);
  };
  return (
    <section aria-label="接入说明" className="border-t pt-8">
      <h2 className="text-xl font-semibold">接入说明</h2>
      <p className="text-muted-foreground mt-1 mb-5 max-w-[70ch]">
        地址、密钥和常用工具的设置已经自动写好。这里补充你们自己的内容，例如哪些模型适合做什么、遇到问题找谁。
      </p>
      <div className="max-w-[760px]">
        <MarkdownField label="补充内容" value={draft ?? saved} limit={50_000} onChange={setDraft} />
      </div>
      {draft !== null && draft !== saved ? (
        <SaveBar text="改了接入说明" busy={busy} onSave={() => void save()} onUndo={() => setDraft(null)} />
      ) : null}
    </section>
  );
}
