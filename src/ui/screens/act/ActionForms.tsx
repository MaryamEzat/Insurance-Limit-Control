import { useState } from "react";
import { fmtDay, iso } from "../../../domain/calendar";
import { ACTION_STATUSES, CAMPAIGN_SEGMENTS, FIELD, GROUP_LABEL, valName } from "../../../domain/constants";
import { pathText } from "../../../domain/engine/drill";
import { avg, int, signed } from "../../../domain/format";
import type { Action, ActionFigures, ActionStatus, ActionType, LimitGroup, Scope, ScopeField } from "../../../domain/types";
import { COORDINATOR_CODES, isTeam, teamOptions } from "../../../domain/teams";
import { useData } from "../../../state/AppStore";
import { Button, Field, Modal, Select } from "../../components/primitives";
import { DateInput } from "../../components/pickers";
import { FormSummary, useFormErrors } from "../../components/validation";

/** The active action types that allow every level in `scope` (an empty scope: all active types). */
export function actionTypesFor(types: ActionType[], scope: Scope | undefined): ActionType[] {
  const keys = Object.keys(scope || {}).filter((k) => (scope as Scope)[k as ScopeField] !== undefined) as ScopeField[];
  return types.filter((t) => t.active && keys.every((k) => t.scope.includes(k)));
}

/** The figures kept with an action: the row's own (Drill-down), with the names of its specialty, doctor, diagnosis and service. */
/** The row's figures and names, kept on the action. `businessUnit`: the unit open in the drill-down (the same snapshot rows), not the rule's. */
function figuresOf(scope: Scope, row: ActionFigures | undefined, businessUnit: string): ActionFigures {
  const nm = (v: string | undefined) => (v ? valName(v) : "");
  return {
    businessUnit, specialty: nm(scope.spec), doctor: nm(scope.doc), diagnosis: nm(scope.dx), serviceCode: scope.svc || "", service: nm(scope.svc),
    patients: row?.patients ?? null, charge: row?.charge ?? null, average: row?.average ?? null, overUnder: row?.overUnder ?? null,
  };
}

/** The people an action can be assigned to (enabled users, by name), "Nobody yet", and the current value if it is not in the list. */
function assignees(people: { name: string; inactive?: boolean }[], current: string): [string, string][] {
  const names = [...new Set(people.filter((p) => !p.inactive).map((p) => p.name))];
  if (current && !names.includes(current)) names.unshift(current);
  return [["", "Nobody yet"] as [string, string]].concat(names.map((n) => [n, n] as [string, string]));
}

/** What a new action starts with. `typeId` and `owner`: suggested by the scenario rule of the alert. */
export type ActionDraft = Partial<Action> & { level?: boolean; figures?: ActionFigures; typeId?: string };

