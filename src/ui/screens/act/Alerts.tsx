import { useState } from "react";
import { fmtDay, fmtISO, iso, shortDay } from "../../../domain/calendar";
import { ALERT_EXPLAIN, ALERT_LABEL, FIELD, GROUP_LABEL, GROUP_UNIT, isExpected, SUBSCRIPTION_TYPE_LABEL, valName } from "../../../domain/constants";
import { pathText } from "../../../domain/engine/drill";
import { subscriptionsFor } from "../../../domain/engine/alerts";
import { avg, int, pct } from "../../../domain/format";
import type { AlertTab } from "../../../domain/permissions";
import { SHOW_SUBSCRIPTIONS } from "../../../domain/permissions";
import type { Action, Alert, AlertType, RuleAlert } from "../../../domain/types";
import { isTeam, TEAM_CODE } from "../../../domain/teams";
import { useData, useViewState } from "../../../state/AppStore";
import { Icon } from "../../icons";
import { AlertTypeChip, Button, Card, Chip, Empty, HintIcon, Tip, PageHead, QuickChips, SearchBox, Select } from "../../components/primitives";
import { Pagination, usePagination } from "../../components/Pagination";
import { Subscriptions } from "../manage/Subscriptions";
import { ScenarioRules } from "../manage/ScenarioRules";
import { ActionUpdate } from "./ActionForms";
import { RescheduleList } from "./Reschedule";

/** Tabs of the Alerts screen. Subscriptions is a screen of its own (#/subscriptions) shown as a tab here; Actions has its own screen. */
const TAB_NAME: Record<AlertTab, string> = { alerts: "Alerts", actions: "Actions", resched: "Reschedule list (Phase 3)", tasks: "Contact Center tasks (Phase 3)", rules: "Scenario rules" };


/** "This selection" or "All rules": shared by the Alerts and Actions screens. */
const RULE_LABEL: Record<RuleAlert["direction"], string> = { above: "Above target", below: "Below target" };
type Chosen = AlertType | RuleAlert["direction"] | "all" | "open";

/** The filter chips read from the whole to the part: All, Open, then the alert types, the most serious first. */
const CHIP_ORDER: AlertType[] = ["overLimit", "warning", "expectedOverLimit", "expectedWarning"];

/**
 * A new action on the alert of a scenario rule (OPD & ER of the selected account and unit). A rule with an action type
 * suggests it, with the team the rule sends to (else the type's own team); the due date follows from the type.
 */
function actOnRuleAlert(c: ReturnType<typeof useData>, a: RuleAlert) {
  const { accountId, buId } = c.sel;
  c.select(accountId, buId, "OPD_ER");
  c.setActionDraft({ alertId: a.id, accountId, buId, group: "OPD_ER", scope: {}, direction: a.direction === "above" ? "Decrease" : "Increase", ...(a.actionTypeId ? { typeId: a.actionTypeId, owner: a.sendTo } : {}) });
}

function useScopeToggle(key: string) {
  const c = useData();
  const [all, setAll] = useViewState(key, true);
  const mine = (o: { accountId: string; buId: string; group: string }) => o.accountId === c.sel.accountId && (o.buId === c.sel.buId || o.buId === "All") && o.group === c.sel.group;
  const toggle = (
    <div className="seg" role="group" aria-label="Scope">
      <button type="button" aria-pressed={!all} onClick={() => setAll(false)}>This selection</button>
      <button type="button" aria-pressed={all} onClick={() => setAll(true)}>All rules</button>
    </div>
  );
  return { all, mine, toggle };
}

/**
 * Monitor › Alerts: the alerts raised, and (Admin) the subscriptions that raise them, as two tabs of one screen.
 * #/subscriptions opens the same screen on the Subscriptions tab.
 */
