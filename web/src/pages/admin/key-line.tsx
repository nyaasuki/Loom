import { getRouteApi } from "@tanstack/react-router";
import { KeyLine } from "../line";

const route = getRouteApi("/shell/admin/keys/$token");

export function AdminKeyLine() {
  return <KeyLine token={route.useParams().token} scope="all" />;
}
