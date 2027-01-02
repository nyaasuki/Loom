/** The fields of a group that both the group's own sheet and a new channel's last step ask for. */
import { useSortable } from "@/components/sortable.ts";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/checks";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Glyph } from "@/dots/glyph.tsx";
import type { Channel } from "@/lib/data";
import { fieldLegend } from "@/ui/basics";
import { Icon } from "@/ui/icon";

/** Which of a group's channels goes first, and which ones take turns. */
export function ChannelOrder({
  ids,
  together,
  channels,
  onOrder,
  onTogether,
}: {
  ids: readonly string[];
  together: readonly string[];
  channels: readonly Channel[];
  onOrder: (ids: readonly string[]) => void;
  onTogether: (ids: readonly string[]) => void;
}) {
  const { list, order, handle } = useSortable(ids, async (next) => onOrder(next));
  return (
    <fieldset>
      <legend className={fieldLegend}>渠道顺序</legend>
      <ul ref={list}>
        {order.map((id, index) => {
          const channel = channels.find((other) => other.id === id);
          const name = channel?.name ?? "未知渠道";
          const shared = index > 0 && together.includes(id);
          return (
            <li
              key={id}
              data-id={id}
              aria-label={name}
              className="data-held:bg-card flex min-h-14 items-center gap-3 border-t data-held:relative data-held:z-10 data-held:rounded-[18px] data-held:border-transparent"
            >
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-10 cursor-grab touch-none active:cursor-grabbing"
                aria-label={`${name}，第 ${index + 1} 个，拖动或按上下方向键换顺序`}
                title="拖动换顺序"
                {...handle(id)}
              >
                <Glyph mark="grip" size={17} />
              </Button>
              <Icon icon={channel?.icon ?? ""} name={name} size="sm" />
              <b className="min-w-0 flex-1 truncate font-semibold">{name}</b>
              {index === 0 ? (
                <span className="text-muted-foreground text-sm">优先</span>
              ) : (
                <Chip
                  pressed={shared}
                  className="min-h-10 px-4 text-[15px]"
                  onPress={(on) => onTogether(on ? [...together, id] : together.filter((other) => other !== id))}
                >
                  与上一个分摊
                </Chip>
              )}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

export function RatioField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <fieldset>
      <legend className={fieldLegend}>价格倍率</legend>
      <div className="flex items-center gap-4">
        <Slider
          label="价格倍率"
          value={Number(value) || 0}
          min={0}
          max={3}
          step={0.05}
          onChange={(next) => onChange(String(next))}
        />
        <Input
          aria-label="价格倍率，数字"
          boxClassName="w-32"
          type="number"
          min="0"
          max="1000"
          step="any"
          required
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    </fieldset>
  );
}
