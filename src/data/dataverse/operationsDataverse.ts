/**
 * Operations from Dataverse: Daily results, Alerts (with their acknowledgement), Actions and the Activity log.
 *
 *   ilc_dailystatus  Daily result: one row per limit rule and status date. READ by the app. Written by a Power Automate
 *                    flow, or by the Admin-only "Refresh now" (refreshNow below), never as a side effect of opening a screen.
 *   ilc_alert        Alert: read; the app writes only the acknowledgement (Acknowledged by / on). Rows are created by the
 *                    flow or by "Refresh now".
 *   ilc_action       Action: read and written by the app (create, status, owner, outcome).
 *   ilc_changelog    Activity log: read, and rows are written for what people do in the app.
 *
 * Lookups are written with @odata.bind. Rows whose limit rule cannot be found in Setup (for example sample rows that
 * point to a rule that is not shown) are left out, never guessed. Patient-level and later-phase records (reschedule items,
 * next-month requests, notifications, month close) have no table and are kept for the session only.
 */
import { DIM, iso, isoToDay, shortDay } from "../../domain/calendar";
import { ALERT_LABEL } from "../../domain/constants";
import { hasLevel, levelScope } from "../../domain/engine/alerts";
import { getClient } from "@microsoft/power-apps/data";
import { dataSourcesInfo } from "../../../.power/schemas/appschemas/dataSourcesInfo";
import type { Acknowledgement, Action, ActionFigures, ActivityEntry, ActivityEvent, Alert, DailyResult, LimitRule, Notification, NextMonthRequest, Operations, RescheduleItem, Scope, MonthCloseSnapshot, RuleAlert } from "../../domain/types";
import type { Ilc_actionsBase } from "../../generated/models/Ilc_actionsModel";
import type { Ilc_alertsBase } from "../../generated/models/Ilc_alertsModel";
import type { Ilc_changelogsBase } from "../../generated/models/Ilc_changelogsModel";
import type { Ilc_dailystatusesBase } from "../../generated/models/Ilc_dailystatusesModel";
import { Ilc_actionsService } from "../../generated/services/Ilc_actionsService";
import { Ilc_alertsService } from "../../generated/services/Ilc_alertsService";
import { Ilc_scenariorulesService } from "../../generated/services/Ilc_scenariorulesService";
import { Ilc_changelogsService } from "../../generated/services/Ilc_changelogsService";
import { Ilc_dailystatusesService } from "../../generated/services/Ilc_dailystatusesService";
import { SystemusersService } from "../../generated/services/SystemusersService";
import type { OperationsRepository, RefreshAlert, RefreshOutcome } from "../repositories";
import { ACTION_DIRECTION, ACTION_STATUS, ALERT_EVENT, BUSY_DAY, STATUS_EXPECTED, STATUS_TODAY } from "./choices";
import { IdMap, asBase, bind, currentSystemUser, dateOnly, friendly, isGuid, must, num, numOrNull, readAll, stampOf, text, trunc } from "./common";
import type { DataverseSetupRepository } from "./setupDataverse";

