/**
 * Setup from Dataverse (Settings screens): accounts, limit rules, department groups, action types, alert subscriptions
 * and system settings. Read and written through the generated services.
 *
 *   cr301_account        The Account table (shared with other apps, about 11,900 rows). READ ONLY here. Only the accounts named in
 *                        src/config/accounts.ts are loaded (Bupa for now). Name = cr301_acccountname, code = cr301_accountcode (may be empty).
 *                        Rules, subscriptions and the snapshot rows point at it with a lookup, so they are matched by the record id.
 *   ilc_limitrule        one rule per account, business unit (lookup to the business unit table; empty = all business units)
 *                        and limit group. The old text column ilc_businessunitcode is no longer written.
 *   ilc_departmentgroup  source department code -> limit group (the primary column is the code)
 *   ilc_team             the teams (name, unique code, active, Teams chat ID). ilc_legacychoicevalue is the value of the old Owner team
 *                        choice, which is still written next to the lookup because the flows read it.
 *   ilc_teammember       one row per person per team
 *   ilc_actiontype       owner team (old choice only: the table has no team lookup yet), levels (multi-select), direction, default due days
 *   ilc_alertsubscription  Type Alert or Daily summary; Send when is ONE alert type; a Daily summary is start-of-day
 *                          when its send time is before 12:00.
 *   ilc_subscriptionrecipient  one row per person per subscription (alternate key): lookups ilc_Alertsubscription and
 *                          ilc_Recipient (a systemuser), written with @odata.bind. Saving a subscription creates the rows of
 *                          new people and deletes the rows of removed people; deleting a subscription deletes its rows first
 *                          (Restrict Delete). The many-to-many ilc_alertsubscription_systemuser is not used.
 *   ilc_generalsetting   rows of Name / Value: DrillDownMinimum, DefaultWarningFrom, DefaultOverLimitFrom,
 *                        DefaultMinimumSample, DefaultBusyDay, ChargeBasisConfirmed. Other rows are ignored.
 *
 * Not in Dataverse (kept for the session only): BU Dotcare codes, care units, the forecast method, the default view,
 * the patient reference and the planning assumptions. A row that cannot be used (for example a rule without a limit
 * group) is left out and named in Setup.notes so the screen can say so.
 */
import { LIVE_ACCOUNT_NAMES } from "../../config/accounts";
import { isoToDay } from "../../domain/calendar";
import { summaryTypeAt } from "../../domain/constants";
import { TEAM_CODE } from "../../domain/teams";
import type { Account, ActionType, AlertSubscription, DepartmentMapping, DuplicateCodeAttempt, GeneralSettings, LimitRule, Scope, ScopeField, Setup, Team, TeamMember, ThresholdDefaults } from "../../domain/types";
import { Cr301_accountsService } from "../../generated/services/Cr301_accountsService";
import type { Cr301_accounts } from "../../generated/models/Cr301_accountsModel";
import { Ilc_actiontypesService } from "../../generated/services/Ilc_actiontypesService";
import { Ilc_alertsubscriptionsService } from "../../generated/services/Ilc_alertsubscriptionsService";
import { Ilc_subscriptionrecipientsService } from "../../generated/services/Ilc_subscriptionrecipientsService";
import { Ilc_departmentgroupsService } from "../../generated/services/Ilc_departmentgroupsService";
import { Ilc_generalsettingsService } from "../../generated/services/Ilc_generalsettingsService";
import { Ilc_limitrulesService } from "../../generated/services/Ilc_limitrulesService";
import { Ilc_teamsService } from "../../generated/services/Ilc_teamsService";
import { Ilc_teammembersService } from "../../generated/services/Ilc_teammembersService";
import type { Ilc_teamsBase } from "../../generated/models/Ilc_teamsModel";
import type { Ilc_teammembersBase } from "../../generated/models/Ilc_teammembersModel";
import type { Ilc_actiontypesBase } from "../../generated/models/Ilc_actiontypesModel";
import type { Ilc_alertsubscriptionsBase } from "../../generated/models/Ilc_alertsubscriptionsModel";
import type { Ilc_subscriptionrecipientsBase } from "../../generated/models/Ilc_subscriptionrecipientsModel";
import { readUsersById } from "./peopleDataverse";
import { recipientChanges, recipientEdits } from "./recipientDiff";
import type { Ilc_departmentgroupsBase } from "../../generated/models/Ilc_departmentgroupsModel";
import type { Ilc_generalsettingsBase } from "../../generated/models/Ilc_generalsettingsModel";
import type { Ilc_limitrulesBase } from "../../generated/models/Ilc_limitrulesModel";
import type { SetupCollection, SetupRepository, SetupSingleton } from "../repositories";
import { ACCOUNT_ACTIVE, ACTION_LEVEL, ACTION_TYPE_DIRECTION, ACTION_TYPE_STATE, DEPARTMENT_GROUP, DEPARTMENT_STATE, RULE_GROUP, RULE_STATE, SEND_WHEN, SETTING_TYPE, SUBSCRIPTION_GROUP, SUBSCRIPTION_STATE, SUBSCRIPTION_TYPE, codesOf, type Direction, type SettingType } from "./choices";
import { IdMap, asBase, bind, dateOnly, friendly, isGuid, must, num, numOrNull, readAll, text, trunc, type Input } from "./common";
import { NotConnectedError } from "./notConnected";