export function ActionForm({ pre, onClose }: { pre: ActionDraft; onClose: () => void }) {
  const c = useData();
  const accountId = pre.accountId || c.sel.accountId, buId = pre.buId || c.sel.buId, group: LimitGroup = pre.group || c.sel.group;
  const keys = Object.keys(pre.scope || {}).filter((k) => (pre.scope as Scope)[k as ScopeField] !== undefined) as ScopeField[];
  const types = actionTypesFor(c.data.setup.actionTypes, pre.scope);
  const guess = types.find((t) => t.id === pre.typeId) || types.find((t) => (!keys.includes("doc") || isTeam(c.data.setup.teams, t.owner, COORDINATOR_CODES)) && (!pre.direction || t.direction === pre.direction || t.direction === "Both")) || types[0];
  // The type suggests its team; any active team can be chosen instead (a deactivated one cannot get a new action).
  const teams = teamOptions(c.data.setup.teams.filter((x) => x.active));
  const teamFor = (x: ActionType | undefined) => (x && teams.some(([id]) => id === x.owner) ? x.owner : "");
  const [f, setF] = useState(() => ({ type: guess ? guess.id : "", owner: pre.owner && teams.some(([id]) => id === pre.owner) ? pre.owner : teamFor(guess), scope: (pre.scope || {}) as Scope, direction: (guess && guess.direction !== "Both" ? guess.direction : pre.direction || "") as Action["direction"], segment: CAMPAIGN_SEGMENTS[0], assigned: "", due: guess ? iso(c.today + guess.dueDays) : iso(c.today) }));
  const t = types.find((q) => q.id === f.type);
  // What is wrong with each field (shown under it, in red, once the person has been through the field or pressed Save).
  const v = useFormErrors({
    direction: !f.direction && "Please choose a direction: Increase or Decrease.",
    owner: !f.owner && "Please choose the owner team.",
    due: !f.due ? "Please pick a due date." : f.due < iso(c.today) && `The due date can't be in the past. Pick ${fmtDay(c.today)} or a later day.`,
  });
  const setType = (id: string) => {
    const n = types.find((q) => q.id === id)!;
    setF({ ...f, type: id, owner: teamFor(n), direction: n.direction === "Both" ? f.direction : n.direction, due: iso(c.today + n.dueDays), scope: Object.fromEntries(Object.entries(f.scope).filter(([k]) => n.scope.includes(k as ScopeField))) });
  };
  const opts = (k: ScopeField) => c.scopeOptions(k, {}, { accountId, group });
  const save = () => {
    if (!v.check() || !t) return;
    // Not saved yet: the action goes on the list, and "Send all actions" sends the whole list as one batch.
    c.queueAction({ alertId: pre.alertId || null, accountId, buId, group, type: t!.name, owner: f.owner, scope: f.scope, direction: f.direction, segment: t!.segment ? f.segment : "", assigned: f.assigned.trim(), due: f.due }, figuresOf(f.scope, pre.figures, c.names.bu(buId)));
    onClose();
  };
  const fig = pre.figures;
  return (
    <Modal title="Add action" icon="target" sub={<>{c.names.account(accountId)} · {c.names.bu(buId)} · {GROUP_LABEL[group]}{pre.level && <b> · {pathText(pre.scope, valName)}</b>}{pre.alertId && ` · from alert ${pre.alertId}`}</>} onClose={onClose} status={c.pending.length ? `${c.pending.length} already on your list` : undefined} foot={<Button kind="primary" icon="plus" onClick={save}>Add to list</Button>}>
      {fig && (fig.charge != null || fig.patients != null) && (
        <div className="figs" aria-label="Figures of this row">
          <div><small>Patients</small><b>{int(fig.patients)}</b></div>
          <div><small>Charge (SAR)</small><b>{int(fig.charge)}</b></div>
          <div><small>Average</small><b>{avg(fig.average)}</b></div>
          <div className={fig.overUnder != null && fig.overUnder > 0 ? "t-red" : ""}><small>Over / under (SAR)</small><b>{signed(fig.overUnder)}</b></div>
        </div>
      )}
      <FormSummary v={v} />
      <div className="fg">
        <Select wide label="Action type" value={f.type} onChange={setType} options={types.map((q) => [q.id, q.name] as [string, string])} error={!t ? "No action type in Setup allows this level. Ask the Insurance Admin to add one in Settings › Action types." : undefined} />
        <Select label="Direction" value={f.direction} disabled={!!t && t.direction !== "Both"} onChange={(x) => setF({ ...f, direction: x as Action["direction"] })} {...v.f("direction")} options={[["", "Choose"], ["Increase", "Increase"], ["Decrease", "Decrease"]]} />
        {t && t.segment && <Select label="Patient segment" value={f.segment} onChange={(v) => setF({ ...f, segment: v })} options={CAMPAIGN_SEGMENTS} />}
        {t && !pre.level && t.scope.filter((k) => c.perms.cuts.includes(k) || k === "svc").map((k) => <Select key={k} label={`${FIELD[k]} (optional)`} value={f.scope[k] || ""} onChange={(v) => setF({ ...f, scope: { ...f.scope, [k]: v || undefined } })} options={[["", "Any"] as [string, string]].concat(opts(k).map((o) => [o, valName(o)] as [string, string]))} />)}
        <Select label="Owner team" value={f.owner} onChange={(x) => setF({ ...f, owner: x })} options={f.owner ? teams : [["", "Choose"] as [string, string]].concat(teams)} {...v.f("owner")} />
        <Select label="Assigned to (optional)" value={f.assigned} onChange={(v) => setF({ ...f, assigned: v })} options={assignees(c.people, f.assigned)} />
        <DateInput label="Due date" value={f.due} onChange={(x) => setF({ ...f, due: x })} min={iso(c.today)} today={iso(c.today)} {...v.f("due")} />
      </div>
    </Modal>
  );
}

export function ActionUpdate({ a, onClose }: { a: Action; onClose: () => void }) {
  const c = useData();
  const [status, setS] = useState<ActionStatus>(a.status), [note, setN] = useState(a.note), [who, setW] = useState(a.assigned), [owner, setOwner] = useState(a.owner);
  return (
    <Modal title={`Update ${a.id}`} sub={a.type} onClose={onClose} foot={<Button kind="primary" onClick={() => { c.updateAction(a.id, { status, note: note.trim(), assigned: who.trim(), owner }); onClose(); }}>Save</Button>}>
      <Field label="Status"><div className="qchips">{ACTION_STATUSES.map((s) => <button key={s} type="button" className="qchip" aria-pressed={s === status} onClick={() => setS(s)}>{s}</button>)}</div></Field>
      {c.perms.createAction && <Select label="Owner team" value={owner} onChange={setOwner} options={owner ? teamOptions(c.data.setup.teams, owner) : [["", "No team"] as [string, string]].concat(teamOptions(c.data.setup.teams))} />}
      {c.perms.createAction && <Select label="Assigned to" value={who} onChange={setW} options={assignees(c.people, who)} />}
      <Field label="Outcome note" float filled={note !== ""}><textarea className="textarea" aria-label="Outcome note" rows={3} value={note} onChange={(e) => setN(e.target.value)} /></Field>
      <div><b style={{ fontSize: 13.5 }}>Status history</b>{a.history.map((h, i) => <p className="note" key={i}>{h.at}: {h.status} ({h.by})</p>)}</div>
    </Modal>
  );
}
