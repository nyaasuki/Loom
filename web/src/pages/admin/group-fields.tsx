/** The fields of a group that both the group's own sheet and a new channel's last step ask for. */
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { fieldLegend } from "@/ui/basics";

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