/** The entity set of the Account table, used to write the Account lookup of a rule or a subscription. */
const ACCOUNT_ENTITY_SET = "cr301_accounts";
const ACCOUNT_SELECT = ["cr301_accountid", "cr301_acccountname", "cr301_accountcode", "statecode"];
const toAccount = (r: Pick<Cr301_accounts, "cr301_accountid" | "cr301_acccountname" | "cr301_accountcode" | "statecode">): Account => ({ id: r.cr301_accountid, name: text(r.cr301_acccountname), dotcareCode: text(r.cr301_accountcode), active: r.statecode === ACCOUNT_ACTIVE, ownerTeam: TEAM_CODE.insurance });
/** OData filter that keeps only the accounts the app loads by name (the Account table has about 11,900 rows). */
const ACCOUNT_FILTER = LIVE_ACCOUNT_NAMES.map((n) => `cr301_acccountname eq '${n.replace(/'/g, "''")}'`).join(" or ");

/** The old text code of "all business units" in ilc_businessunitcode. It is only read (such a rule counts as all business units). */
export const ALL_BUSINESS_UNITS_CODE = "ALL";
/** Old codes that mean all business units: "ALL", and "bu-source" ("All hospitals", written by earlier versions of the app). */
const ALL_CODES = [ALL_BUSINESS_UNITS_CODE, "BU-SOURCE"];

/** A new row: lookups that are empty are simply not sent (an update sends null to clear one). */
const withoutEmptyLookups = <T extends object>(fields: T): T => Object.fromEntries(Object.entries(fields).filter(([k, v]) => !(k.endsWith("@odata.bind") && v == null))) as T;

/** The names of the System settings rows the app uses (the ilc_name unique key). */
export const SETTING = {
  drillDownMinimum: "DrillDownMinimum",
  warningFrom: "DefaultWarningFrom",
  overLimitFrom: "DefaultOverLimitFrom",
  minimumSample: "DefaultMinimumSample",
  busyDay: "DefaultBusyDay",
  chargeBasisConfirmed: "ChargeBasisConfirmed",
} as const;
/** Values used while a System settings row does not exist yet. */
export const SETTING_DEFAULT = { drillDownMinimum: 10, warningFrom: 95, overLimitFrom: 100, minimumSample: 50, busyDay: 130, chargeBasisConfirmed: false } as const;

const GENERAL_DEFAULTS: GeneralSettings = {
  levelMin: SETTING_DEFAULT.drillDownMinimum, defaultGroup: "OPD_ER", chargeBasisConfirmed: SETTING_DEFAULT.chargeBasisConfirmed,
  planning: { conversionPct: 25, unitCost: 5, capacitySharePct: 35, trials: 400 }, forecastMethod: "trailing7", patientReference: 1000,
};

const SCOPE_COLUMNS: { field: ScopeField; column: "ilc_specialtyid" | "ilc_doctorid" | "ilc_diagnosiscode" | "ilc_serviceid" }[] = [
  { field: "spec", column: "ilc_specialtyid" }, { field: "doc", column: "ilc_doctorid" }, { field: "dx", column: "ilc_diagnosiscode" }, { field: "svc", column: "ilc_serviceid" },
];

export class DataverseSetupRepository implements SetupRepository {
  /** Display ids of the rows the app shows by name (limit rules and alert subscriptions are auto-numbered). */
  readonly ruleIds = new IdMap("LR-");
  readonly subscriptionIds = new IdMap("AS-");
  private cache: Promise<Setup> | null = null;
  private settingRows = new Map<string, { id: string; value: string }>();
  private held: Partial<GeneralSettings> = {};
  private duplicates: DuplicateCodeAttempt[] = [];
  private last: Setup | null = null;

