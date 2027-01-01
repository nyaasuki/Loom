/** The parts of a team's page, as they appear in its address. */
export const teamTabs = ["keys", "members", "logs", "ledger", "ranking"] as const;
export type TeamTab = (typeof teamTabs)[number];
