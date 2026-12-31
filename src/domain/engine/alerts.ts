/**
 * Operational alerts (LIM-R-14). Four types, kept separate:
 *   Month to date   → Warning, Over limit
 *   Forecast        → Expected warning, Expected over limit
 * One alert is raised each time a track gets worse. Every alert is open until someone acknowledges it.
 * Delivery: Alert subscriptions (one list). A subscription's Send when is ONE alert type (a single choice in Dataverse):
 * an alert goes to the subscriptions whose Send when is exactly its type. Start-of-day and End-of-day summaries are
 * NOT alerts: see summaries.ts.
 */
import { DIM, iso, pad, shortDay } from "../calendar";
import { ALERT_LABEL, DOCTOR_LEVEL_ROLES, GROUP_LABEL, LIMIT_GROUPS, RANK, SAFETY, STATUS_LABEL } from "../constants";
import { pct } from "../format";
import type { ActivityEntry, Alert, AlertSubscription, AlertType, BusinessUnit, LimitGroup, LimitStatus, Person, RoleKey, Scope, Setup } from "../types";
import { level } from "./drill";
import { basisLabel, evaluate, ruleOn } from "./limits";
import { ruleKey, type RuleIndex } from "./readModel";

export type IndexOf = (key: string) => RuleIndex | undefined;

export function operationalAlerts(setup: Setup, bus: BusinessUnit[], indexOf: IndexOf, asof: number): Alert[] {
  const out: Alert[] = [];
  setup.accounts.forEach((a) =>
    bus.forEach((b) =>
      LIMIT_GROUPS.forEach((g) => {
        // Alerts are raised only for what has happened (Warning, Over limit). The forecast is shown in the app and in the alert text, never alerted on its own.
        let pm: LimitStatus = "nodata";
        for (let i = 1; i <= asof; i++) {
          const r = ruleOn(setup, a.id, b.id, g, iso(i));
          if (!r) { pm = "nodata"; continue; }
          const m = evaluate(indexOf(ruleKey(a.id, b.id, g)), r, i, setup.general.forecastMethod);
          const push = (type: AlertType, trigger: string) =>
            out.push({ id: `AL-${r.id.replace("LR-", "")}-${b.id === r.buId ? "" : b.id.replace("bu-", "").toUpperCase() + "-"}${type === "warning" ? "W" : type === "overLimit" ? "O" : type === "expectedWarning" ? "EW" : "EO"}-${pad(i)}`, type, ruleId: r.id, accountId: a.id, buId: b.id, group: g, day: i, trigger, util: m.util, projUtil: m.proj ? m.proj.util : null });
          if (RANK[m.status] > RANK[pm])
            push(m.status === "red" ? "overLimit" : "warning", `Month to date: ${STATUS_LABEL[pm]} → ${STATUS_LABEL[m.status]}. Used ${pct(m.util)}.` + (m.proj ? ` Forecast ${shortDay(DIM)}: ${STATUS_LABEL[m.projStatus]}, used ${pct(m.proj.util)} (${m.basis ? basisLabel(m.basis).toLowerCase() : ""}).` : ""));
          pm = m.status;
        }
      }),
    ),
  );
  return out;
}

/** Specialty, doctor or diagnosis scope set on a subscription. Empty when the subscription is for whole limits. */
export const levelScope = (s: Pick<AlertSubscription, "scope">): Scope => Object.fromEntries(Object.entries(s.scope || {}).filter(([, v]) => !!v));
export const hasLevel = (s: Pick<AlertSubscription, "scope">) => Object.keys(levelScope(s)).length > 0;
export const isDoctorLevel = (s: Pick<AlertSubscription, "scope">) => !!s.scope?.doc;
/**
 * An active subscription, other than `x` itself, that already sends exactly the alert `x` asks for: the same account,
 * business unit, limit group, specialty / doctor / diagnosis / service and Send when. Saving `x` would only send it twice.
 */
export function sameSubscription(subs: AlertSubscription[], x: Pick<AlertSubscription, "id" | "accountId" | "buId" | "group" | "scope" | "sendWhen">): AlertSubscription | undefined {
  const lv = (s: Pick<AlertSubscription, "scope">) => (["spec", "doc", "dx", "svc"] as const).map((k) => s.scope?.[k] || "").join("|");
  return subs.find((s) => s.active && s.id !== x.id && s.accountId === x.accountId && s.buId === x.buId && s.group === x.group && s.sendWhen === x.sendWhen && lv(s) === lv(x));
}
const matches = (s: AlertSubscription, accountId: string, buId: string, group: LimitGroup) =>
  (s.accountId === "All" || s.accountId === accountId) && (s.buId === "All" || s.buId === buId) && (s.group === "All" || s.group === group);

