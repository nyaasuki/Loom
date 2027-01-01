import { getRouteApi } from "@tanstack/react-router";
import { Logs } from "../logs";

const route = getRouteApi("/shell/admin/logs");

export function AdminLogs() {
  const { user } = route.useSearch();
  const navigate = route.useNavigate();
  return <Logs scope="all" userId={user} onUser={(next) => void navigate({ search: next ? { user: next } : {} })} />;
}
