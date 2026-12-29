import { shortDay } from "../../../domain/calendar";
import { useState, type ReactNode } from "react";
import { ALERT_LABEL, ALERTS_GO_TO, SEND_WHEN_TYPES, FIELD, GROUP_LABEL, LIMIT_GROUPS, SUBSCRIPTION_TYPE_LABEL, valName } from "../../../domain/constants";
import { hasLevel, isDoctorLevel, sameSubscription } from "../../../domain/engine/alerts";
import type { AlertSubscription, AlertType, Scope, ScopeField } from "../../../domain/types";
import { useData, type LogChange } from "../../../state/AppStore";
import { Button, Card, Empty, Errors, Modal, PageHead, Select } from "../../components/primitives";
import { Pagination, usePagination } from "../../components/Pagination";
import { audiencePeople } from "../../../domain/engine/alerts";
import { FormSummary, useFormErrors } from "../../components/validation";

const LEVELS: ScopeField[] = ["spec", "doc", "dx", "svc"];

/** "All accounts · All BUs · All groups" or "Bupa · AHJ · OPD & ER". */
export function useScopeText() {
  const c = useData();
  return (s: Pick<AlertSubscription, "accountId" | "buId" | "group">) =>
    `${s.accountId === "All" ? "All accounts" : c.names.account(s.accountId)} · ${s.buId === "All" ? "All BUs" : c.names.bu(s.buId)} · ${s.group === "All" ? "All groups" : GROUP_LABEL[s.group]}`;
}
/** The next free subscription id ("SB-05"). */
export const nextSubscriptionId = (subs: AlertSubscription[]) => "SB-" + String(Math.max(0, ...subs.map((x) => +x.id.split("-")[1] || 0)) + 1).padStart(2, "0");
export const levelText = (scope: Scope) => LEVELS.filter((k) => scope[k]).map((k) => `${FIELD[k]}: ${valName(scope[k]!)}`).join(" · ");

/**
 * Alerts › Subscriptions (Admin only): what raises an alert or a daily summary, and when. Alerts go to the Insurance team, so no
 * one is chosen here: saving sets the subscription's recipients to the Insurance team. `embedded`: shown as a tab of the Alerts screen.
 */
