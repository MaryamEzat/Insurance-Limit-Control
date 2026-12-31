import { DIM, iso, isoToDay } from "../../../domain/calendar";
import { parseActionNote } from "../../../domain/engine/actionLog";
import type { ActivityEvent } from "../../../domain/types";
import { useData, useViewState } from "../../../state/AppStore";
import { DateInput } from "../../components/pickers";
import { Button, Card, Empty, Field, PageHead, SearchBox, Select } from "../../components/primitives";
import { Pagination, usePagination } from "../../components/Pagination";

/** A long value shows two lines and the whole text on hover, so every record is the same height. */
const clamp = (t: string) => <div className="clamp" title={t}>{t}</div>;

const WHERE = ["Account", "Business unit", "Limit group"], ROW = ["Specialty", "Doctor", "Diagnosis", "Service"];
const FIGURES = ["Patients", "Charge (SAR)", "Average", "Over / under (SAR)"];

/**
 * A new action's note lists everything it was made on, in four short lines: where (account · unit · group), which row
 * (specialty, doctor, diagnosis, service), what was decided (direction, who, due date) and how the row stood (the figures).
 * Any other note is the usual two lines.
 */
function Note({ text }: { text: string }) {
  const pairs = parseActionNote(text);
  if (!pairs) return clamp(text || "—");
  const get = (names: string[]) => pairs.filter((p) => names.includes(p.label));
  const where = get(WHERE), row = get(ROW), figs = get(FIGURES);
  const decided = pairs.filter((p) => ![...WHERE, ...ROW, ...FIGURES].includes(p.label));
  const items = (ps: typeof pairs) => ps.map((p, i) => <span key={i} className="ld-item"><small>{p.label}</small> <b>{p.value}</b></span>);
  return (
    <div className="log-details" title={text}>
      {where.length > 0 && <div className="ld-where">{where.map((p) => <span key={p.label} title={p.label}>{p.value}</span>)}</div>}
      {row.length > 0 && <div className="ld-line">{items(row)}</div>}
      {decided.length > 0 && <div className="ld-line">{items(decided)}</div>}
      {figs.length > 0 && (
        <div className="ld-figs">{figs.map((p) => (
          // Over the limit (+) in red.
          <div key={p.label} className={p.label.startsWith("Over") && p.value.startsWith("+") ? "t-red" : ""}><small>{p.label.startsWith("Over") ? "Over / under" : p.label}</small><b>{p.value}</b></div>
        ))}</div>
      )}
    </div>
  );
}

const EVENTS: ActivityEvent[] = ["Rule changed", "Setting changed", "Subscription added", "Subscription changed", "Subscription removed", "Scenario rule added", "Scenario rule changed", "Exclusion added", "Exclusion changed", "Alert raised", "Alert acknowledged", "Action created", "Action status changed", "Action reassigned", "Message sent"];

/**
 * Settings › Activity log (admin only). Read only for everyone: no edit, no delete.
 * People's changes (rules, settings, subscriptions, acknowledgements, actions) and the system's rows (alerts raised, messages sent).
 */
export function ActivityLog() {
  const c = useData();
  const [ev, setEv] = useViewState<ActivityEvent | "All">("event", "All");
  const [q, setQ] = useViewState("q", "");
  const [day, setDay] = useViewState<number | null>("day", null);
  const [sub, setSub] = useViewState<string | null>("subscription", null);
  // Changes are stored with the real time they were made, which can be after the last snapshot day: the log runs up to today.
  const last = Math.min(DIM, Math.max(c.asof, c.today));
  const rows = c.activity.filter((a) => (ev === "All" || a.event === ev) && (day === null || a.day === day) && (!sub || a.subscriptionId === sub)
    && (!q || `${a.record} ${a.user} ${a.recordType} ${a.note}`.toLowerCase().includes(q.trim().toLowerCase())));
  const pg = usePagination(rows, [ev, q, day, sub].join("|"));
  return (
    <>
      <PageHead title="Activity log" />
      <Card title="Activity log" icon="doc">
        <div className="toolbar">
          <Select label="Event type" value={ev} onChange={(v) => setEv(v as ActivityEvent | "All")} options={[["All", "All events"] as [string, string]].concat(EVENTS.map((e) => [e, e] as [string, string]))} />
          <DateInput label="Day" value={day === null ? "" : iso(day)} emptyText="All days" clearable min={iso(1)} max={iso(last)} today={iso(c.today)}
            onChange={(v) => setDay(v ? isoToDay(v) : null)} />
          <SearchBox value={q} onChange={setQ} placeholder="Record or person" />
          {sub && <Field label="Subscription" float="fixed"><Button icon="x" onClick={() => setSub(null)}>{sub} · show all</Button></Field>}
          <span className="note grow" role="status">{rows.length.toLocaleString("en-GB")} rows</span>
        </div>
        {!rows.length ? <Empty title="Nothing in the Activity log for this filter" icon="doc">Change the event type, day or search.</Empty> : (
          <div className="tw"><table className="dt compact" data-activity>
            <thead><tr><th>When</th><th>Who</th><th>Event type</th><th>Record type</th><th>Record</th><th>Field</th><th>Old</th><th>New</th><th>Note</th></tr></thead>
            <tbody>{pg.rows.map((a, i) => (
              <tr key={i} data-detail={parseActionNote(a.note) ? "" : undefined}><td className="nw">{a.at}</td><td>{clamp(a.user)}</td><td className="nw"><b>{a.event}</b></td><td>{clamp(a.recordType)}</td><td className="nw">{a.record}</td><td>{clamp(a.field || "—")}</td><td>{clamp(a.old || "—")}</td><td className="wrap">{clamp(a.new || "—")}</td><td className="wrap"><Note text={a.note} /></td></tr>
            ))}</tbody>
          </table></div>
        )}
        <Pagination pager={pg} />
      </Card>
    </>
  );
}
