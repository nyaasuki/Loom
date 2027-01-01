import { useNavigate } from "@tanstack/react-router";
import { PersonSelect } from "@/components/person-select";

/** Keeps the chosen user in the address, so that links from a user's page land here already filtered. */
export function UserFilter({ user, to }: { user: string; to: "/admin/keys" | "/admin/ledger" }) {
  const navigate = useNavigate();
  return (
    <PersonSelect
      label="用户"
      none="全部用户"
      className="min-h-11 self-start"
      value={user}
      onChange={(next) => void navigate({ to, search: next ? { user: next } : {} })}
    />
  );
}