/** Alerts raised by instant subscriptions with a level scope (specialty, doctor or diagnosis). */
export function subscriptionAlerts(setup: Setup, bus: BusinessUnit[], indexOf: IndexOf, asof: number, name: (v: string) => string): Alert[] {
  const out: Alert[] = [];
  // Level alerts follow the month-to-date status of the level, so only Warning and Over limit subscriptions raise them.
  setup.subscriptions.filter((s) => s.active && s.type === "instant" && hasLevel(s) && (s.sendWhen === "warning" || s.sendWhen === "overLimit")).forEach((s) => {
    const scope = levelScope(s), want: LimitStatus = s.sendWhen === "warning" ? "amber" : "red";
    const path = (["spec", "doc", "dx", "svc"] as const).filter((k) => scope[k]).map((k) => name(scope[k]!)).join(" › ");
    setup.accounts.forEach((a) => bus.forEach((b) => LIMIT_GROUPS.forEach((g) => {
      if (!matches(s, a.id, b.id, g)) return;
      let prev: LimitStatus = "nodata";
      for (let i = Math.max(1, s.fromDay); i <= asof; i++) {
        const r = ruleOn(setup, a.id, b.id, g, iso(i));
        if (!r) { prev = "nodata"; continue; }
        const m = level(indexOf(ruleKey(a.id, b.id, g)), scope, i, r, setup.general.levelMin);
        if (RANK[m.status] > RANK[prev] && m.status === want)
          out.push({ id: `AL-${s.id}-${a.id.replace("acc-", "").toUpperCase()}-${b.id.replace("bu-", "").toUpperCase()}-${g === "OPD_ER" ? "OE" : g}-${pad(i)}`, type: m.status === "red" ? "overLimit" : "warning", ruleId: r.id, accountId: a.id, buId: b.id, group: g, day: i, trigger: `${path}: now ${STATUS_LABEL[m.status]}. Average ${m.avg == null ? "—" : m.avg.toFixed(2)} against the limit of ${r.limit}.`, util: m.util, projUtil: null, subscriptionId: s.id, scope });
        prev = m.status;
      }
    })));
  });
  return out;
}

export function sortAlerts(a: Alert[]) {
  return a.sort((p, q) => q.day - p.day || RANK[severityOf(q.type)] - RANK[severityOf(p.type)] || (p.id < q.id ? -1 : 1));
}
const severityOf = (t: AlertType) => (t === "overLimit" || t === "expectedOverLimit" ? "red" : "amber");

/**
 * The subscriptions an alert is sent to: active instant subscriptions whose scope matches and whose Send when
 * covers the alert. A level alert goes to the subscription that raised it; a limit alert to subscriptions without a level scope.
 */
export function subscriptionsFor(subs: AlertSubscription[], a: Pick<Alert, "accountId" | "buId" | "group" | "type" | "subscriptionId">): AlertSubscription[] {
  // The subscription that raised an alert stays its sender after it closes (a subscription closes once its alert is sent).
  if (a.subscriptionId) return subs.filter((s) => s.id === a.subscriptionId);
  return subs.filter((s) => s.active && s.type === "instant" && s.sendWhen === a.type && !hasLevel(s) && matches(s, a.accountId, a.buId, a.group));
}

/** People who receive an alert from a subscription. Doctor-level alerts reach only the Insurance team and OPD Coordinators. */
export function peopleFor(s: AlertSubscription, people: Person[], doctorLevel: boolean): Person[] {
  return s.people.map((id) => people.find((p) => p.id === id)).filter((p): p is Person => !!p && (!doctorLevel || DOCTOR_LEVEL_ROLES.includes(p.role)));
}

/** The app roles behind the Insurance team, which receives the alerts. */
const INSURANCE_ROLES: RoleKey[] = ["admin", "analyst"];

/** The enabled people of the Insurance team, by their app role. Instant alerts and daily summaries go to them: nobody is chosen per subscription. */
export const insurancePeople = (people: Person[]): Person[] => people.filter((p) => !p.inactive && INSURANCE_ROLES.includes(p.role));

/** "To Name, Name and the Teams channel" for a subscription. */
export function deliveryText(s: AlertSubscription, people: Person[], doctorLevel = false): string {
  const names = peopleFor(s, people, doctorLevel).map((p) => p.name);
  const parts = names.length > 3 ? names.slice(0, 3).concat([`+${names.length - 3} more`]) : names;
  return "To " + [parts.join(", "), s.teamsLink ? "the Teams chat or channel" : ""].filter(Boolean).join(" and ");
}

/** Simulated Teams messages for alerts, as Activity log rows. They never carry patient details. */
export function alertMessages(alerts: Alert[], setup: Setup, people: Person[], names: { account: (id: string) => string; bu: (id: string) => string }, pathOf: (a: Alert) => string): ActivityEntry[] {
  const out: ActivityEntry[] = [];
  alerts.forEach((a) => {
    const where = `${names.account(a.accountId)} · ${names.bu(a.buId)} · ${GROUP_LABEL[a.group as LimitGroup]}`;
    subscriptionsFor(setup.subscriptions, a).forEach((s) => {
      out.push({
        at: `${shortDay(a.day)} 23:00`, day: a.day, time: "23:00", user: "System", event: "Message sent", recordType: "Alert subscription", record: s.id,
        field: "", old: "", new: `${ALERT_LABEL[a.type]}: ${a.scope ? pathOf(a) + " · " : ""}${where}. ${a.trigger}${a.type.startsWith("expected") ? " This is a forecast, not a breach." : ""} ${SAFETY}`,
        note: deliveryText(s, people, !!a.scope?.doc), subscriptionId: s.id,
      });
    });
  });
  return out;
}

/** "Alert raised" rows for the Activity log (written by the system). */
export function alertRaisedEntries(alerts: Alert[], names: { account: (id: string) => string; bu: (id: string) => string }): ActivityEntry[] {
  return alerts.map((a) => ({
    at: `${shortDay(a.day)} 23:00`, day: a.day, time: "23:00", user: "System", event: "Alert raised" as const, recordType: "Alert", record: a.id,
    field: "Type", old: "", new: ALERT_LABEL[a.type], note: `${names.account(a.accountId)} · ${names.bu(a.buId)} · ${GROUP_LABEL[a.group]}. ${a.trigger}`,
  }));
}
