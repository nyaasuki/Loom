import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { Glyph } from "@/dots/glyph.tsx";

/** A small cross that asks once more in its own place before it removes something. */
export function SureButton({
  label,
  sure,
  text,
  className,
  onSure,
}: {
  label: string;
  sure: string;
  /** Shown instead of the cross where the button stands alone. */
  text?: string;
  className?: string;
  onSure: () => Promise<unknown>;
}) {
  const toast = useToast();
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await onSure();
    } catch (error) {
      toast(`操作失败：${error instanceof Error ? error.message : String(error)}`);
    }
    setBusy(false);
    setAsked(false);
  };
  return (
    <Button
      variant={asked ? "destructive" : "ghost"}
      size={asked || text ? "sm" : "icon"}
      className={className}
      busy={busy}
      aria-label={asked ? `${sure}：${label}` : label}
      onBlur={() => setAsked(false)}
      onClick={() => (asked ? void run() : setAsked(true))}
    >
      {asked ? sure : text ?? <Glyph mark="cross" size={13} />}
    </Button>
  );
}
