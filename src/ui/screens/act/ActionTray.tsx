import { useEffect, useState } from "react";
import { int, signed } from "../../../domain/format";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "21 Dec 2026" from "2026-12-21" (a due date can be in the next month). */
const dueText = (d: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ""); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : "—"; };
import type { PendingAction } from "../../../domain/types";
import { useData } from "../../../state/AppStore";
import { Icon } from "../../icons";
import { Button } from "../../components/primitives";

/**
 * Actions chosen with "Add to list" wait here until "Send all actions". The bar at the bottom shows how many are waiting;
 * the panel lists them by owner team, lets the person remove one or clear the list, and sends them all as one batch.
 * Nothing is in Dataverse before the send, so closing the list (or the app) never creates half-sent actions.
 */
export function ActionTray() {
  const c = useData();
  const [open, setOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const list = c.pending;
  useEffect(() => { if (!list.length) { setOpen(false); setConfirmClear(false); } }, [list.length]);
  // Room under the page, so the bar never covers the last rows of a table.
  const shown = c.perms.createAction && list.length > 0;
  useEffect(() => { document.body.classList.toggle("has-tray", shown); return () => document.body.classList.remove("has-tray"); }, [shown]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !c.sending) setOpen(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open, c.sending]);
  if (!c.perms.createAction || !list.length) return null;

  const teams = [...new Set(list.map((p) => p.action.owner))];
  const byTeam = teams.map((t) => [t, list.filter((p) => p.action.owner === t)] as const);
  const send = async () => { if (await c.sendAllActions()) setOpen(false); };

  return (
    <>
      {!open && (
        <div className="tray" role="region" aria-label="Actions to send">
          <span className="tray-count" aria-hidden>{list.length}</span>
          <div className="tray-text">
            <b>{list.length} {list.length === 1 ? "action" : "actions"} ready to send</b>
            <small>{teams.length} {teams.length === 1 ? "team" : "teams"}</small>
          </div>
          <Button size="sm" kind="ghost" icon="eye" onClick={() => setOpen(true)}>Review</Button>
          <Button size="sm" kind="primary" icon="send" disabled={c.sending} onClick={send}>{c.sending ? "Sending…" : "Send all"}</Button>
        </div>
      )}
      {open && (
        <div className="drawer-scrim" onClick={() => !c.sending && setOpen(false)}>
          <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="tray-title" onClick={(e) => e.stopPropagation()}>
            <header className="drawer-head">
              <div className="ic"><Icon name="send" size={18} /></div>
              <div className="tt">
                <h2 id="tray-title">Actions to send</h2>
                <p>{list.length} {list.length === 1 ? "action" : "actions"} for {teams.length} {teams.length === 1 ? "team" : "teams"}</p>
              </div>
              <button type="button" className="btn ghost x" aria-label="Close" disabled={c.sending} onClick={() => setOpen(false)}><Icon name="x" size={18} /></button>
            </header>
            <div className="drawer-body">
              {byTeam.map(([team, items]) => (
                <section key={team} className="tray-team">
                  <h3><Icon name="users" size={15} />{c.names.team(team)}<span className="chip sm">{items.length}</span></h3>
                  {items.map((p) => <TrayItem key={p.key} p={p} onRemove={() => c.removePending(p.key)} disabled={c.sending} />)}
                </section>
              ))}
            </div>
            <footer className="drawer-foot">
              {confirmClear
                ? <><span className="note">Remove all {list.length} from the list?</span><Button size="sm" onClick={() => setConfirmClear(false)}>Keep</Button><Button size="sm" kind="danger" icon="trash" onClick={() => { c.clearPending(); setConfirmClear(false); }}>Clear list</Button></>
                : <Button size="sm" kind="ghost" icon="trash" disabled={c.sending} onClick={() => setConfirmClear(true)}>Clear list</Button>}
              <Button kind="primary" icon="send" disabled={c.sending} onClick={send}>{c.sending ? "Sending…" : `Send all actions (${list.length})`}</Button>
            </footer>
          </aside>
        </div>
      )}
    </>
  );
}

function TrayItem({ p, onRemove, disabled }: { p: PendingAction; onRemove: () => void; disabled: boolean }) {
  const a = p.action, f = p.figures, over = f.overUnder != null && f.overUnder > 0;
  return (
    <article className="tray-item">
      <div className="ti-main">
        <div className="ti-top">
          <b>{a.type}</b>
          {a.direction && <span className={"chip sm " + (a.direction === "Decrease" ? "warn" : "info")}>{a.direction}</span>}
        </div>
        <p className="ti-path">{p.path || "Whole limit"}</p>
        <p className="ti-where">{p.where}{a.alertId ? ` · from alert ${a.alertId}` : ""}</p>
        <dl className="ti-figs">
          {f.patients != null && <div><dt>Patients</dt><dd>{int(f.patients)}</dd></div>}
          {f.charge != null && <div><dt>Charge</dt><dd>{int(f.charge)}</dd></div>}
          {f.overUnder != null && <div className={over ? "t-red" : ""}><dt>Over / under</dt><dd>{signed(f.overUnder)}</dd></div>}
          <div><dt>Due</dt><dd>{dueText(a.due)}</dd></div>
          <div><dt>Assigned</dt><dd>{a.assigned || "Nobody yet"}</dd></div>
        </dl>
      </div>
      <button type="button" className="btn ghost sm icon-only" aria-label={`Remove ${a.type}${p.path ? " for " + p.path : ""}`} title="Remove from the list" disabled={disabled} onClick={onRemove}><Icon name="trash" size={16} /></button>
    </article>
  );
}