  /** The Setup read most recently (reads it when nothing has been read yet). Other repositories use it to resolve rules and subscriptions. */
  current(): Promise<Setup> { return this.cache ?? this.load(); }
  load(): Promise<Setup> {
    const p = this.read();
    this.cache = p;
    p.then((s) => { this.last = s; }, () => { if (this.cache === p) this.cache = null; });
    return p;
  }
  private fresh<T>(v: T): T { this.cache = null; return v; }

  private async read(): Promise<Setup> {
    const notes: string[] = [];
    // A failed read of the teams is said in the notes and does not stop the figures; an action cannot be saved without its team.
    const orNote = <T,>(what: string, rows: Promise<T[]>) => rows.catch((e): T[] => { notes.push(`${what} could not be read: ${friendly(e instanceof Error ? e.message : String(e))}`); return []; });
    const [accountRows, ruleRows, deptRows, typeRows, settingRows, subRows, recipientRows, teamRows, memberRows] = await Promise.all([
      readAll("Accounts", (o) => Cr301_accountsService.getAll(o), { select: ACCOUNT_SELECT, filter: ACCOUNT_FILTER, orderBy: ["cr301_acccountname"] }),
      readAll("Limit rules", (o) => Ilc_limitrulesService.getAll(o), { select: ["ilc_limitruleid", "ilc_limitrulename", "_ilc_account_value", "_ilc_businessunit_value", "ilc_businessunitcode", "ilc_limitgroup", "ilc_limitamount", "ilc_amberatpercent", "ilc_redatpercent", "ilc_minimumsample", "ilc_rushdaythresholdpercent", "ilc_effectivefrom", "ilc_effectiveto", "statecode"] }),
      readAll("Department groups", (o) => Ilc_departmentgroupsService.getAll(o), { select: ["ilc_departmentgroupid", "ilc_dotcaredepartmentcode", "ilc_limitgroup", "statecode"] }),
      readAll("Action types", (o) => Ilc_actiontypesService.getAll(o), { select: ["ilc_actiontypeid", "ilc_name", "_ilc_ownerteamid_value", "ilc_ownerteam", "ilc_levels", "ilc_direction", "ilc_defaultduedays", "ilc_active", "statecode"] }),
      readAll("System settings", (o) => Ilc_generalsettingsService.getAll(o), { select: ["ilc_generalsettingid", "ilc_name", "ilc_value", "statecode"] }),
      readAll("Alert subscriptions", (o) => Ilc_alertsubscriptionsService.getAll(o), { select: ["ilc_alertsubscriptionid", "ilc_subscriptionid", "ilc_type", "_ilc_account_value", "_ilc_businessunit_value", "ilc_limitgroup", "ilc_specialtyid", "ilc_doctorid", "ilc_diagnosiscode", "ilc_serviceid", "ilc_sendwhen", "ilc_teamschatorchannellink", "ilc_sendtime", "createdon", "statecode"] }),
      // A failed read stops the load on purpose: subscriptions shown without people could be saved with nobody and delete every recipient row.
      readAll("Subscription recipients", (o) => Ilc_subscriptionrecipientsService.getAll(o), { select: ["ilc_subscriptionrecipientid", "_ilc_alertsubscription_value", "_ilc_recipient_value"] }),
      orNote("The teams", readAll("Teams", (o) => Ilc_teamsService.getAll(o), { select: ["ilc_teamid", "ilc_name", "ilc_code", "ilc_isactive", "ilc_teamschatid", "ilc_legacychoicevalue", "statecode"], orderBy: ["ilc_name"] })),
      orNote("The team members", readAll("Team members", (o) => Ilc_teammembersService.getAll(o), { select: ["ilc_teammemberid", "_ilc_teamid_value", "_ilc_userid_value", "ilc_ownerteam", "ilc_isactive"], filter: "statecode eq 0" })),
    ]);
    const recipientsOf = new Map<string, string[]>();
    recipientRows.forEach((r) => {
      if (!r._ilc_alertsubscription_value || !r._ilc_recipient_value) return;
      recipientsOf.set(r._ilc_alertsubscription_value, (recipientsOf.get(r._ilc_alertsubscription_value) || []).concat(r._ilc_recipient_value));
    });
    // Dataverse compares text without regard to letter case, so the filter above also returns "BUPA" for "bupa". Keep only the exact names.
    const named = accountRows.filter((r) => LIVE_ACCOUNT_NAMES.includes(text(r.cr301_acccountname).trim()));
    // Every other account that a rule or a subscription points at is loaded too (that is how an account chosen in Add rule joins the app).
    // The copies the filter above turned away stay out.
    const skip = new Set(accountRows.map((r) => r.cr301_accountid)), have = new Set(named.map((r) => r.cr301_accountid));
    const used = [...new Set([...ruleRows.map((r) => r._ilc_account_value), ...subRows.map((r) => r._ilc_account_value)])].filter((id): id is string => isGuid(id) && !have.has(id) && !skip.has(id));
    const chunks: string[][] = [];
    for (let i = 0; i < used.length; i += 40) chunks.push(used.slice(i, i + 40));
    const [recipientPeople, memberPeople, usedRows] = await Promise.all([
      readUsersById([...new Set(recipientRows.map((r) => r._ilc_recipient_value || ""))]),
      orNote("The names of the team members", readUsersById(memberRows.map((r) => r._ilc_userid_value || ""))),
      Promise.all(chunks.map((ids) => readAll("Accounts used by rules and subscriptions", (o) => Cr301_accountsService.getAll(o), { select: ACCOUNT_SELECT, filter: ids.map((id) => `cr301_accountid eq ${id}`).join(" or ") }))).then((x): Cr301_accounts[] => x.flat()),
    ]);
    const teams: Team[] = teamRows.map((r) => ({
      id: r.ilc_teamid, name: text(r.ilc_name), code: text(r.ilc_code), active: r.ilc_isactive !== false && r.statecode === 0, teamsChatId: text(r.ilc_teamschatid), legacy: numOrNull(r.ilc_legacychoicevalue),
    }));
    const teamOfChoice = (v: unknown) => { const n = numOrNull(v); return n == null ? "" : teams.find((t) => t.legacy === n)?.id ?? ""; };
    const teamMembers: TeamMember[] = memberRows.map((r) => ({
      id: r.ilc_teammemberid, teamId: r._ilc_teamid_value || teamOfChoice(r.ilc_ownerteam), userId: r._ilc_userid_value || "",
      userName: memberPeople.find((p) => p.id === r._ilc_userid_value)?.name || "Unknown user", active: r.ilc_isactive !== false,
    }));

    const accounts: Account[] = [...named, ...usedRows].map(toAccount).sort((a, b) => a.name.localeCompare(b.name));
    const accountIds = new Set(accounts.map((a) => a.id));

    const rules: LimitRule[] = [];
    ruleRows.forEach((r) => {
      const id = this.ruleIds.show(r.ilc_limitruleid, r.ilc_limitrulename);
      const group = RULE_GROUP.value(r.ilc_limitgroup), buId = r._ilc_businessunit_value || "All", legacyCode = text(r.ilc_businessunitcode).trim(), from = dateOnly(r.ilc_effectivefrom), accountId = r._ilc_account_value || "";
      const missing = [!group && "Limit group", !r._ilc_businessunit_value && !!legacyCode && !ALL_CODES.includes(legacyCode.toUpperCase()) && `a business unit (the old code ${legacyCode} is no longer used)`, !from && "Valid from", !(num(r.ilc_limitamount) > 0) && "Limit", !accountId && "Account", accountId && !accountIds.has(accountId) && `a loaded account (the app loads ${LIVE_ACCOUNT_NAMES.join(", ")} and any account that has a rule or a subscription)`].filter(Boolean);
      if (missing.length || !group || !from) { notes.push(`Limit rule ${id} is not shown: ${missing.join(", ")} ${missing.length > 1 ? "are" : "is"} missing.`); return; }
      rules.push({
        id, accountId, buId, group, limit: num(r.ilc_limitamount),
        amber: num(r.ilc_amberatpercent), red: num(r.ilc_redatpercent), min: num(r.ilc_minimumsample), rush: num(r.ilc_rushdaythresholdpercent),
        from, to: dateOnly(r.ilc_effectiveto) || "", status: r.statecode === RULE_STATE.active.statecode ? "Active" : "Inactive",
      });
    });

    const departmentMappings: DepartmentMapping[] = [];
    deptRows.forEach((r) => {
      const group = DEPARTMENT_GROUP.value(r.ilc_limitgroup), code = text(r.ilc_dotcaredepartmentcode);
      if (!group || !code) { notes.push(`Department group ${code || r.ilc_departmentgroupid.slice(0, 8)} is not shown: its limit group is empty.`); return; }
      departmentMappings.push({ id: r.ilc_departmentgroupid, name: code, dotcareCode: code, limitGroup: group, active: r.statecode === DEPARTMENT_STATE.active.statecode });
    });

    const actionTypes: ActionType[] = typeRows.map((r) => {
      const dir = ACTION_TYPE_DIRECTION.value(r.ilc_direction) ?? "Either";
      return {
        id: r.ilc_actiontypeid, name: text(r.ilc_name),
        // The team is the lookup; the old choice is read only for a row without one.
        owner: teams.find((t) => t.id === r._ilc_ownerteamid_value)?.id ?? teamOfChoice(r.ilc_ownerteam),
        scope: codesOf(r.ilc_levels).map((c) => ACTION_LEVEL.value(c)).filter((f): f is ScopeField => !!f),
        direction: dir === "Either" ? "Both" : dir, dueDays: num(r.ilc_defaultduedays), segment: false, active: r.ilc_active !== false && r.statecode === ACTION_TYPE_STATE.active.statecode,
      };
    });

    this.settingRows = new Map(settingRows.map((r) => [text(r.ilc_name), { id: r.ilc_generalsettingid, value: text(r.ilc_value) }] as const));
    const intOf = (name: string, d: number) => { const v = this.settingRows.get(name)?.value, n = v == null || v.trim() === "" ? NaN : Number(v); return Number.isFinite(n) ? n : d; };
    const defaults: ThresholdDefaults = { amber: intOf(SETTING.warningFrom, SETTING_DEFAULT.warningFrom), red: intOf(SETTING.overLimitFrom, SETTING_DEFAULT.overLimitFrom), min: intOf(SETTING.minimumSample, SETTING_DEFAULT.minimumSample), rush: intOf(SETTING.busyDay, SETTING_DEFAULT.busyDay) };
    const general: GeneralSettings = {
      ...GENERAL_DEFAULTS, ...this.held,
      levelMin: intOf(SETTING.drillDownMinimum, SETTING_DEFAULT.drillDownMinimum),
      chargeBasisConfirmed: /^(true|yes|1)$/i.test(this.settingRows.get(SETTING.chargeBasisConfirmed)?.value || ""),
    };

    const subscriptions: AlertSubscription[] = subRows.map((r) => {
      const alert = SUBSCRIPTION_TYPE.value(r.ilc_type) !== "summary", time = text(r.ilc_sendtime).trim();
      const scope: Scope = {};
      SCOPE_COLUMNS.forEach(({ field, column }) => { const v = text(r[column]).trim(); if (v) scope[field] = v; });
      const created = dateOnly(r.createdon);
      return {
        id: this.subscriptionIds.show(r.ilc_alertsubscriptionid, r.ilc_subscriptionid),
        type: alert ? "instant" : summaryTypeAt(time),
        accountId: r._ilc_account_value || "All", buId: r._ilc_businessunit_value || "All", group: SUBSCRIPTION_GROUP.value(r.ilc_limitgroup) ?? "All",
        scope, sendWhen: alert ? SEND_WHEN.value(r.ilc_sendwhen) ?? "" : "",
        people: recipientsOf.get(r.ilc_alertsubscriptionid) || [], teamsLink: text(r.ilc_teamschatorchannellink), time: alert ? "" : time,
        active: r.statecode === SUBSCRIPTION_STATE.active.statecode, fromDay: created ? Math.max(1, isoToDay(created)) : 1,
      };
    });

    return {
      accounts, buMappings: [], departmentMappings, careUnits: [], rules, defaults, subscriptions, actionTypes, teams, teamMembers, general,
      duplicateAttempts: this.duplicates.slice(), notes, recipientPeople,
    };
  }

