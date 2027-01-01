import { Button } from "@/components/ui/button";

/** Rises from the bottom of a page once something on it has been changed and not saved yet. */
export function SaveBar({
  text,
  busy,
  disabled = false,
  onSave,
  onUndo,
}: {
  text: string;
  busy: boolean;
  disabled?: boolean;
  onSave: () => void;
  onUndo: () => void;
}) {
  return (
    <div
      role="region"
      aria-label="还没保存的改动"
      className="bg-popover text-popover-foreground sticky bottom-5 z-20 mx-auto flex w-fit max-w-full animate-[rise_420ms_var(--ease-out)] items-center gap-3 rounded-full py-2 pr-2 pl-6 shadow-[0_14px_44px_rgb(14_16_20/0.18)] max-md:bottom-24"
    >
      <span className="min-w-0 truncate">{text}</span>
      <Button variant="ghost" size="sm" disabled={busy} onClick={onUndo}>
        撤销
      </Button>
      <Button busy={busy} disabled={disabled} onClick={onSave}>
        保存
      </Button>
    </div>
  );
}
