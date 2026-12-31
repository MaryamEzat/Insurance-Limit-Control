/**
 * Teams are rows of the Team table (ilc_team), edited in System settings › Teams. Nothing here lists them.
 * The few places where the app itself has to know a team (an app role, the Insurance team that gets the alerts) name it by
 * its code, which never changes; the display name can be changed at any time.
 */
import type { Team } from "./types";

export const TEAM_CODE = {
  insurance: "INSURANCE", coordinatorsOfBu: "OPD-COORD-BU", coordinators: "OPD-COORD", contactCenter: "CONTACT-CENTER", crm: "CRM-CAMPAIGN", management: "MANAGEMENT",
} as const;
/** Both coordinator teams: an OPD Coordinator belongs to either. */
export const COORDINATOR_CODES: string[] = [TEAM_CODE.coordinatorsOfBu, TEAM_CODE.coordinators];

export const teamByCode = (teams: Team[], code: string): Team | undefined => teams.find((t) => t.code === code);
/** Whether the team with this id is one of the teams named by code. */
export const isTeam = (teams: Team[], id: string, codes: string[]): boolean => { const t = teams.find((x) => x.id === id); return !!t && codes.includes(t.code); };
/** The choices of a team picker: the active teams by name, and the current one when it has been deactivated. */
export function teamOptions(teams: Team[], current = ""): [string, string][] {
  return teams.filter((t) => t.active || t.id === current).sort((a, b) => a.name.localeCompare(b.name)).map((t) => [t.id, t.active ? t.name : `${t.name} (inactive)`]);
}