  /* ---------------- writes ---------------- */

  /** The business unit lookup of a rule or subscription: a business unit record, or empty (null) for all business units. */
  private buBind(buId: string): string | null {
    if (buId === "All") return null;
    if (!isGuid(buId)) throw new Error("Choose a business unit from Dataverse, or All business units.");
    return bind("businessunits", buId);
  }

  /**
   * After a save: forget the cached setup. A rule or subscription that was just created is read back, so the number Dataverse gave it
   * (LR-02, AS-1002: the primary column is an autonumber) is the one the app shows and writes to the Activity log.
   */
  private async created(ids: IdMap, guid: string | undefined): Promise<string | void> {
    this.cache = null;
    if (!guid) return;
    await this.current();
    return ids.known(guid);
  }

  async upsert<K extends SetupCollection>(collection: K, record: Setup[K][number]): Promise<string | void> {
    switch (collection) {
      case "accounts": return this.fresh(await this.saveAccount(record as Account));
      case "rules": return this.created(this.ruleIds, await this.saveRule(record as LimitRule));
      case "departmentMappings": return this.fresh(await this.saveDepartment(record as DepartmentMapping));
      case "actionTypes": return this.fresh(await this.saveActionType(record as ActionType));
      case "teams": return this.fresh(await this.saveTeam(record as Team));
      case "teamMembers": return this.fresh(await this.saveMember(record as TeamMember));
      case "subscriptions": return this.created(this.subscriptionIds, await this.saveSubscription(record as AlertSubscription));
      default: throw new NotConnectedError(collection === "buMappings" ? "Business unit codes" : "Care units", "They have no Dataverse table yet, so they cannot be saved.");
    }
  }

