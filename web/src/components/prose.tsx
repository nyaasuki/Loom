import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/cn.ts";

const plugins = [remarkGfm];

/** Markdown written by people or models. HTML inside it is dropped, and so are pictures, which could track a reader. */
export default function Prose({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("prose", className)}>
      <Markdown
        skipHtml
        remarkPlugins={plugins}
        disallowedElements={["img"]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {children}
            </a>
          ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
