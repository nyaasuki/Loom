import { Ranking } from "../ranking";

export const AdminRanking = () => (
  <Ranking scope="all" kinds={["user", "model", "group", "key", "team", "channel", "provider"]} />
);