  /** Part of a name, in the whole Account table: active accounts only, 25 at most, two letters at least. */
  async searchAccounts(typed: string): Promise<Account[]> {
    const t = typed.trim();
    if (t.length < 2) return [];
    const r = await Cr301_accountsService.getAll({ select: ACCOUNT_SELECT, filter: `statecode eq ${ACCOUNT_ACTIVE} and contains(cr301_acccountname,'${t.replace(/'/g, "''")}')`, orderBy: ["cr301_acccountname"], top: 25 });
    return must("Account search", r).map(toAccount);
  }

  /** The Account table belongs to other apps too: this app only reads it. */
  private async saveAccount(a: Account): Promise<void> {
    throw new Error(`Accounts are kept in the Account table in Dataverse and are not edited here. Add or change "${a.name || "the account"}" there.`);
  }

  /** Returns the id of the row when it was created (not when it was updated). */
  private async saveRule(r: LimitRule): Promise<string | undefined> {
    if (!isGuid(r.accountId)) throw new Error("Choose an account from Dataverse for this rule.");
    const fields = asBase<Ilc_limitrulesBase>({
      "ilc_Account@odata.bind": bind(ACCOUNT_ENTITY_SET, r.accountId), "ilc_BusinessUnit@odata.bind": this.buBind(r.buId),
      ilc_limitgroup: RULE_GROUP.code(r.group), ilc_limitamount: r.limit, ilc_amberatpercent: r.amber, ilc_redatpercent: r.red, ilc_minimumsample: r.min,
      ilc_rushdaythresholdpercent: r.rush, ilc_effectivefrom: r.from, ilc_effectiveto: r.to || null, ...(r.status === "Active" ? RULE_STATE.active : RULE_STATE.inactive),
    });
    const guid = this.ruleIds.guid(r.id);
    if (guid) { must("Limit rule", await Ilc_limitrulesService.update(guid, fields)); return undefined; }
    return must("Limit rule", await Ilc_limitrulesService.create(withoutEmptyLookups(fields))).ilc_limitruleid;
  }

