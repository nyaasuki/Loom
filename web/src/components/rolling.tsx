import { cn } from "@/lib/cn.ts";

const digits = "0123456789";

/** A number whose digits roll to their new values. */
export function Rolling({ children: text, className }: { children: string; className?: string }) {
  const places = [...text];
  return (
    <span className={cn("inline-flex", className)}>
      <span className="sr-only">{text}</span>
      {places.map((char, index) =>
        digits.includes(char) ? (
          // Counting from the end keeps each place on its own wheel when the number grows longer.
          <span key={places.length - index} aria-hidden="true" className="inline-block h-[1lh] overflow-hidden">
            <span
              className="flex flex-col transition-transform duration-700 ease-out"
              style={{ transform: `translateY(-${Number(char) * 10}%)` }}
            >
              {[...digits].map((digit) => (
                <span key={digit}>{digit}</span>
              ))}
            </span>
          </span>
        ) : (
          <span key={places.length - index} aria-hidden="true" className="whitespace-pre">
            {char}
          </span>
        ),
      )}
    </span>
  );
}
