import { type PatternName, patterns } from "./patterns.ts";

const places = Array.from({ length: 25 }, (_, index) => index);

/** A mark of 5 by 5 dots. When the pattern changes, every dot grows or shrinks into the new one. */
export function Glyph({
  mark,
  size = 18,
  className = "",
}: {
  mark: PatternName | (string & {});
  size?: number;
  className?: string;
}) {
  const bits = mark in patterns ? patterns[mark as PatternName] : mark;
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 25 25" className={`glyph ${className}`}>
      {places.map((index) => (
        <circle
          key={index}
          cx={(index % 5) * 5 + 2.5}
          cy={Math.floor(index / 5) * 5 + 2.5}
          r="2.3"
          data-lit={bits[index] === "1"}
          style={{ transitionDelay: `${((index % 5) + Math.floor(index / 5)) * 18}ms` }}
        />
      ))}
    </svg>
  );
}