  private async saveDepartment(m: DepartmentMapping) {
    const fields = asBase<Ilc_departmentgroupsBase>({ ilc_dotcaredepartmentcode: m.dotcareCode, ilc_limitgroup: DEPARTMENT_GROUP.code(m.limitGroup), ...(m.active ? DEPARTMENT_STATE.active : DEPARTMENT_STATE.inactive) });
    if (isGuid(m.id)) must("Department group", await Ilc_departmentgroupsService.update(m.id, fields));
    else must("Department group", await Ilc_departmentgroupsService.create(fields));
  }

  /** A new team gets no old choice value. The code of a saved team is never changed. */
  private async saveTeam(t: Team) {
    const fields: Input<Ilc_teamsBase> = { ilc_name: t.name, ilc_isactive: t.active, ilc_teamschatid: t.teamsChatId || null, ...(t.active ? { statecode: 0, statuscode: 1 } : {}) };
    if (isGuid(t.id)) must("Team", await Ilc_teamsService.update(t.id, asBase<Ilc_teamsBase>(fields)));
    else must("Team", await Ilc_teamsService.create(asBase<Ilc_teamsBase>({ ...fields, ilc_code: t.code })));
  }

  private async saveMember(m: TeamMember) {
    const team = (await this.current()).teams.find((t) => t.id === m.teamId);
    if (!team || !isGuid(m.userId)) throw new Error("Choose a team and a person from Dataverse.");
    const fields: Input<Ilc_teammembersBase> = {
      ilc_name: trunc(`${team.name} | ${m.userName}`, 100), "ilc_TeamId@odata.bind": bind("ilc_teams", team.id), "ilc_UserId@odata.bind": bind("systemusers", m.userId),
      ilc_ownerteam: team.legacy, ilc_isactive: m.active,
    };
    if (isGuid(m.id)) { must("Team member", await Ilc_teammembersService.update(m.id, asBase<Ilc_teammembersBase>(fields))); return; }
    if (team.legacy == null) delete fields.ilc_ownerteam;
    must("Team member", await Ilc_teammembersService.create(asBase<Ilc_teammembersBase>(fields)));
  }