export function Alerts() {
  const c = useData();
  const subsTab = c.screen === "subscriptions";
  // Scenario rules live in Dataverse only, and are seen by everyone who sees the alerts.
  const hasRules = c.live && c.perms.tabs.includes("alerts");
  const tab: AlertTab = c.perms.tabs.includes(c.alertTab) || (c.alertTab === "rules" && hasRules) ? c.alertTab : c.perms.tabs[0];
  const { all, mine, toggle } = useScopeToggle("all1");
  const [alertId] = useViewState<string | null>("alertId", null);
  const detail = !subsTab && alertId ? c.alerts.find((a) => a.id === alertId) : undefined;
  if (detail) return <AlertDetail a={detail} />;
  const ruleDetail = !subsTab && alertId ? (c.data.ops.ruleAlerts || []).find((a) => a.id === alertId) : undefined;
  if (ruleDetail) return <RuleAlertDetail a={ruleDetail} />;
  const tabs: { id: AlertTab | "subscriptions"; label: string; n?: number }[] = c.perms.tabs.map((t) => ({ id: t, label: t === "alerts" ? "Alerts" : TAB_NAME[t], n: t === "alerts" ? c.openAlerts : t === "tasks" ? c.tasks.filter((x) => x.status === "Open").length : undefined }));
  if (c.perms.screens.includes("subscriptions")) tabs.push({ id: "subscriptions", label: "Subscriptions", n: c.data.setup.subscriptions.filter((s) => s.active).length });
  if (hasRules) tabs.push({ id: "rules", label: TAB_NAME.rules });
  const current = subsTab ? "subscriptions" : tab;
  const open = (id: AlertTab | "subscriptions") => {
    if (id === "subscriptions") return void c.go("subscriptions", true);
    c.setAlertTab(id);
    if (subsTab) c.go("alerts", true);
  };
  return (
    <>
      <PageHead title={subsTab ? "Alert subscriptions" : "Alerts"} eyebrow={subsTab ? "Alerts" : undefined}>
      </PageHead>
      <Card>
        {tabs.length > 1 && <div className="tabs" role="tablist">{tabs.map((t) => <button key={t.id} type="button" role="tab" aria-selected={t.id === current} onClick={() => open(t.id)}>{t.label}{t.n != null && <span className="cnt">{t.n}</span>}</button>)}</div>}
        {subsTab && <Subscriptions embedded />}
        {!subsTab && tab === "alerts" && <AlertsTab all={all} toggle={toggle} mine={mine} list={c.alertsInScope} />}
        {!subsTab && tab === "rules" && <ScenarioRules />}
        {!subsTab && tab === "resched" && <RescheduleList />}
        {!subsTab && tab === "tasks" && <TasksTab />}
      </Card>
    </>
  );
}

/**
 * Monitor › Actions: every action sent, by owner team. Insurance creates them (Action on a drill-down row, then Send all);
 * the owner team works them: the person assigned, or a member of the owner team, updates the status and the outcome.
 */
export function Actions() {
  const c = useData();
  const { all, mine, toggle } = useScopeToggle("all6");
  const inScope = (o: { buId?: string }) => !c.role.buId || o.buId === c.role.buId;
  const list = c.data.ops.actions.filter((a) => inScope(a) && (!c.perms.teams.length || c.perms.insurance || isTeam(c.data.setup.teams, a.owner, c.perms.teams)));
  return (
    <>
      <PageHead title="Actions">
      </PageHead>
      <Card><ActionsTab all={all} toggle={toggle} mine={mine} list={list} /></Card>
    </>
  );
}

