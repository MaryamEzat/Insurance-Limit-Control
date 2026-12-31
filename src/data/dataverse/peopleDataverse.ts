/**
 * People who can receive alerts: the enabled Dataverse users (read only). The picker of Alert subscriptions lists them,
 * and a subscription's recipients are rows of the Subscription recipient table that point at them (setupDataverse.ts).
 *
 *   systemusers?$filter=isdisabled eq false and accessmode ne 4
 *       &$select=systemuserid,fullname
 *       &$expand=systemuserroles_association($select=name),teammembership_association($select=teamid)
 *   teams?$select=teamid&$expand=teamroles_association($select=name)
 *
 * accessmode 4 is "non-interactive": application users and system accounts, who cannot receive a Teams message.
 * The app role of a person (Admin, User, View only, or none) is the highest of the three Insurance Limit Control roles
 * held directly or through a team (securityRoles.ts). It decides who may receive doctor-level alerts. A person with no
 * such role is still listed (role "none"): receiving alerts does not need access to the app.
 * Nothing is ever written to systemuser.
 */
import { getClient } from "@microsoft/power-apps/data";
import { dataSourcesInfo } from "../../../.power/schemas/appschemas/dataSourcesInfo";
import { SystemusersService } from "../../generated/services/SystemusersService";
import { roleFromDataverseRoles } from "../../domain/securityRoles";
import type { Person } from "../../domain/types";
import { friendly, isGuid, must, retryRead, text } from "./common";

interface UserRow { systemuserid: string; fullname?: string; systemuserroles_association?: { name?: string }[]; teammembership_association?: { teamid: string }[] }
interface TeamRow { teamid: string; teamroles_association?: { name?: string }[] }

/** Every page of a query made through the generic client (it accepts $expand, which the generated services do not). */
async function readPages<T>(what: string, table: string, options: { filter?: string; select: string[]; expand: string[]; orderBy?: string[] }, maxPages = 40): Promise<T[]> {
  const client = getClient(dataSourcesInfo), out: T[] = [];
  let skipToken: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const at = skipToken, r = await retryRead(() => client.retrieveMultipleRecordsAsync<T>(table, { ...options, maxPageSize: 5000, ...(at ? { skipToken: at } : {}) }));
    if (!r.success) throw new Error(`${what} could not be read from Dataverse: ${friendly(r.error?.message)}`);
    out.push(...(r.data || []));
    skipToken = r.skipToken;
    if (!skipToken) return out;
  }
  throw new Error(`${what}: too many pages. Narrow the query.`);
}

/** The enabled users, by name. A failed role read still lists the users (role "none") instead of an empty picker. */
export async function listEnabledUsers(): Promise<Person[]> {
  const users = await readPages<UserRow>("People", "systemusers", {
    filter: "isdisabled eq false and accessmode ne 4", select: ["systemuserid", "fullname"], orderBy: ["fullname asc"],
    expand: ["systemuserroles_association($select=name)", "teammembership_association($select=teamid)"],
  });
  let teamRoles = new Map<string, string[]>();
  try {
    const teams = await readPages<TeamRow>("Teams", "teams", { select: ["teamid"], expand: ["teamroles_association($select=name)"] });
    teamRoles = new Map(teams.map((t) => [t.teamid, (t.teamroles_association || []).map((r) => text(r.name))] as const));
  } catch { /* people are listed without the roles they hold through teams */ }
  return users.filter((u) => isGuid(u.systemuserid) && text(u.fullname).trim()).map((u) => {
    const names = (u.systemuserroles_association || []).map((r) => text(r.name));
    (u.teammembership_association || []).forEach((t) => names.push(...(teamRoles.get(t.teamid) || [])));
    return { id: u.systemuserid, name: text(u.fullname).trim(), role: roleFromDataverseRoles(names) };
  });
}

/**
 * The users a list of ids points at, enabled or not (the recipients of the subscriptions). A disabled user keeps showing
 * by name on its subscription, marked inactive, so it can be removed. A user that cannot be read is shown as unknown.
 */
export async function readUsersById(ids: string[]): Promise<Person[]> {
  const wanted = [...new Set(ids.filter(isGuid))], out = new Map<string, Person>();
  for (let i = 0; i < wanted.length; i += 50) {
    const chunk = wanted.slice(i, i + 50);
    const r = must("People", await retryRead(() => SystemusersService.getAll({ select: ["systemuserid", "fullname", "isdisabled"], filter: chunk.map((x) => `systemuserid eq ${x}`).join(" or ") })));
    (r || []).forEach((u) => out.set(u.systemuserid.toLowerCase(), { id: u.systemuserid, name: text(u.fullname).trim() || "Unknown user", role: "none", inactive: !!u.isdisabled }));
  }
  return wanted.map((id) => out.get(id.toLowerCase()) ?? { id, name: "Unknown user", role: "none", inactive: true });
}
