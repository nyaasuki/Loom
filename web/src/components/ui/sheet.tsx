import { Dialog as Root } from "radix-ui";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { field } from "@/dots/field.ts";
import { Glyph } from "@/dots/glyph.tsx";
import type { Dot } from "@/dots/pool.ts";
import type { Box } from "@/dots/shapes.ts";
import { cn } from "@/lib/cn.ts";
import { Button } from "./button";

/** Draws the picture at the top of a sheet. Wrap it in useCallback: a new function means a new picture. */
export type Art = (area: Box) => readonly Dot[];

const SheetContext = createContext<{ close: () => void; alarm: boolean; setAlarm: (on: boolean) => void }>({
  close: () => {},
  alarm: false,
  setAlarm: () => {},
});
/** alarm turns the picture red while a deletion waits for its second click. */
export const useSheet = () => useContext(SheetContext);

/** Mounted only while open, so its state starts fresh every time. onClose runs after it has slid away. */
export function Sheet({
  title,
  lead,
  art,
  artHeight = 118,
  wide = false,
  onClose,
  children,
}: {
  title: string;
  lead?: ReactNode;
  art?: Art | null;
  artHeight?: number;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const [alarm, setAlarm] = useState(false);
  const closing = useRef(false);
  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    setOpen(false);
    field.setAir([], { ms: 260, spread: 0 });
    setTimeout(onClose, field.calm ? 0 : 300);
  }, [onClose]);
  return (
    <Root.Root open onOpenChange={(next) => next || close()}>
      <Root.Portal>
        <Root.Overlay
          className={cn(
            "fixed inset-0 z-40 bg-[rgb(14_16_20/0.28)]",
            open ? "animate-[fade-in_300ms]" : "animate-[fade-out_300ms_forwards]",
          )}
        />
        <Root.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            // The first field would open the keyboard on phones and hide the sheet.
            event.preventDefault();
            (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
          }}
          className={cn(
            "bg-popover text-popover-foreground fixed inset-y-3.5 right-3.5 z-50 flex flex-col overflow-hidden rounded-[30px] px-[26px] pt-5 shadow-[0_30px_90px_rgb(14_16_20/0.24)] outline-none",
            wide ? "w-[min(680px,calc(100vw-28px))]" : "w-[min(470px,calc(100vw-28px))]",
            open
              ? "animate-[sheet-in_620ms_var(--ease-out)]"
              : "animate-[sheet-out_300ms_cubic-bezier(0.5,0,0.9,0.4)_forwards]",
          )}
        >
          <div className="flex items-center justify-between gap-4">
            <Root.Title className="text-[22px] leading-tight font-semibold">{title}</Root.Title>
            <Button variant="secondary" size="icon" className="bg-secondary -mr-1" aria-label="关闭" onClick={close}>
              <Glyph mark="cross" size={15} />
            </Button>
          </div>
          {lead ? <p className="text-muted-foreground">{lead}</p> : null}
          <SheetContext value={{ close, alarm, setAlarm }}>
            {art ? <Picture art={art} height={artHeight} alarm={alarm} /> : null}
            <div className="-mx-[26px] min-h-0 flex-1 overflow-y-auto px-[26px] pt-2 [scroll-padding-bottom:100px]">
              {children}
            </div>
          </SheetContext>
        </Root.Content>
      </Root.Portal>
    </Root.Root>
  );
}

function Picture({ art, height, alarm }: { art: Art; height: number; alarm: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const settled = useRef(false);
  useLayoutEffect(() => {
    const paint = (first: boolean) => {
      const bounds = ref.current?.getBoundingClientRect();
      if (!bounds) return;
      settled.current = true;
      const dots = art({ x: bounds.left, y: bounds.top, w: bounds.width, h: bounds.height });
      const jitter = () => (field.calm ? 0 : (Math.random() - 0.5) * 9);
      field.setAir(
        alarm ? dots.map((dot) => ({ ...dot, c: "coral", x: dot.x + jitter(), y: dot.y + jitter() })) : dots,
        first ? { ms: 700, spread: 260 } : { ms: 380, spread: 90 },
      );
    };
    const again = () => paint(false);
    window.addEventListener("resize", again);
    if (settled.current || field.calm) {
      again();
      return () => window.removeEventListener("resize", again);
    }
    // The dots arrive once the sheet has come to rest. Before that there is no telling where they belong.
    let gone = false;
    const sheet = ref.current?.closest("[role=dialog]");
    void Promise.allSettled(sheet?.getAnimations().map((animation) => animation.finished) ?? []).then(
      () => gone || paint(true),
    );
    return () => {
      gone = true;
      window.removeEventListener("resize", again);
    };
  }, [art, alarm]);
  useEffect(() => () => field.setAir([], { ms: 200, spread: 0 }), []);
  return <div ref={ref} aria-hidden="true" className="my-1.5 shrink-0" style={{ height }} />;
}

/** The row at the foot of a sheet that stays in view while the form scrolls. */
export function SheetFoot({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-[5] -mx-[26px] mt-4 bg-linear-to-t from-popover from-80% to-transparent px-[26px] pt-6 pb-6">
      {children}
    </div>
  );
}

/** Deleting has its own row, far from the save button, and asks once more while the picture above turns red. */
export function Danger({
  text,
  action,
  question,
  confirm = "删除",
  stay = false,
  onConfirm,
}: {
  text: ReactNode;
  action: string;
  question: string;
  confirm?: string;
  /** Keeps the sheet open afterwards, when it shows a result. */
  stay?: boolean;
  onConfirm: () => Promise<unknown>;
}) {
  const { setAlarm, close } = useSheet();
  const [alarm, setAsking] = useState(false);
  const ask = (on: boolean) => {
    setAsking(on);
    setAlarm(on);
  };
  // Switching to another part of the sheet takes the question back.
  useEffect(() => () => setAlarm(false), [setAlarm]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    try {
      await onConfirm();
      if (!stay) close();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  };
  return (
    <div
      className={cn(
        "mt-8 rounded-[26px] last-of-type:mb-4 [&+&]:mt-3 py-2.5 pr-3 pl-5 text-[15px] leading-normal ring-[1.5px] transition-colors ring-inset",
        alarm ? "bg-destructive-soft ring-destructive/25" : "ring-accent text-muted-foreground",
      )}
    >
      <div className="flex min-h-11 items-center justify-between gap-3.5">
        {alarm ? <b className="font-semibold">{question}</b> : <span>{text}</span>}
        {alarm ? (
          <span className="flex shrink-0 gap-2">
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => ask(false)}>
              取消
            </Button>
            <Button variant="destructive" size="sm" busy={busy} onClick={run}>
              {confirm}
            </Button>
          </span>
        ) : (
          <Button variant="secondary" size="sm" onClick={() => ask(true)}>
            {action}
          </Button>
        )}
      </div>
      {problem ? (
        <p role="alert" className="text-destructive pb-1">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