function AlertsTab({ all, toggle, mine, list }: { all: boolean; toggle: React.ReactNode; mine: (o: Alert) => boolean; list: Alert[] }) {
  const c = useData();
  const [type, setType] = useViewState<Chosen>("type2", "open");
  const [q, setQ] = useViewState("q3", "");
  const scoped = list.filter((a) => all || mine(a));
  const where = (a: Alert) => `${c.names.account(a.accountId)} · ${c.names.bu(a.buId)} · ${GROUP_LABEL[a.group]}`;
  const shown = scoped.filter((a) => (type === "all" ? true : type === "open" ? c.isOpen(a) : a.type === type) && (!q || (a.id + " " + where(a) + " " + a.trigger).toLowerCase().includes(q.toLowerCase())));
  // Alerts of scenario rules (OPD & ER, every account and unit).
  const ruleScoped = (c.data.ops.ruleAlerts || []).filter((a) => a.day <= c.asof && (all || c.sel.group === "OPD_ER"));
  const isRuleOpen = (a: RuleAlert) => !c.data.ops.acks[a.id];
  const ruleShown = ruleScoped.filter((a) => (type === "all" ? true : type === "open" ? isRuleOpen(a) : a.direction === type) && (!q || (a.id + " " + a.ruleName + " " + a.trigger).toLowerCase().includes(q.toLowerCase())));
  // Newest first; limit alerts keep their own order within a day.
  const rows: ({ limit: Alert; rule?: undefined; day: number } | { rule: RuleAlert; limit?: undefined; day: number })[] =
    [...shown.map((a) => ({ limit: a, day: a.day })), ...ruleShown.map((a) => ({ rule: a, day: a.day }))].sort((a, b) => b.day - a.day);
  const pg = usePagination(rows, type + "|" + q);
  return (
    <div>
      <div className="toolbar">
        <QuickChips value={type} onChange={setType} items={[["all", "All", scoped.length + ruleScoped.length] as [Chosen, string, number], ["open", "Open", scoped.filter(c.isOpen).length + ruleScoped.filter(isRuleOpen).length], ...CHIP_ORDER.filter((t) => !isExpected(t) || scoped.some((a) => a.type === t)).map((t) => [t, ALERT_LABEL[t], scoped.filter((a) => a.type === t).length] as [AlertType, string, number]), ...(["above", "below"] as const).filter((d) => ruleScoped.some((a) => a.direction === d)).map((d) => [d, RULE_LABEL[d], ruleScoped.filter((a) => a.direction === d).length] as [Chosen, string, number])]} />
        <div className="grow" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <SearchBox value={q} onChange={setQ} placeholder="Search alert, rule or trigger" />{toggle}
          <HintIcon text="Alerts stay open until someone acknowledges them." />
          {c.live && c.perms.editSetup && (
            <Tip text={c.refreshing ? "Checking…" : <><b>Check for new alerts now</b>Works out today's status from the latest snapshot and saves any new alerts. A daily flow normally does this.</>}>
            <button type="button" className="icon-mini" disabled={c.refreshing} onClick={() => void c.refreshNow()}
              aria-label={c.refreshing ? "Checking for new alerts" : "Check for new alerts now"}>
              <Icon name="refresh" size={16} className={c.refreshing ? "spin" : undefined} />
            </button></Tip>
          )}
        </div>
      </div>
      {!rows.length ? <Empty title={type === "open" && !q ? "No open alerts" : "No alerts match"} icon="bell">{q ? "Nothing matches your search. Clear it or try another word." : type === "open" && scoped.length + ruleScoped.length > 0 ? "Every alert in this view has been acknowledged." : `No alerts for this filter up to ${fmtDay(c.asof)}.`}</Empty> : (
        <>
          <div className="tw"><table className="dt" data-alerts><thead><tr><th>Date</th><th>Type</th><th>Where</th><th>Trigger</th><th>Acknowledge</th><th></th></tr></thead>
            <tbody>{pg.rows.map((row) => {
              if (row.rule) {
                const r = row.rule, done = c.data.ops.acks[r.id];
                return (
                  <tr key={r.id} data-alert={r.id}>
                    <td className="nw">{shortDay(r.day)}</td>
                    <td><Chip tone={r.direction === "above" ? "warn" : "info"} sm>{RULE_LABEL[r.direction]}</Chip><span className="sub">Scenario rule</span></td>
                    <td>{GROUP_LABEL.OPD_ER}<b style={{ display: "block" }}>{r.ruleName}</b></td>
                    <td style={{ maxWidth: 360 }}><button type="button" className="link" title="Open the alert" onClick={() => c.deepen("Alerts", true).set("alertId", r.id)}>{r.trigger || "Open alert"}</button></td>
                    <td>{done ? <span className="ack-done">✓ {done.by} · {shortDay(done.day)}</span> : c.perms.ack ? <Button size="xs" kind="primary" onClick={() => c.ack(r)}>Acknowledge</Button> : <Chip tone="info" sm>Open</Chip>}</td>
                    <td className="n">{c.perms.createAction && <Button size="xs" onClick={() => actOnRuleAlert(c, r)}>Create action</Button>}</td>
                  </tr>
                );
              }
              const a = row.limit, k = c.data.ops.acks[a.id];
              return (
                <tr key={a.id} data-alert={a.id}>
                  <td className="nw">{shortDay(a.day)}</td>
                  <td><AlertTypeChip t={a.type} sm /><span className="sub" title={ALERT_EXPLAIN[a.type]}>{a.scope ? "Month to date · level" : isExpected(a.type) ? "Forecast" : "Month to date"}</span></td>
                  <td>{where(a)}{a.scope && <b style={{ display: "block" }}>{pathText(a.scope, valName)}</b>}</td>
                  <td style={{ maxWidth: 360 }}><button type="button" className="link" title="Open the alert" onClick={() => c.deepen("Alerts", true).set("alertId", a.id)}>{a.trigger || "Open alert"}</button></td>
                  <td>{k ? <span className="ack-done">✓ {k.by} · {shortDay(k.day)}</span> : c.perms.ack ? <Button size="xs" kind="primary" onClick={() => c.ack(a)}>Acknowledge</Button> : <Chip tone="info" sm>Open</Chip>}</td>
                  <td className="n">{c.perms.createAction && <Button size="xs" onClick={() => { c.select(a.accountId, a.buId, a.group); c.setActionDraft({ alertId: a.id, accountId: a.accountId, buId: a.buId, group: a.group, scope: a.scope || {}, level: !!a.scope, direction: a.scope ? "Decrease" : "" }); }}>Create action</Button>}</td>
                </tr>
              );
            })}</tbody></table></div>
          <Pagination pager={pg} />
        </>
      )}
    </div>
  );
}

function ActionsTab({ all, toggle, mine, list }: { all: boolean; toggle: React.ReactNode; mine: (o: Action) => boolean; list: Action[] }) {
  const c = useData();
  const [edit, setEdit] = useState<string | null>(null);
  const [st, setSt] = useViewState<"open" | "all" | "done" | "late">("st4", "open");
  const [q, setQ] = useViewState("q5", "");
  const [team, setTeam] = useViewState("team5", "");
  const today = iso(c.asof);
  const teams = [...new Set(list.map((a) => a.owner))].map((id) => [id, c.names.team(id)] as [string, string]).sort((a, b) => a[1].localeCompare(b[1]));
  const scoped = list.filter((a) => (all || mine(a)) && (!team || a.owner === team));
  const isOpen = (a: Action) => a.status !== "Done" && a.status !== "Not feasible";
  const shown = scoped.filter((a) => (st === "all" ? true : st === "open" ? isOpen(a) : st === "done" ? !isOpen(a) : isOpen(a) && a.due < today) && (!q || (a.id + a.type + c.names.team(a.owner) + pathText(a.scope, valName)).toLowerCase().includes(q.toLowerCase())));
  const pg = usePagination(shown, st + "|" + q + "|" + team);
  // The owner team works its actions: the person assigned, or a member of the owner team (of the same business unit). Admin can always update.
  const canWork = (a: Action) => c.perms.editSetup || (!!a.assigned && a.assigned === c.userName) || (isTeam(c.data.setup.teams, a.owner, c.perms.teams) && (!c.role.buId || a.buId === c.role.buId));
  return (
    <div>
      <div className="toolbar">
        <QuickChips value={st} onChange={setSt} items={[["all", "All", scoped.length], ["open", "Open", scoped.filter(isOpen).length], ["late", "Past due", scoped.filter((a) => isOpen(a) && a.due < today).length], ["done", "Closed", scoped.filter((a) => !isOpen(a)).length]]} />
        <div className="grow" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <SearchBox value={q} onChange={setQ} placeholder="Search action, owner or level" />
          {teams.length > 1 && <Select label="Owner team" value={team} onChange={setTeam} options={[["", "All teams"] as [string, string]].concat(teams)} />}
          {toggle}
          <HintIcon text="Average after shows from the day after the action." />
        </div>
      </div>
      {!shown.length ? <Empty title="No actions match" icon="target">{c.perms.createAction ? "Add actions from a Drill-down row or an alert." : "Actions assigned to your team appear here."}</Empty> : (
        <>
        <div className="tw"><table className="dt" data-actions><thead><tr><th>Action and where</th><th>Rule</th><th>Owner</th><th>Due</th><th>Status</th><th className="n">Average before</th><th className="n">Average after</th><th></th></tr></thead>
          <tbody>{pg.rows.map((a) => {
            const aft = c.asof > a.createdDay ? c.avgAt(a, c.asof) : null, late = isOpen(a) && a.due < today;
            return (
              <tr key={a.id}>
                <td>{a.type}{pathText(a.scope, valName) && <b style={{ display: "block" }}>{c.perms.cuts.includes("doc") || !a.scope.doc ? pathText(a.scope, valName) : (["spec", "dx"] as const).filter((k) => a.scope[k]).map((k) => FIELD[k] + ": " + a.scope[k]).join(" · ")}</b>}<span className="sub">{[a.direction, a.segment && "segment: " + a.segment].filter(Boolean).join(" · ")}</span>{a.alertId && <span className="sub">From alert {a.alertId}</span>}{a.note && <span className="sub">Outcome: {a.note}</span>}</td>
                <td>{c.names.account(a.accountId)} · {c.names.bu(a.buId)} · {GROUP_LABEL[a.group]}</td>
                <td>{c.names.team(a.owner)}{a.assigned && <span className="sub">{a.assigned}</span>}</td>
                <td className="nw">{fmtISO(a.due)}{late && <span className="sub t-red">Past due</span>}</td>
                <td><Chip tone={a.status === "Done" ? "ok" : a.status === "Not feasible" ? "muted" : a.status === "Open" ? "info" : "warn"} sm>{a.status}</Chip></td>
                <td className="n">{avg(a.before)}</td><td className="n">{avg(aft)}</td>
                <td className="n">{canWork(a) && <Button size="xs" onClick={() => setEdit(a.id)}>Update</Button>}</td>
              </tr>
            );
          })}</tbody></table></div>
          <Pagination pager={pg} />
        </>
      )}
      {edit && <ActionUpdate a={c.data.ops.actions.find((a) => a.id === edit)!} onClose={() => setEdit(null)} />}
    </div>
  );
}

function TasksTab() {
  const c = useData();
  const cc = c.data.ops.actions.filter((a) => isTeam(c.data.setup.teams, a.owner, [TEAM_CODE.contactCenter]));
  const jr = Object.values(c.data.ops.nextMonthRequests).sort((a, b) => (a.id < b.id ? -1 : 1));
  return (
    <div>
      <p className="note" style={{ marginBottom: 10 }}>Tasks arrive when an OPD Coordinator marks an appointment clinically flexible. Offer a date next month only if the patient agrees. Urgent and time-sensitive cases are never deferred. In Phase 1 the Contact Center is an alert recipient; booking integration comes in Phase 3.</p>
      {!c.tasks.length ? <Empty title="No reschedule tasks" icon="calendar" /> : (
        <div className="tw"><table className="dt" data-tasks><thead><tr><th>Task</th><th>Appointment</th><th>Patient ID</th><th>Specialty</th><th>Current date</th><th>Clinical reason</th><th>Status</th>{c.perms.doneTasks && <th></th>}</tr></thead>
          <tbody>{c.tasks.map((t) => <tr key={t.id}><td className="code">{t.id}</td><td>{t.appointmentId}</td><td>{t.patientId}</td><td>{t.specialty}</td><td className="nw">{fmtDay(t.day)}</td><td>{t.reason}</td><td><Chip tone={t.status === "Done" ? "ok" : "info"} sm>{t.status}</Chip></td>{c.perms.doneTasks && <td className="n">{t.status === "Open" && <Button size="xs" kind="primary" onClick={() => c.taskDone(t.appointmentId)}>Mark done</Button>}</td>}</tr>)}</tbody></table></div>
      )}
      <h3 style={{ margin: "18px 0 8px", fontSize: 15 }}>January requests (patient level)</h3>
      {!jr.length ? <p className="note">None yet. Insurance or the OPD Coordinator records them on the Patients screen after confirming clinical flexibility and patient agreement.</p> : (
        <div className="tw"><table className="dt compact" data-january><thead><tr><th>Request</th><th>Patient ID</th><th>Requested</th><th>By</th><th className="n">Charge / reference</th><th>Status</th>{c.perms.doneTasks && <th></th>}</tr></thead>
          <tbody>{jr.map((r) => <tr key={r.id}><td className="code">{r.id}</td><td>{r.patientId}</td><td className="nw">{fmtDay(r.day)}</td><td>{r.by}</td><td className="n">{int(r.charge)} / {int(r.reference)}</td><td><Chip tone={r.status === "Booked" ? "ok" : r.status === "Declined" ? "muted" : "info"} sm>{r.status}</Chip></td>{c.perms.doneTasks && <td className="n">{r.status === "Requested" && <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}><Button size="xs" kind="primary" onClick={() => c.setNextMonthStatus(r.patientId, "Booked")}>Booked</Button><Button size="xs" onClick={() => c.setNextMonthStatus(r.patientId, "Declined")}>Patient declined</Button></div>}</td>}</tr>)}</tbody></table></div>
      )}
      {cc.length > 0 && <><h3 style={{ margin: "18px 0 8px", fontSize: 15 }}>Actions owned by Contact Center</h3><div className="tw"><table className="dt compact"><thead><tr><th>Action</th><th>Type</th><th>Due</th><th>Status</th></tr></thead><tbody>{cc.map((a) => <tr key={a.id}><td className="code">{a.id}</td><td>{a.type}</td><td>{fmtISO(a.due)}</td><td>{a.status}</td></tr>)}</tbody></table></div></>}
    </div>
  );
}


