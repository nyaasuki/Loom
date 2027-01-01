import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { Glyph } from "@/dots/glyph.tsx";

const ToastContext = createContext<(message: string) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<readonly { id: string; message: string }[]>([]);
  const show = useCallback((message: string) => {
    const id = crypto.randomUUID();
    setToasts((current) => [...current.slice(-2), { id, message }]);
    setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 3500);
  }, []);
  return (
    <ToastContext value={show}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-4 bottom-24 z-[70] flex flex-col items-center gap-2 md:bottom-7"
      >
        {toasts.map(({ id, message }) => (
          <Toast key={id} message={message} />
        ))}
      </div>
    </ToastContext>
  );
}

function Toast({ message }: { message: string }) {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), 160);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="bg-primary text-primary-foreground flex items-center gap-3 rounded-full py-3 pr-6 pl-5 shadow-xl animate-[rise_500ms_var(--ease-spring)]">
      <Glyph mark={settled ? "check" : "pulse"} size={17} />
      {message}
    </div>
  );
}
