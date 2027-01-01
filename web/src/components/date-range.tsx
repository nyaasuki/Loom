import { Input } from "@/components/ui/input";

/** Two days, either of which may be left open. */
export function DateRange({
  since,
  until,
  onSince,
  onUntil,
}: {
  since: string;
  until: string;
  onSince: (day: string) => void;
  onUntil: (day: string) => void;
}) {
  const box = { boxClassName: "min-h-11 w-42 max-md:w-auto max-md:min-w-0 max-md:flex-1", className: "min-h-9" };
  return (
    <span className="text-muted-foreground flex items-center gap-2 max-md:w-full">
      <Input
        type="date"
        aria-label="开始日期"
        {...box}
        max={until || undefined}
        value={since}
        onChange={(event) => onSince(event.target.value)}
      />
      至
      <Input
        type="date"
        aria-label="结束日期"
        {...box}
        min={since || undefined}
        value={until}
        onChange={(event) => onUntil(event.target.value)}
      />
    </span>
  );
}