/**
 * One alert: what was raised and why, whether it is actual (month to date) or expected (forecast),
 * who received it through Alert subscriptions, acknowledgement and the actions taken on it.
 */
function RuleAlertDetail({ a }: { a: RuleAlert }) {
  const c = useData(), k = c.data.ops.acks[a.id], type = c.data.setup.actionTypes.find((t) => t.id === a.actionTypeId);
  return (
    <>
      <PageHead eyebrow="Alerts" title={`${RULE_LABEL[a.direction]} · ${a.id}`} sub={`${GROUP_LABEL.OPD_ER} · ${a.ruleName}. Raised on ${fmtDay(a.day)}.`}>
        {!k && c.perms.ack && <Button kind="primary" icon="check" onClick={() => c.ack(a)}>Acknowledge</Button>}
        {c.perms.createAction && <Button icon="plus" onClick={() => actOnRuleAlert(c, a)}>Create action</Button>}
      </PageHead>
      <Card title="What happened" icon="alert" sub="Raised by a scenario rule">
        <dl className="list-kv" data-alert-detail>
          <dt>Type</dt><dd><Chip tone={a.direction === "above" ? "warn" : "info"}>{RULE_LABEL[a.direction]}</Chip></dd>
          <dt>Scenario rule</dt><dd>{a.ruleName}</dd>
          <dt>Trigger</dt><dd>{a.trigger}</dd>
          {type && <><dt>Suggested action</dt><dd>{type.name}</dd></>}
          <dt>Acknowledge</dt><dd>{k ? <span className="ack-done">✓ {k.by} · {shortDay(k.day)}</span> : <Chip tone="info" sm>Open</Chip>}</dd>
        </dl>
      </Card>
      <AlertActions id={a.id} />
    </>
  );
}