const inMonth = (day: number) => day >= 1 && day <= DIM;
/** ilc_severity of the alerts of scenario rules. */
const ABOVE_TARGET = 100000004, BELOW_TARGET = 100000005;
/** The scenario rule of an alert row (the column is newer than the generated model). */
const scenarioRuleOf = (r: object) => (r as { _ilc_scenarioruleid_value?: string })._ilc_scenarioruleid_value || "";
/** "17 Dec 14:05": the display time of a stored time stamp, and its day of the monitored month. */
function when(stamp: unknown): { at: string; day: number; time: string } | null {
  const s = stampOf(stamp);
  if (!s) return null;
  const day = isoToDay(s.date);
  return { at: `${shortDay(Math.min(Math.max(day, 1), DIM))} ${s.time}`, day, time: s.time };
}
/** A person lookup of a row: the id, and the name Dataverse sends beside it. */
const personOf = (r: object, column: string) => {
  const row = r as Record<string, unknown>;
  return { id: text(row[column]), name: text(row[`${column}@OData.Community.Display.V1.FormattedValue`]).trim() };
};
const escapeOData = (v: string) => v.replace(/'/g, "''");

/**
 * Action Send Batch (ilc_actionsendbatch): one row per press of "Send all actions". Its actions are linked through the
 * Batch lookup on Action. The flow "ILC - Send action batch to Teams and email" starts when a batch is added.
 * No generated service yet (the table was added on 19 Dec 2026): the SDK client is used directly.
 */
const BATCH_TABLE = "ilc_actionsendbatchs";
const BATCH_ACTIONS = "ilc_actionsendbatch_ilc_action_Batch";
const batchClient = getClient(dataSourcesInfo);

export class DataverseOperationsRepository implements OperationsRepository {
  private readonly alertIds = new IdMap("ALT-");
  private readonly actionIds = new IdMap("ACT-");
  /** Later-phase records without a table: kept for the session, like the mock. */
  private session: Pick<Operations, "resched" | "nextMonthRequests" | "notes" | "monthClose"> = { resched: {}, nextMonthRequests: {}, notes: [], monthClose: null };

  constructor(private readonly setup: DataverseSetupRepository) {}

  /* ---------------- read ---------------- */

  /** The names Dataverse sent with the lookups; only a person it sent without a name is read. */
  private async userNames(people: { id: string; name: string }[]): Promise<Map<string, string>> {
    const out = new Map(people.filter((p) => isGuid(p.id) && p.name).map((p) => [p.id, p.name] as const));
    const want = [...new Set(people.map((p) => p.id).filter((id) => isGuid(id) && !out.has(id)))];
    for (let i = 0; i < want.length; i += 40) {
      const chunk = want.slice(i, i + 40);
      const rows = await readAll("Users", (o) => SystemusersService.getAll(o), { select: ["systemuserid", "fullname"], filter: chunk.map((id) => `systemuserid eq ${id}`).join(" or ") });
      rows.forEach((u) => out.set(u.systemuserid, text(u.fullname)));
    }
    return out;
  }

  async load(monthKnown?: Promise<unknown>): Promise<Operations> {
    // Read alongside the setup, not after it: the setup is only needed to put the rows together.
    const [setup, dailyRows, alertRows, actionRows, logRows, ruleRows] = await Promise.all([
      this.setup.current(),
      readAll("Daily results", (o) => Ilc_dailystatusesService.getAll(o), { select: ["ilc_dailystatusid", "_ilc_limitruleid_value", "ilc_statusdate", "ilc_lastrefresh", "ilc_patientsornights", "ilc_charge", "ilc_limitamount", "ilc_average", "ilc_headroom", "ilc_utilizationpercent", "ilc_loss", "ilc_statustodayst", "ilc_statusexpected", "ilc_expectedpatientsornightsatmonthend", "ilc_expectedcharge", "ilc_isrushday"], filter: "statecode eq 0" }),
      readAll("Alerts", (o) => Ilc_alertsService.getAll(o), { select: ["ilc_alertid", "ilc_alertname", "_ilc_dailystatusid_value", "_ilc_alertsubscriptionid_value", "_ilc_scenarioruleid_value", "ilc_alertdate", "ilc_severity", "ilc_triggertext", "_ilc_ackby_value", "ilc_ackon"], filter: "statecode eq 0" }),
      readAll("Actions", (o) => Ilc_actionsService.getAll(o), { select: ["ilc_actionid", "ilc_actionname", "_ilc_limitruleid_value", "_ilc_actiontypeid_value", "_ilc_alertid_value", "ilc_specialtyid", "ilc_doctorid", "ilc_diagnosiscode", "ilc_servicecode", "ilc_direction", "_ilc_ownerteamid_value", "ilc_ownerteam", "_ilc_assignedto_value", "ilc_duedate", "ilc_status", "ilc_outcome", "ilc_averagebefore", "createdon", "_createdby_value"], filter: "statecode eq 0" }),
      readAll("Activity log", (o) => Ilc_changelogsService.getAll(o), { select: ["ilc_changelogid", "ilc_tablename", "ilc_recordid", "ilc_fieldname", "ilc_oldvalue", "ilc_newvalue", "_ilc_changedby_value", "ilc_changedon", "ilc_eventtype", "ilc_note", "createdon"], orderBy: ["createdon desc"], top: 3000 }),
      // Alerts of scenario rules show the rule's name and suggest its action. A problem with the rules must not stop the alerts.
      readAll("Scenario rules", (o) => Ilc_scenariorulesService.getAll(o), { select: ["ilc_scenarioruleid", "ilc_name", "_ilc_actiontypeid_value", "_ilc_sendtoteamid_value"] }).catch((e) => { console.warn("Scenario rule names could not be read", e); return []; }),
      // The days below are days of the month on the screens.
      monthKnown,
    ]);
    const rules = new Map(setup.rules.map((r) => [r.id, r] as const));
    const subs = new Map(setup.subscriptions.map((s) => [s.id, s] as const));
    const ruleOf = (guid: string | undefined | null): LimitRule | undefined => (guid ? rules.get(this.setup.ruleIds.show(guid)) : undefined);
    const names = await this.userNames([
      ...alertRows.map((r) => personOf(r, "_ilc_ackby_value")), ...actionRows.flatMap((r) => [personOf(r, "_ilc_assignedto_value"), personOf(r, "_createdby_value")]),
      ...logRows.map((r) => personOf(r, "_ilc_changedby_value")),
    ]);
    const who = (guid: string | undefined | null, fallback: string) => (guid && names.get(guid)) || fallback;

    const daily: DailyResult[] = [];
    const dailyByGuid = new Map<string, { result: DailyResult; rule: LimitRule }>();
    dailyRows.forEach((r) => {
      const rule = ruleOf(r._ilc_limitruleid_value), date = dateOnly(r.ilc_statusdate);
      if (!rule || !date) return;
      const used = numOrNull(r.ilc_utilizationpercent);
      const result: DailyResult = {
        ruleId: rule.id, date, lastRefresh: text(r.ilc_lastrefresh), count: num(r.ilc_patientsornights), charge: num(r.ilc_charge), limit: num(r.ilc_limitamount) || rule.limit,
        average: numOrNull(r.ilc_average), headroom: numOrNull(r.ilc_headroom), used: used == null ? null : used / 100, loss: numOrNull(r.ilc_loss),
        statusToday: STATUS_TODAY.value(r.ilc_statustodayst) ?? "nodata", statusExpected: STATUS_EXPECTED.value(r.ilc_statusexpected) ?? "nodata",
        expectedCount: numOrNull(r.ilc_expectedpatientsornightsatmonthend), expectedCharge: numOrNull(r.ilc_expectedcharge), busyDay: BUSY_DAY.value(r.ilc_isrushday) === "yes",
      };
      daily.push(result);
      dailyByGuid.set(r.ilc_dailystatusid, { result, rule });
    });

    const alerts: Alert[] = [];
    const acks: Record<string, Acknowledgement> = {};
    // Alerts of scenario rules have no daily result.
    const ruleAlerts: RuleAlert[] = [];
    const ruleById = new Map(ruleRows.map((x) => [x.ilc_scenarioruleid, x] as const));
    alertRows.forEach((r) => {
      const scenarioRule = scenarioRuleOf(r);
      if (scenarioRule) {
        const severity = Number(r.ilc_severity), date = dateOnly(r.ilc_alertdate);
        const direction = severity === ABOVE_TARGET ? "above" : severity === BELOW_TARGET ? "below" : null;
        if (!direction || !date || !inMonth(isoToDay(date))) return;
        const id = this.alertIds.show(r.ilc_alertid, r.ilc_alertname), from = ruleById.get(scenarioRule);
        ruleAlerts.push({
          id, direction, ruleName: text(from?.ilc_name) || "Scenario rule", actionTypeId: from?._ilc_actiontypeid_value || "", sendTo: from?._ilc_sendtoteamid_value || "",
          day: isoToDay(date), trigger: text(r.ilc_triggertext),
        });
        const ack = when(r.ilc_ackon);
        if (ack) acks[id] = { by: who(r._ilc_ackby_value, "Someone"), at: ack.at, day: Math.min(Math.max(ack.day, 1), DIM) };
        return;
      }
      const link = dailyByGuid.get(r._ilc_dailystatusid_value || ""), type = ALERT_EVENT.value(r.ilc_severity), date = dateOnly(r.ilc_alertdate);
      if (!link || !type || !date) return;
      const day = isoToDay(date);
      if (!inMonth(day)) return;
      const id = this.alertIds.show(r.ilc_alertid, r.ilc_alertname), { result: d, rule } = link;
      const sub = r._ilc_alertsubscriptionid_value ? subs.get(this.setup.subscriptionIds.show(r._ilc_alertsubscriptionid_value)) : undefined;
      const projected = d.expectedCount && d.expectedCharge != null && rule.limit > 0 ? d.expectedCharge / (d.expectedCount * rule.limit) : null;
      alerts.push({
        id, type, ruleId: rule.id, accountId: rule.accountId, buId: rule.buId, group: rule.group, day, trigger: text(r.ilc_triggertext), util: d.used, projUtil: projected,
        ...(sub ? { subscriptionId: sub.id, ...(hasLevel(sub) ? { scope: levelScope(sub) } : {}) } : {}),
      });
      const ack = when(r.ilc_ackon);
      if (ack) acks[id] = { by: who(r._ilc_ackby_value, "Someone"), at: ack.at, day: Math.min(Math.max(ack.day, 1), DIM) };
    });

    // The team is the lookup; the old choice is read only for a row without one.
    const teamOf = (r: { _ilc_ownerteamid_value?: string; ilc_ownerteam?: number }) =>
      (setup.teams.find((t) => t.id === r._ilc_ownerteamid_value) ?? setup.teams.find((t) => t.legacy != null && t.legacy === numOrNull(r.ilc_ownerteam)))?.id;
    const actions: Action[] = [];
    actionRows.forEach((r) => {
      const rule = ruleOf(r._ilc_limitruleid_value), type = setup.actionTypes.find((t) => t.id === r._ilc_actiontypeid_value), status = ACTION_STATUS.value(r.ilc_status);
      if (!rule || !type || !status) return;
      const dir = ACTION_DIRECTION.value(r.ilc_direction) ?? "Either", created = when(r.createdon);
      const scope: Scope = {};
      if (text(r.ilc_specialtyid).trim()) scope.spec = text(r.ilc_specialtyid).trim();
      if (text(r.ilc_doctorid).trim()) scope.doc = text(r.ilc_doctorid).trim();
      if (text(r.ilc_diagnosiscode).trim()) scope.dx = text(r.ilc_diagnosiscode).trim();
      if (text(r.ilc_servicecode).trim()) scope.svc = text(r.ilc_servicecode).trim();
      actions.push({
        id: this.actionIds.show(r.ilc_actionid, r.ilc_actionname), ruleId: rule.id, alertId: r._ilc_alertid_value ? this.alertIds.show(r._ilc_alertid_value) : null,
        accountId: rule.accountId, buId: rule.buId, group: rule.group, type: type.name, owner: teamOf(r) ?? type.owner, scope,
        direction: dir === "Either" ? "" : dir, segment: "", assigned: who(r._ilc_assignedto_value, ""), due: dateOnly(r.ilc_duedate) || "", status, note: text(r.ilc_outcome),
        createdDay: created ? Math.min(Math.max(created.day, 1), DIM) : 1, before: numOrNull(r.ilc_averagebefore),
        history: [{ status, by: who(r._createdby_value, "—"), at: created?.at || "—" }],
      });
    });

    const activity: ActivityEntry[] = [];
    logRows.forEach((r) => {
      const t = when(r.ilc_changedon || r.createdon);
      if (!t || !inMonth(t.day)) return;
      const recordType = text(r.ilc_tablename);
      activity.push({
        at: t.at, day: t.day, time: t.time, user: who(r._ilc_changedby_value, "System"), event: text(r.ilc_eventtype) as ActivityEvent, recordType, record: text(r.ilc_recordid),
        field: text(r.ilc_fieldname), old: text(r.ilc_oldvalue), new: text(r.ilc_newvalue), note: text(r.ilc_note),
        ...(recordType === "Alert subscription" ? { subscriptionId: text(r.ilc_recordid) } : {}),
      });
    });

    return structuredClone({ acks, alerts, ruleAlerts, daily, actions, activity, ...this.session });
  }

  /* ---------------- write ---------------- */

  async acknowledge(alertId: string, _ack: Acknowledgement): Promise<void> {
    const guid = this.alertIds.guid(alertId);
    if (!guid) throw new Error("This alert is not stored in Dataverse, so it cannot be acknowledged.");
    const me = await currentSystemUser();
    must("Alert", await Ilc_alertsService.update(guid, asBase<Ilc_alertsBase>({ ilc_ackon: new Date().toISOString(), "ilc_AckBy@odata.bind": bind("systemusers", me.id) })));
  }

  /** The systemuser a name belongs to. The action form has a free-text "Assigned to", so the name must match a user exactly. */
  private async userByName(name: string): Promise<string> {
    const rows = await readAll("Users", (o) => SystemusersService.getAll(o), { select: ["systemuserid", "fullname"], filter: `fullname eq '${escapeOData(name)}' and isdisabled eq false`, top: 2 });
    if (rows.length !== 1) throw new Error(rows.length ? `More than one user is named "${name}". Leave Assigned to empty or ask an admin.` : `No user named "${name}" was found. Enter the full name exactly as it is in Dataverse, or leave it empty.`);
    return rows[0].systemuserid;
  }

  /** The Dataverse columns of an action (lookups as @odata.bind). */
  private async actionFields(a: Action): Promise<Ilc_actionsBase> {
    const setup = await this.setup.current();
    const type = setup.actionTypes.find((t) => t.name === a.type);
    const ruleGuid = this.setup.ruleIds.guid(a.ruleId);
    if (!type || !isGuid(type.id)) throw new Error(`The action type "${a.type}" is not in Dataverse.`);
    if (!ruleGuid) throw new Error("This action has no limit rule in force on its date, so it cannot be saved.");
    const team = setup.teams.find((t) => t.id === a.owner);
    if (!team) throw new Error("The owner team of this action is not in the Team table. Choose a team.");
    const alertGuid = a.alertId ? this.alertIds.guid(a.alertId) : undefined;
    const assigned = a.assigned.trim() ? await this.userByName(a.assigned.trim()) : null;
    // The action's name column is Dataverse's own autonumber (AC-001, AC-002…): the app never sends it, so it is never overwritten.
    return asBase<Ilc_actionsBase>({
      "ilc_LimitRuleID@odata.bind": bind("ilc_limitrules", ruleGuid), "ilc_ActionTypeID@odata.bind": bind("ilc_actiontypes", type.id),
      "ilc_AlertID@odata.bind": alertGuid ? bind("ilc_alerts", alertGuid) : null, "ilc_AssignedTo@odata.bind": assigned ? bind("systemusers", assigned) : null,
      ilc_specialtyid: a.scope.spec ?? null, ilc_doctorid: a.scope.doc ?? null, ilc_diagnosiscode: a.scope.dx ?? null, ilc_servicecode: a.scope.svc ?? null,
      ilc_direction: ACTION_DIRECTION.code(a.direction === "" ? "Either" : a.direction), 
      // The old choice is still written for the flows that read it; a team added later has no value there.
      "ilc_OwnerTeamId@odata.bind": bind("ilc_teams", team.id), ilc_ownerteam: team.legacy, ilc_duedate: a.due,
      ilc_status: ACTION_STATUS.code(a.status), ilc_outcome: a.note ? trunc(a.note, 4000) : null, ilc_averagebefore: a.before,
    });
  }

  async sendActionBatch(name: string, items: { action: Action; figures: ActionFigures }[]): Promise<{ count: number }> {
    if (!items.length) throw new Error("There are no actions to send.");
    const children: Record<string, unknown>[] = [];
    for (const { action, figures: f } of items) {
      const row = { ...(await this.actionFields(action)) } as Record<string, unknown>;
      // A new row: empty values are not sent (a null lookup would be refused on create).
      Object.keys(row).forEach((k) => { if (row[k] == null) delete row[k]; });
      const snap: Record<string, unknown> = {
        ilc_businessunitname: trunc(f.businessUnit || "", 100), ilc_specialtyname: trunc(f.specialty, 100), ilc_doctorname: trunc(f.doctor, 200), ilc_diagnosisname: trunc(f.diagnosis, 200),
        ilc_servicecode: trunc(f.serviceCode, 50), ilc_servicename: trunc(f.service, 200),
        ilc_patients: f.patients, ilc_charge: f.charge, ilc_overunder: f.overUnder,
      };
      Object.keys(snap).forEach((k) => { if (snap[k] == null || snap[k] === "") delete snap[k]; });
      if (f.average != null && row.ilc_averagebefore == null) row.ilc_averagebefore = f.average;
      children.push({ ...row, ...snap });
    }
    // Deep insert: the batch and its actions in one request, so the flow (started when the batch is added) always finds them.
    const made = await batchClient.createRecordAsync<Record<string, unknown>, Record<string, unknown>>(BATCH_TABLE, {
      ilc_name: trunc(name, 100), ilc_actioncount: children.length, [BATCH_ACTIONS]: children,
    });
    if (!made.success) throw new Error(friendly(made.error?.message));
    return { count: children.length };
  }

  async upsertAction(a: Action): Promise<string | void> {
    const fields = await this.actionFields(a);
    const guid = this.actionIds.guid(a.id);
    if (guid) { must("Action", await Ilc_actionsService.update(guid, fields)); return undefined; }
    // A new row: lookups that are empty are simply not sent.
    const create = { ...fields } as Record<string, unknown>;
    ["ilc_AlertID@odata.bind", "ilc_AssignedTo@odata.bind", "ilc_ownerteam", "ilc_specialtyid", "ilc_doctorid", "ilc_diagnosiscode", "ilc_servicecode", "ilc_outcome", "ilc_averagebefore"].forEach((k) => { if (create[k] == null) delete create[k]; });
    const made = must("Action", await Ilc_actionsService.create(create as unknown as Ilc_actionsBase));
    // The number is given by Dataverse when the row is created: take it from the answer, or read it back.
    let name = text(made.ilc_actionname);
    if (!name) {
      const back = await Ilc_actionsService.get(made.ilc_actionid, { select: ["ilc_actionname"] });
      if (back.success) name = text(back.data?.ilc_actionname);
    }
    return this.actionIds.show(made.ilc_actionid, name);
  }

  async appendActivity(entries: ActivityEntry[]): Promise<void> {
    if (!entries.length) return;
    const me = await currentSystemUser(), now = new Date().toISOString();
    for (const e of entries) {
      must("Activity log", await Ilc_changelogsService.create(asBase<Ilc_changelogsBase>({
        ilc_changelogname: trunc(`${e.event} · ${e.record}`, 850), ilc_tablename: trunc(e.recordType, 100), ilc_recordid: trunc(e.record, 100), ilc_fieldname: trunc(e.field, 100),
        ilc_oldvalue: trunc(e.old, 4000), ilc_newvalue: trunc(e.new, 4000), ilc_eventtype: trunc(e.event, 100), ilc_note: trunc(e.note, 4000), ilc_changedon: now,
        "ilc_ChangedBy@odata.bind": bind("systemusers", me.id),
      })));
    }
  }

  /**
   * "Refresh now" (Admin only): store the Daily results of a day and the alerts that day raised.
   * A Daily result is one row per limit rule and status date: it is updated when it exists and created otherwise (the
   * SDK has no upsert call, so the existing row is looked up first; a duplicate-key answer is retried as an update).
   * An alert is created only when no row exists with the same Daily result, event and subscription.
   */
  async refreshNow(daily: DailyResult[], alerts: RefreshAlert[]): Promise<RefreshOutcome> {
    await this.setup.current();
    const guidOfRule = (id: string) => { const g = this.setup.ruleIds.guid(id); if (!g) throw new Error(`Limit rule ${id} is not in Dataverse.`); return g; };
    const index = async () => {
      const rows = await readAll("Daily results", (o) => Ilc_dailystatusesService.getAll(o), { select: ["ilc_dailystatusid", "_ilc_limitruleid_value", "ilc_statusdate"], filter: "statecode eq 0" });
      return new Map<string, string>(rows.map((r) => [`${r._ilc_limitruleid_value}|${dateOnly(r.ilc_statusdate)}`, String(r.ilc_dailystatusid)] as [string, string]));
    };
    let dailyIndex = await index();
    const now = new Date().toISOString();
    for (const d of daily) {
      const ruleGuid = guidOfRule(d.ruleId), key = `${ruleGuid}|${d.date}`;
      const fields = asBase<Ilc_dailystatusesBase>({
        ilc_dailystatusname: trunc(`${d.ruleId} · ${d.date}`, 850), "ilc_LimitRuleID@odata.bind": bind("ilc_limitrules", ruleGuid), ilc_statusdate: d.date, ilc_lastrefresh: now,
        ilc_patientsornights: Math.round(d.count), ilc_charge: d.charge, ilc_limitamount: d.limit, ilc_average: d.average, ilc_headroom: d.headroom,
        ilc_utilizationpercent: d.used == null ? null : d.used * 100, ilc_loss: d.loss, ilc_statustodayst: STATUS_TODAY.code(d.statusToday), ilc_statusexpected: STATUS_EXPECTED.code(d.statusExpected),
        ilc_expectedpatientsornightsatmonthend: d.expectedCount == null ? null : Math.round(d.expectedCount), ilc_expectedcharge: d.expectedCharge, ilc_isrushday: BUSY_DAY.code(d.busyDay ? "yes" : "no"),
      });
      const update = async (guid: string) => { must("Daily result", await Ilc_dailystatusesService.update(guid, fields)); dailyIndex.set(key, guid); };
      const have = dailyIndex.get(key);
      if (have) { await update(have); continue; }
      const made = await Ilc_dailystatusesService.create(fields);
      if (made.success) { dailyIndex.set(key, (made.data as { ilc_dailystatusid: string }).ilc_dailystatusid); continue; }
      // Someone (the flow) wrote the same rule and date in the meantime: find that row and update it.
      if (!/duplicate|alternate key|already exists/i.test(made.error?.message || "")) throw new Error(`Daily result: ${friendly(made.error?.message)}`);
      dailyIndex = await index();
      const again = dailyIndex.get(key);
      if (!again) throw new Error(`Daily result: ${friendly(made.error?.message)}`);
      await update(again);
    }

    const existing = await readAll("Alerts", (o) => Ilc_alertsService.getAll(o), { select: ["ilc_alertid", "_ilc_dailystatusid_value", "ilc_severity", "_ilc_alertsubscriptionid_value"], filter: "statecode eq 0" });
    const seen = new Set(existing.map((r) => `${r._ilc_dailystatusid_value}|${r.ilc_severity}|${r._ilc_alertsubscriptionid_value || ""}`));
    let created = 0, already = 0;
    for (const a of alerts) {
      const dailyGuid = dailyIndex.get(`${guidOfRule(a.ruleId)}|${iso(a.day)}`);
      if (!dailyGuid) throw new Error(`No Daily result was stored for ${a.ruleId} on ${iso(a.day)}.`);
      const subGuid = a.subscriptionId ? this.setup.subscriptionIds.guid(a.subscriptionId) : undefined;
      const severity = ALERT_EVENT.code(a.type), key = `${dailyGuid}|${severity}|${subGuid || ""}`;
      if (seen.has(key)) { already++; continue; }
      const fields: Record<string, unknown> = { ilc_alertname: trunc(`${ALERT_LABEL[a.type]} · ${iso(a.day)}`, 850), "ilc_DailyStatusID@odata.bind": bind("ilc_dailystatuses", dailyGuid), ilc_alertdate: iso(a.day), ilc_severity: severity, ilc_triggertext: trunc(a.trigger, 4000) };
      if (subGuid) fields["ilc_AlertSubscriptionID@odata.bind"] = bind("ilc_alertsubscriptions", subGuid);
      must("Alert", await Ilc_alertsService.create(fields as unknown as Ilc_alertsBase));
      seen.add(key);
      created++;
    }
    return { daily: daily.length, alertsCreated: created, alertsExisting: already };
  }

  /* ---------------- records without a table (session only) ---------------- */
  async saveReschedule(item: RescheduleItem) { this.session = { ...this.session, resched: { ...this.session.resched, [item.appointmentId]: structuredClone(item) } }; }
  async saveNextMonthRequest(r: NextMonthRequest) { this.session = { ...this.session, nextMonthRequests: { ...this.session.nextMonthRequests, [r.patientId]: structuredClone(r) } }; }
  async addNotification(n: Notification) { this.session = { ...this.session, notes: [structuredClone(n)].concat(this.session.notes) }; }
  async saveMonthClose(s: MonthCloseSnapshot | null) { this.session = { ...this.session, monthClose: structuredClone(s) }; }
}
