import { useMutation } from "@tanstack/react-query";
import { actions, type Model } from "@/lib/data";
import { Button, Notice } from "@/ui/basics";
import { Dialog } from "@/ui/dialog";
import { useToast } from "@/ui/toast";

export function TestButton({ model }: { model: Model }) {
  const toast = useToast();
  const test = useMutation({
    mutationFn: () => actions.testModel(model.id, model.target ?? model.name),
    onSuccess: () => toast(`${model.name} 连接正常`),
  });
  return (
    <>
      <Button tone="quiet" busy={test.isPending} onClick={() => test.mutate()}>
        测试
      </Button>
      {test.error ? (
        <Dialog title={`“${model.name}”连接失败`} onClose={test.reset}>
          <Notice tone="bad">
            <p className="max-h-60 overflow-y-auto break-words">{test.error.message}</p>
          </Notice>
          <div className="mt-5 flex justify-end">
            <Button onClick={test.reset}>关闭</Button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
