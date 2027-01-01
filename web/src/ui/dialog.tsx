import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { type Art, Sheet, SheetFoot, useSheet } from "@/components/ui/sheet";
import { Button as Base } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { Glyph } from "@/dots/glyph.tsx";
import { Button, Notice } from "./basics";

export function Dialog(props: {
  title: string;
  lead?: ReactNode;
  art?: Art | null;
  artHeight?: number;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return <Sheet {...props} />;
}

/** A button that closes the sheet it is in. */
export function CloseButton({
  children = "关闭",
  tone = "plain",
}: {
  children?: ReactNode;
  tone?: "plain" | "primary";
}) {
  const { close } = useSheet();
  return (
    <Button tone={tone} onClick={close}>
      {children}
    </Button>
  );
}

type FormDialogProps = {
  title: string;
  lead?: ReactNode;
  art?: Art | null;
  artHeight?: number;
  submit: string;
  done?: string;
  danger?: boolean;
  disabled?: boolean;
  wide?: boolean;
  /** Set when a result follows in the same place, such as a new key that is shown once. */
  keepOpen?: boolean;
  /** Shown under the fields and away from the save button, such as the row that deletes the thing. */
  after?: ReactNode;
  onSubmit: () => Promise<unknown>;
  onClose: () => void;
  children: ReactNode;
};

export function FormDialog({ title, lead, art, artHeight, wide, onClose, ...form }: FormDialogProps) {
  return (
    <Sheet title={title} lead={lead} art={art} artHeight={artHeight} wide={wide} onClose={onClose}>
      <SheetForm {...form} />
    </Sheet>
  );
}

/** The form of a sheet, for sheets that hold several. */
export function SheetForm(
  props: Pick<
    FormDialogProps,
    "submit" | "done" | "danger" | "disabled" | "keepOpen" | "after" | "onSubmit" | "children"
  >,
) {
  const { submit, done, danger, disabled, keepOpen, after, onSubmit, children } = props;
  const client = useQueryClient();
  const toast = useToast();
  const { close } = useSheet();
  const mutation = useMutation({
    mutationFn: onSubmit,
    onSettled: () => client.invalidateQueries(),
    onSuccess: () => {
      if (done) toast(done);
      if (!keepOpen) close();
    },
  });
  return (
    <form
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        mutation.mutate();
      }}
    >
      <div className="flex flex-1 flex-col gap-4">{children}</div>
      {after}
      <SheetFoot>
        {mutation.error ? (
          <div className="mb-3">
            <Notice tone="bad">{mutation.error.message}</Notice>
          </div>
        ) : null}
        <Base
          type="submit"
          size="lg"
          className="w-full"
          variant={danger ? "destructive" : "default"}
          busy={mutation.isPending}
          disabled={disabled}
        >
          {submit}
        </Base>
      </SheetFoot>
    </form>
  );
}

export function CopyField({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<"copied" | "failed" | null>(null);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-muted-foreground text-[15px]">{label}</span>
      <div className="bg-secondary flex items-center gap-3 rounded-[18px] py-2.5 pr-2.5 pl-[18px]">
        <code className="min-w-0 flex-1 font-sans text-[15px] font-medium break-all whitespace-pre-line select-all">
          {value}
        </code>
        <Button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setState("copied");
            } catch {
              // Browsers only allow copying on HTTPS pages.
              setState("failed");
            }
            setTimeout(() => setState(null), 1600);
          }}
        >
          <Glyph mark={state === "copied" ? "check" : "copy"} size={15} />
          {state === "copied" ? "已复制" : state === "failed" ? "请手动选择复制" : "复制"}
        </Button>
      </div>
    </div>
  );
}
