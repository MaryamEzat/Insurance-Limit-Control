/**
 * The signed-in user and their Insurance Limit Control role, read from Dataverse (Power Apps host only).
 *
 *   1. getContext() gives the user's systemuser id (older hosts: only the Entra object id, then the systemuser is
 *      found by azureactivedirectoryobjectid).
 *   2. systemusers?$filter=systemuserid eq <id>
 *        &$expand=systemuserroles_association($select=name),teammembership_association($select=teamid)
 *      gives the roles assigned to the user directly and the teams the user belongs to.
 *   3. teams?$filter=teamid eq <t1> or …&$expand=teamroles_association($select=name)
 *      gives the roles the user holds through a team (for example an Entra group team).
 *   4. securityRoles.ts maps the role names to the app role: Admin > User > View Only, otherwise "none".
 *
 * Any failure gives "none" with the reason, never a default role: the user sees No access, not the app.
 * Reading this needs Read on User, Team and Security Role, which the three roles must grant (see the docs).
 */
import { getContext } from "@microsoft/power-apps/app";
import { getClient } from "@microsoft/power-apps/data";
import { retryRead } from "./common";
import { dataSourcesInfo } from "../../../.power/schemas/appschemas/dataSourcesInfo";
import { matchedIlcRoles, roleFromDataverseRoles } from "../../domain/securityRoles";
import type { CurrentUser, UserRepository } from "../repositories";

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface UserRow {
  systemuserid: string;
  fullname?: string;
  isdisabled?: boolean;
  systemuserroles_association?: { name?: string }[];
  teammembership_association?: { teamid: string }[];
}
interface TeamRow {
  teamid: string;
  teamroles_association?: { name?: string }[];
}

/**
 * Who is signed in to Power Apps: their full name (from the host) and their Job title (the Title column of their Dataverse user).
 * Only for showing on screen and in the Activity log, never for access. The title is best effort: with no permission to read it, it is empty.
 * Null when the host gives no user at all.
 */
export async function signedInProfile(): Promise<{ name: string; title: string } | null> {
  try {
    const ctx = await getContext();
    const name = (ctx.user.fullName || ctx.user.userPrincipalName || "").trim();
    if (!name) return null;
    let title = "";
    try {
      const id = (ctx.user.systemUserId || "").trim(), oid = (ctx.user.objectId || "").trim();
      const filter = GUID.test(id) ? `systemuserid eq ${id}` : GUID.test(oid) ? `azureactivedirectoryobjectid eq ${oid}` : null;
      if (filter) {
        const r = await getClient(dataSourcesInfo).retrieveMultipleRecordsAsync<{ title?: string | null }>("systemusers", { filter, select: ["title"] });
        if (r.success) title = (r.data?.[0]?.title || "").trim();
      }
    } catch { /* no title: the role is shown instead */ }
    return { name, title };
  } catch {
    return null;
  }
}

const noAccess = (name: string, id: string, reason: string): CurrentUser => ({ id, name, role: "none", testTools: false, dataverseRoles: [], roleCheck: { ok: false, reason } });

export class DataverseUserRepository implements UserRepository {
  private readonly client = getClient(dataSourcesInfo);

  async currentUser(): Promise<CurrentUser> {
    let name = "Signed-in user";
    try {
      const ctx = await getContext();
      name = ctx.user.fullName || ctx.user.userPrincipalName || name;
      const id = (ctx.user.systemUserId || "").trim(), oid = (ctx.user.objectId || "").trim();
      const filter = GUID.test(id) ? `systemuserid eq ${id}` : GUID.test(oid) ? `azureactivedirectoryobjectid eq ${oid}` : null;
      if (!filter) return noAccess(name, "", "The Power Apps host did not give the signed-in user's id.");

      const u = await retryRead(() => this.client.retrieveMultipleRecordsAsync<UserRow>("systemusers", {
        filter, select: ["systemuserid", "fullname", "isdisabled"],
        expand: ["systemuserroles_association($select=name)", "teammembership_association($select=teamid)"],
      }));
      if (!u.success) return noAccess(name, id, "Your security roles could not be read from Dataverse: " + (u.error?.message || "unknown error"));
      const me = u.data?.[0];
      if (!me) return noAccess(name, id, "Your user was not found in this Dataverse environment.");
      name = me.fullname || name;
      if (me.isdisabled) return noAccess(name, me.systemuserid, "Your Dataverse user is disabled.");

      const names = (me.systemuserroles_association || []).map((r) => r.name || "");
      const teamIds = (me.teammembership_association || []).map((t) => t.teamid).filter((t) => GUID.test(t));
      let teamNote = "";
      // Team roles are read only when the direct roles do not already give Admin (the highest role).
      if (teamIds.length && matchedIlcRoles(names)[0] !== "admin") {
        for (let i = 0; i < teamIds.length; i += 50) {
          const chunk = teamIds.slice(i, i + 50);
          const t = await retryRead(() => this.client.retrieveMultipleRecordsAsync<TeamRow>("teams", {
            filter: chunk.map((x) => `teamid eq ${x}`).join(" or "), select: ["teamid"],
            expand: ["teamroles_association($select=name)"],
          }));
          if (!t.success) { teamNote = "Roles held through teams could not be read: " + (t.error?.message || "unknown error"); break; }
          (t.data || []).forEach((row) => (row.teamroles_association || []).forEach((r) => names.push(r.name || "")));
        }
      }
      const role = roleFromDataverseRoles(names);
      const matched = matchedIlcRoles(names);
      return {
        id: me.systemuserid, name, role, testTools: false, dataverseRoles: matched,
        roleCheck: role === "none" && teamNote ? { ok: false, reason: teamNote } : { ok: true, reason: teamNote },
      };
    } catch (e) {
      return noAccess(name, "", "Your security roles could not be checked: " + (e instanceof Error ? e.message : String(e)));
    }
  }
}