/** The actions taken on an alert. */
function AlertActions({ id }: { id: string }) {
  const c = useData(), acts = c.data.ops.actions.filter((x) => x.alertId === id);
  return (
    <Card title="Actions on this alert" icon="target">
      {!acts.length ? <Empty title="No actions yet" icon="target">{c.perms.createAction ? "Create an action to assign follow-up to a team." : "Actions created from this alert appear here."}</Empty> : (
        <div className="tw"><table className="dt compact" data-alert-actions><thead><tr><th>Action</th><th>Type</th><th>Owner</th><th>Due</th><th>Status</th></tr></thead>
          <tbody>{acts.map((x) => <tr key={x.id}><td className="code">{x.id}</td><td>{x.type}</td><td>{c.names.team(x.owner)}</td><td className="nw">{fmtISO(x.due)}</td><td><Chip tone={x.status === "Done" ? "ok" : x.status === "Not feasible" ? "muted" : x.status === "Open" ? "info" : "warn"} sm>{x.status}</Chip></td></tr>)}</tbody></table></div>
      )}
    </Card>
  );
}

function AlertDetail({ a }: { a: Alert }) {
  const c = useData(), subs = subscriptionsFor(c.data.setup.subscriptions, a);
  const k = c.data.ops.acks[a.id], exp = isExpected(a.type);
  const where = `${c.names.account(a.accountId)} · ${c.names.bu(a.buId)} · ${GROUP_LABEL[a.group]}`;
  const rule = c.data.setup.rules.find((r) => r.id === a.ruleId);
  return (
    <>
      <PageHead eyebrow="Alerts" title={`${ALERT_LABEL[a.type]} · ${a.id}`} sub={`${where}${a.scope ? " · " + pathText(a.scope, valName) : ""}. Raised on ${fmtDay(a.day)}.`}>
        {!k && c.perms.ack && <Button kind="primary" icon="check" onClick={() => c.ack(a)}>Acknowledge</Button>}
        {c.perms.createAction && <Button icon="plus" onClick={() => { c.select(a.accountId, a.buId, a.group); c.setActionDraft({ alertId: a.id, accountId: a.accountId, buId: a.buId, group: a.group, scope: a.scope || {}, level: !!a.scope, direction: a.scope ? "Decrease" : "" }); }}>Create action</Button>}
        {c.perms.screens.includes("status") && <Button icon="gauge" onClick={() => { c.select(a.accountId, a.buId, a.group); c.go("status"); }}>Open limit status</Button>}
      </PageHead>
      <div className="grid-2">
        <Card title="What happened" icon={exp ? "trend" : "alert"} sub={ALERT_EXPLAIN[a.type]}>
          <dl className="list-kv" data-alert-detail>
            <dt>Type</dt><dd><AlertTypeChip t={a.type} /></dd>
            <dt>Basis</dt><dd>{exp ? "Expected · forecast of month-end. Nothing has happened yet." : a.scope ? "Actual · level alert on month-to-date figures" : "Actual · month to date"}</dd>
            <dt>Where</dt><dd>{where}{a.scope && <span className="sub">{pathText(a.scope, valName)}</span>}</dd>
            <dt>Trigger</dt><dd>{a.trigger}</dd>
            <dt>{a.scope ? "Used % of the whole limit" : "Used %"}</dt><dd>{pct(a.util)}</dd>
            {exp && <><dt>Forecast used %</dt><dd>{pct(a.projUtil)}</dd></>}
            <dt>Limit rule</dt><dd>{rule ? `${rule.id} · SAR ${avg(rule.limit)} ${GROUP_UNIT[rule.group] === "night" ? "per patient-night" : "per unique patient"}` : a.ruleId}</dd>
            <dt>Acknowledge</dt><dd>{k ? <span className="ack-done">✓ {k.by} · {shortDay(k.day)}</span> : <Chip tone="info" sm>Open</Chip>}</dd>
          </dl>
        </Card>
        {(SHOW_SUBSCRIPTIONS || subs.length > 0) && <Card title="Raised by" icon="bell">
          {!subs.length ? <Empty title="No subscription covers this alert" icon="bell">{c.perms.editSetup ? "Add one in Alerts › Subscriptions." : "An Admin sets this up in Alerts › Subscriptions."}</Empty> : (
            <div className="tw"><table className="dt compact" data-alert-recipients><thead><tr><th>Subscription</th><th>When</th></tr></thead>
              <tbody>{subs.map((s) => <tr key={s.id}><td>{SUBSCRIPTION_TYPE_LABEL[s.type]}<span className="sub">{s.id}{!s.active && " · closed after sending"}</span></td><td>{s.sendWhen ? ALERT_LABEL[s.sendWhen] : "—"}</td></tr>)}</tbody></table></div>
          )}
          {c.perms.screens.includes("subscriptions") && <div style={{ marginTop: 10 }}><Button size="sm" icon="settings" onClick={() => c.go("subscriptions", true)}>Open subscriptions</Button></div>}
        </Card>}
      </div>
      <AlertActions id={a.id} />
    </>
  );
}