  private async saveActionType(t: ActionType) {
    const team = (await this.current()).teams.find((x) => x.id === t.owner);
    if (!team) throw new Error("The owner team is not in the Team table. Choose a team.");
    const levels = t.scope.map((f) => ACTION_LEVEL.code(f)).filter((c): c is number => c != null);
    const fields = asBase<Ilc_actiontypesBase>({
      ilc_name: t.name, ilc_actiontypename: t.name, 
      // The old choice is still written for the flows that read it; a team added later has no value there.
      "ilc_OwnerTeamId@odata.bind": bind("ilc_teams", team.id), ilc_ownerteam: team.legacy, ilc_direction: ACTION_TYPE_DIRECTION.code((t.direction === "Both" ? "Either" : t.direction) as Direction),
      ilc_defaultduedays: t.dueDays, ilc_active: t.active,
      // A multi-select is written as comma-separated numbers; an empty list clears it.
      ilc_levels: (levels.length ? levels.join(",") : null) as never,
    });
    if (isGuid(t.id)) { must("Action type", await Ilc_actiontypesService.update(t.id, fields)); return; }
    if (team.legacy == null) delete (fields as Partial<Ilc_actiontypesBase>).ilc_ownerteam;
    must("Action type", await Ilc_actiontypesService.create(fields));
  }

  /** Returns the id of the row when it was created (not when it was updated). */
  private async saveSubscription(s: AlertSubscription): Promise<string | undefined> {
    const instant = s.type === "instant";
    if (s.accountId !== "All" && !isGuid(s.accountId)) throw new Error("Choose an account from Dataverse for this subscription.");
    const scope: Record<string, string | null> = {};
    SCOPE_COLUMNS.forEach(({ field, column }) => { scope[column] = instant ? s.scope[field]?.trim() || null : null; });
    const fields = asBase<Ilc_alertsubscriptionsBase>({
      ilc_type: SUBSCRIPTION_TYPE.code(instant ? "alert" : "summary"),
      "ilc_Account@odata.bind": s.accountId === "All" ? null : bind(ACCOUNT_ENTITY_SET, s.accountId),
      "ilc_BusinessUnit@odata.bind": this.buBind(s.buId), ilc_limitgroup: s.group === "All" ? null : SUBSCRIPTION_GROUP.code(s.group),
      ilc_sendwhen: instant && s.sendWhen ? SEND_WHEN.code(s.sendWhen) : null, ilc_teamschatorchannellink: s.teamsLink ? trunc(s.teamsLink, 500) : null,
      ilc_sendtime: instant ? null : s.time || null, ...scope, ...(s.active ? SUBSCRIPTION_STATE.active : SUBSCRIPTION_STATE.inactive),
    });
    const wanted = [...new Set(s.people)];
    if (wanted.some((id) => !isGuid(id))) throw new Error("Choose the recipients from the Dataverse user list.");
    // The people the form was opened with. A save that did not come from the form (turning a subscription on or off) has none: the recipients are left alone.
    const opened = s.peopleAtOpen ?? s.people;
    let guid = this.subscriptionIds.guid(s.id), isNew = false;
    if (guid) must("Alert subscription", await Ilc_alertsubscriptionsService.update(guid, fields));
    else { guid = must("Alert subscription", await Ilc_alertsubscriptionsService.create(withoutEmptyLookups(fields))).ilc_alertsubscriptionid; isNew = true; }
    await this.syncRecipients(guid, isNew ? [] : opened, wanted, isNew);
    return isNew ? guid : undefined;
  }