export function Subscriptions({ embedded = false }: { embedded?: boolean }) {
  const c = useData(), s = c.data.setup, scopeText = useScopeText();
  const [form, setForm] = useState<ReactNode>(null);
  const [confirm, setConfirm] = useState<{ sub: AlertSubscription; remove: boolean } | null>(null);
  const close = () => setForm(null);
  const pg = usePagination(s.subscriptions, "");
  // When the subscription last sent an alert: the app's message log, else the newest stored alert it raised (the flow writes those).
  // A subscription is closed (Off) by the flow once it has sent its alert, so the stored alert is what is left to show.
  const lastSent = (id: string): { at: string; logged: boolean } | null => {
    const m = c.activity.find((a) => a.event === "Message sent" && a.subscriptionId === id);
    if (m) return { at: m.at, logged: true };
    const a = c.alerts.filter((x) => x.subscriptionId === id).sort((p, q) => q.day - p.day)[0];
    return a ? { at: shortDay(a.day), logged: false } : null;
  };
  const toggle = async (sub: AlertSubscription, remove: boolean) => {
    setConfirm(null);
    const change: LogChange = remove
      ? { event: "Subscription removed", recordType: "Alert subscription", record: sub.id, field: "Subscription", old: `${SUBSCRIPTION_TYPE_LABEL[sub.type]} · ${scopeText(sub)}`, new: "Removed" }
      : { event: "Subscription changed", recordType: "Alert subscription", record: sub.id, field: "Active", old: sub.active ? "On" : "Off", new: sub.active ? "Off" : "On" };
    await c.saveSetup([remove ? { kind: "remove", collection: "subscriptions", id: sub.id } : { kind: "upsert", collection: "subscriptions", record: { ...sub, active: !sub.active } }], [change], remove ? "Subscription removed" : "Saved");
  };
  return (
    <>
      {!embedded && <PageHead title="Alert subscriptions" />}
      <Card title="Alert subscriptions" icon="bell"
        actions={<Button kind="primary" icon="plus" onClick={() => setForm(<SubscriptionForm onClose={close} />)}>Add subscription</Button>}>
        {!s.subscriptions.length ? <Empty title="No subscriptions yet" icon="bell">Add one to choose what raises an alert.</Empty> : (
          <div className="tw"><table className="dt" data-subscriptions>
            <thead><tr><th>Scope</th><th>Send when</th><th>Active</th><th>Last sent</th><th></th></tr></thead>
            <tbody>{pg.rows.map((sub) => {
              const ls = lastSent(sub.id);
              return (
                <tr key={sub.id} data-subscription={sub.id}>
                  <td><div className="clip" title={scopeText(sub) + " · " + sub.id + (hasLevel(sub) ? " · " + levelText(sub.scope) : "")}>{scopeText(sub)}<span className="sub">{sub.id}{hasLevel(sub) && <> · {levelText(sub.scope)}{isDoctorLevel(sub) ? " · doctor level" : ""}</>}</span></div></td>
                  <td>{sub.type === "instant" ? (sub.sendWhen ? ALERT_LABEL[sub.sendWhen] : <span className="t-muted">—</span>) : <span className="t-muted">Summary</span>}</td>
                  <td><button type="button" className={"chip sm " + (sub.active ? "ok" : "")} aria-label={`Turn ${sub.active ? "off" : "on"} ${sub.id}`} title={!sub.active && ls ? "Closed after its alert was sent. Turn it on to be alerted again." : undefined} onClick={() => setConfirm({ sub, remove: false })}>{sub.active ? "On" : ls ? "Sent" : "Off"}</button></td>
                  <td className="nw">{!ls ? <span className="t-muted">Not yet</span> : ls.logged ? <button type="button" className="link" onClick={() => c.go("activity")?.set("subscription", sub.id)}>{ls.at}</button> : ls.at}</td>
                  <td className="n"><div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}><Button size="xs" icon="edit" onClick={() => setForm(<SubscriptionForm rec={sub} onClose={close} />)}>Edit</Button><Button size="xs" kind="danger" aria-label={"Remove " + sub.id} onClick={() => setConfirm({ sub, remove: true })}>Remove</Button></div></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
        <Pagination pager={pg} />
      </Card>
      {confirm && (
        <Modal danger={confirm.remove} title={confirm.remove ? "Remove subscription?" : confirm.sub.active ? "Turn this subscription off?" : "Turn this subscription on?"} onClose={() => setConfirm(null)}
          foot={<Button kind="primary" onClick={() => toggle(confirm.sub, confirm.remove)}>{confirm.remove ? "Remove" : confirm.sub.active ? "Turn off" : "Turn on"}</Button>}>
          <p><b>{confirm.sub.id}</b> · {scopeText(confirm.sub)}{hasLevel(confirm.sub) ? ` · ${levelText(confirm.sub.scope)}` : ""}.</p>
        </Modal>
      )}
      {form}
    </>
  );
}

/** Add or edit a subscription (Settings). The drill-down Alert button opens the shorter RowAlertForm instead. */
export function SubscriptionForm({ rec, onClose }: { rec?: AlertSubscription; onClose: () => void }) {
  const c = useData(), s = c.data.setup, scopeText = useScopeText();
  const blank: AlertSubscription = { id: nextSubscriptionId(s.subscriptions), type: "instant", accountId: "All", buId: "All", group: "All", scope: {}, sendWhen: "warning", people: [], teamsLink: "", time: "", active: true, fromDay: c.asof };
  // Subscriptions are instant alerts only: the flow checks them in the background (no summaries, no send time).
  const [f, setF] = useState<AlertSubscription>(rec ? { ...rec, type: "instant", time: "", sendWhen: rec.sendWhen === "expectedOverLimit" ? "overLimit" : rec.sendWhen === "expectedWarning" || !rec.sendWhen ? "warning" : rec.sendWhen } : blank);
  const [top, setTop] = useState<string[]>([]);
  // The people the form was opened with (none for a new subscription): a Dataverse save changes only what is different from this.
  const [opened] = useState<string[]>(() => (rec ? [...rec.people] : []));
  const instant = true;
  // Specialty, doctor and diagnosis values seen in the Dotcare data (doctor filtered by specialty).
  const values = (k: ScopeField, filter: Scope = {}) => {
    const list = c.scopeOptions(k, filter, c.serviceLines ? { accountId: f.accountId, group: f.group === "All" ? "OPD_ER" : f.group } : undefined);
    // Any doctor of the lines can be chosen. The number is kept when it is known, because the daily flow looks for it.
    return k === "doc" && c.serviceLines ? list.map((name) => c.doctorKeyOf(name) || name) : list;
  };
  const show = (x: AlertSubscription) => ({
    type: SUBSCRIPTION_TYPE_LABEL[x.type], scope: scopeText(x) + (hasLevel(x) ? " · " + levelText(x.scope) : ""), sendWhen: x.type === "instant" && x.sendWhen ? ALERT_LABEL[x.sendWhen] : "—",
    people: x.people.map((id) => c.people.find((p) => p.id === id)?.name || id).join(", ") || "—", time: x.time || "—", active: x.active ? "On" : "Off",
  });
  const LABELS = { type: "Type", scope: "Scope", sendWhen: "Send when", people: "People", time: "Send time", active: "Active" } as const;
  // What is wrong with each field (shown under it, in red, once the person has been through the field or pressed Save).
  // Alerts go to the Insurance team: the recipients are set to the team's people, not chosen.
  const team = audiencePeople(ALERTS_GO_TO, c.people, "All").map((p) => p.id);
  const v = useFormErrors({
    sendWhen: !f.sendWhen && "Please choose when this alert should be sent.",
    // SQL snapshots give exact unique patients only for one service of one doctor (one source row): a specialty or a doctor
    // on its own has no exact average, so it cannot be judged. Until the source gives those, such an alert is not allowed.
    svc: c.serviceLines
      ? !!f.scope.doc && !!f.scope.svc && !f.scope.doc.startsWith("DR-") && "This doctor has no doctor number yet, and the daily flow would fail on a service alert for them. Clear the service, or choose another doctor."
      : c.source === "snapshot" && !!(f.scope.spec || f.scope.doc || f.scope.svc) && !(f.scope.doc && f.scope.svc)
      && "Choose a doctor and a service. A specialty or a doctor on its own has no exact average in the data yet, so it cannot raise an alert. Or clear the level to alert on the whole limit.",
  });
  const save = async () => {
    if (!v.check()) return setTop([]);
    const o = rec ? show(rec) : null, n = show({ ...f, people: team });
    const changed = (Object.keys(LABELS) as (keyof typeof LABELS)[]).filter((k) => !o || o[k] !== n[k]);
    if (rec && !changed.length) return setTop(["Nothing has changed yet. Change a field first, or close this window."]);
    const same = f.active ? sameSubscription(s.subscriptions, { ...f, scope: Object.fromEntries(Object.entries(f.scope).filter(([, v]) => !!v)) }) : undefined;
    if (same) return setTop([`${same.id} already sends this alert (same scope and Send when). Edit ${same.id} instead, or change the scope or Send when.`]);
    setTop([]);
    const rows: LogChange[] = rec
      ? changed.map((k) => ({ event: "Subscription changed" as const, recordType: "Alert subscription", record: f.id, field: LABELS[k], old: o![k], new: n[k] }))
      : [{ event: "Subscription added", recordType: "Alert subscription", record: f.id, field: "Subscription", old: "", new: `${n.type} · ${n.scope} · ${n.people}` }];
    const record: AlertSubscription = { ...f, people: team, peopleAtOpen: opened, teamsLink: "", scope: instant ? Object.fromEntries(Object.entries(f.scope).filter(([, v]) => !!v)) : {} };
    if (await c.saveSetup([{ kind: "upsert", collection: "subscriptions", record }], rows, rec ? "Saved" : "Subscription added")) onClose();
  };

  return (
    <Modal wide title={rec ? `Edit subscription ${rec.id}` : "Add subscription"} icon="bell" onClose={onClose} foot={<Button kind="primary" onClick={save}>Save subscription</Button>}>
      <FormSummary v={v} />
      <Errors list={top} />
      <div className="fg">
        <Select label="Account" search value={f.accountId} onChange={(v) => setF({ ...f, accountId: v })} options={[["All", "All accounts"] as [string, string]].concat(s.accounts.map((a) => [a.id, a.name] as [string, string]))} />
        <Select label="Business unit" value={f.buId} onChange={(v) => setF({ ...f, buId: v })} options={[["All", "All business units"] as [string, string]].concat((c.live ? c.data.units : c.data.bus).map((b) => [b.id, b.name] as [string, string]))} />
        <Select label="Limit group" value={f.group} onChange={(v) => setF({ ...f, group: v as AlertSubscription["group"] })} options={[["All", "All groups"] as [string, string]].concat(LIMIT_GROUPS.map((g) => [g, GROUP_LABEL[g]] as [string, string]))} />
        {instant && <>
          <Select label="Specialty (optional)" value={f.scope.spec || ""} onChange={(v) => setF({ ...f, scope: { ...f.scope, spec: v || undefined, doc: undefined } })} options={[["", "Any specialty"] as [string, string]].concat(values("spec").map((v) => [v, v] as [string, string]))} />
          <Select label="Doctor (optional)" value={f.scope.doc || ""} onChange={(v) => setF({ ...f, scope: { ...f.scope, doc: v || undefined } })} options={[["", "Any doctor"] as [string, string]].concat(values("doc", { spec: f.scope.spec }).map((v) => [v, valName(v)] as [string, string]))} />
          {c.source === "snapshot"
            ? <Select label="Service (optional)" value={f.scope.svc || ""} onChange={(v) => setF({ ...f, scope: { ...f.scope, svc: v || undefined } })} {...v.f("svc")} options={[["", "Any service"] as [string, string]].concat(values("svc", { spec: f.scope.spec, doc: f.scope.doc }).map((v) => [v, valName(v)] as [string, string]))} />
            : <Select label="Diagnosis (optional)" value={f.scope.dx || ""} onChange={(v) => setF({ ...f, scope: { ...f.scope, dx: v || undefined } })} options={[["", "Any diagnosis"] as [string, string]].concat(values("dx", { spec: f.scope.spec, doc: f.scope.doc }).map((v) => [v, valName(v)] as [string, string]))} />}
          <Select label="Send when" value={f.sendWhen} onChange={(x) => setF({ ...f, sendWhen: x as AlertType })} {...v.f("sendWhen")} options={SEND_WHEN_TYPES.map((t) => [t, ALERT_LABEL[t]] as [string, string])} />
        </>}

        {instant && !!c.serviceLines && !!(f.scope.spec || f.scope.doc || f.scope.svc) && !(f.scope.doc && f.scope.svc) && <p className="note" style={{ gridColumn: "1 / -1" }}>This level is raised by <b>Refresh now</b> on the Alerts page. The daily flow does not check it yet.</p>}
        <Select label="Active" value={f.active ? "On" : "Off"} onChange={(v) => setF({ ...f, active: v === "On" })} options={["On", "Off"]} />
      </div>
    </Modal>
  );
}
