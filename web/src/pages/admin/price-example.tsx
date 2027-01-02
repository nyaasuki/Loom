/** What users pay, worked out on models that are really there. */
import { useQuery } from "@tanstack/react-query";
import { type Model, queries } from "@/lib/data";
import { perMillion } from "@/lib/format";
import { TagMark } from "../group-parts";

const MOST = 4;

/** One model of each tag first, so that a short list shows as many kinds as it can. */
function samples(models: readonly Model[]): Model[] {
  const priced = models.filter((model) => model.priced && !model.blocked && model.output !== null);
  const names = [...new Map(priced.map((model) => [model.name, model])).values()];
  const first = [...new Map(names.toReversed().map((model) => [model.tag, model])).values()].toReversed();
  return [...first, ...names.filter((model) => !first.includes(model))].slice(0, MOST);
}

export function PriceExample({ channels, ratio }: { channels: readonly string[]; ratio: number }) {
  const models = useQuery(queries.models()).data ?? [];
  const shown = samples(models.filter((model) => model.channel !== null && channels.includes(model.channel)));
  if (shown.length === 0) return null;
  return (
    <table className="w-full text-[15px]">
      <thead className="text-muted-foreground text-sm">
        <tr>
          <th className="py-1.5 text-left font-normal">每百万输出</th>
          <th className="py-1.5 text-right font-normal">官方价</th>
          <th className="py-1.5 text-right font-normal">用户付</th>
        </tr>
      </thead>
      <tbody>
        {shown.map((model) => (
          <tr key={model.id} className="border-t">
            <td className="py-2">
              <span className="flex min-w-0 items-center gap-2">
                <TagMark name={model.tag ?? model.name} />
                <span className="truncate">{model.name}</span>
              </span>
            </td>
            <td className="text-muted-foreground py-2 text-right">{perMillion(model.output)}</td>
            <td className="py-2 text-right font-semibold">
              {perMillion((model.output ?? 0) * model.markup.factor * ratio)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