  /**
   * Saves what the admin changed in the people of one subscription, comparing three lists (src/data/dataverse/recipientDiff.ts):
   * the people the form was opened with, the people chosen now, and the rows stored right now (read again here).
   *   delete  the stored row of a person who was there at open and that the admin removed
   *   create  one row for a person the admin added who is not stored yet (lookups are written with @odata.bind)
   *   leave   everyone else alone: a row someone else added in the meantime stays, a row someone else removed is not put back
   * The alternate key (subscription + recipient) allows one row per person, so a create that loses a race counts as done.
   * If some changes fail the others are kept, and the error says the subscription itself was saved.
   */
  private async syncRecipients(subscriptionGuid: string, opened: string[], wanted: string[], isNew: boolean) {
    // Nothing added and nothing removed: no need to read anything.
    const edits = recipientEdits(opened, wanted);
    if (!edits.added.length && !edits.removed.length) return;
    let rows: { ilc_subscriptionrecipientid: string; _ilc_recipient_value?: string }[] = [];
    if (!isNew) {
      try {
        rows = await readAll("Subscription recipients", (o) => Ilc_subscriptionrecipientsService.getAll(o), { select: ["ilc_subscriptionrecipientid", "_ilc_recipient_value"], filter: `_ilc_alertsubscription_value eq ${subscriptionGuid}` });
      } catch (e) {
        throw new Error("The subscription was saved, but its recipients could not be checked, so none were changed. " + friendly(e instanceof Error ? e.message : String(e)));
      }
    }
    const { add, remove } = recipientChanges(opened, wanted, rows.map((r) => ({ id: r.ilc_subscriptionrecipientid, user: r._ilc_recipient_value || "" })));
    const failed: string[] = [];
    for (const user of add) {
      const made = await Ilc_subscriptionrecipientsService.create(asBase<Ilc_subscriptionrecipientsBase>({
        "ilc_Alertsubscription@odata.bind": bind("ilc_alertsubscriptions", subscriptionGuid), "ilc_Recipient@odata.bind": bind("systemusers", user),
      }));
      if (!made.success && !/duplicate|alternate key|already exists/i.test(made.error?.message || "")) failed.push(friendly(made.error?.message));
    }
    for (const row of remove) {
      try { await Ilc_subscriptionrecipientsService.delete(row.id); } catch (e) { failed.push(friendly(e instanceof Error ? e.message : String(e))); }
    }
    if (failed.length) throw new Error(`The subscription was saved, but ${failed.length} recipient change${failed.length > 1 ? "s" : ""} could not be saved: ${failed[0]}`);
  }

  async remove(collection: SetupCollection, id: string): Promise<void> {
    const guid = collection === "subscriptions" ? this.subscriptionIds.guid(id) : undefined;
    if (collection !== "subscriptions" || !guid) throw new NotConnectedError("Removing " + collection, "Only an alert subscription can be removed.");
    // The relationship to Alert subscription is Restrict Delete: the recipient rows go first.
    const rows = await readAll("Subscription recipients", (o) => Ilc_subscriptionrecipientsService.getAll(o), { select: ["ilc_subscriptionrecipientid"], filter: `_ilc_alertsubscription_value eq ${guid}` });
    try {
      for (const row of rows) await Ilc_subscriptionrecipientsService.delete(row.ilc_subscriptionrecipientid);
    } catch (e) {
      this.cache = null;
      throw new Error("The subscription was not removed: its recipients could not all be deleted first. " + friendly(e instanceof Error ? e.message : String(e)));
    }
    await Ilc_alertsubscriptionsService.delete(guid);
    this.cache = null;
  }

  async saveSingleton<K extends SetupSingleton>(name: K, value: Setup[K]): Promise<void> {
    if (name === "defaults") {
      const d = value as ThresholdDefaults;
      await this.writeSetting(SETTING.warningFrom, String(d.amber), "percent");
      await this.writeSetting(SETTING.overLimitFrom, String(d.red), "percent");
      await this.writeSetting(SETTING.minimumSample, String(d.min), "number");
      await this.writeSetting(SETTING.busyDay, String(d.rush), "percent");
    } else {
      const g = value as GeneralSettings;
      await this.writeSetting(SETTING.drillDownMinimum, String(g.levelMin), "number");
      await this.writeSetting(SETTING.chargeBasisConfirmed, g.chargeBasisConfirmed ? "true" : "false", "text");
      // Held for the session only: no row for them (forecast method is on hold until the forecast is defined).
      this.held = { defaultGroup: g.defaultGroup, forecastMethod: g.forecastMethod, patientReference: g.patientReference, planning: g.planning };
    }
    this.cache = null;
  }

  /** Create the row of a setting, or update it when it exists (ilc_name is the unique key). */
  private async writeSetting(name: string, value: string, type: SettingType) {
    const have = this.settingRows.get(name);
    if (have) {
      if (have.value === value) return;
      must("System settings", await Ilc_generalsettingsService.update(have.id, asBase<Ilc_generalsettingsBase>({ ilc_value: value })));
      this.settingRows.set(name, { ...have, value });
      return;
    }
    const made = must("System settings", await Ilc_generalsettingsService.create(asBase<Ilc_generalsettingsBase>({ ilc_name: name, ilc_generalsettingname: name, ilc_value: value, ilc_valuetype: SETTING_TYPE.code(type) })));
    this.settingRows.set(name, { id: made.ilc_generalsettingid, value });
  }

  async appendDuplicateAttempt(entry: DuplicateCodeAttempt): Promise<void> {
    this.duplicates = [entry].concat(this.duplicates);
    if (this.last) this.last = { ...this.last, duplicateAttempts: this.duplicates.slice() };
    this.cache = null;
  }
}
