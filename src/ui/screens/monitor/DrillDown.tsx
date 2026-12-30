import { useMemo, useState } from "react";
import { liveSnapshots } from "../../../data";
import { ServiceLineDrill } from "./ServiceLineDrill";
import { hasLevel, levelScope } from "../../../domain/engine/alerts";
import { fmtDay, iso, isoToDay } from "../../../domain/calendar";
import { FIELD, RANK, unitLow, valName } from "../../../domain/constants";
import { cut, fieldValue, filterLines, level, pathText, rowStatus, sameScope, totals, type CutRow } from "../../../domain/engine/drill";
import { worse } from "../../../domain/engine/limits";
import { VT_LABEL, type ResolvedLine, type VT } from "../../../domain/engine/readModel";
import { avg, int, pct, sar, signed } from "../../../domain/format";
import type { ActionFigures, LimitStatus, Scope, ScopeField } from "../../../domain/types";
import { actionTypesFor } from "../act/ActionForms";
import { DateRangeInput } from "../../components/pickers";
import { useData } from "../../../state/AppStore";
import { Icon } from "../../icons";
import { Button, Card, Check, Chip, Empty, Field, IconAction, LevelChip, PageHead, SearchBox, Segmented } from "../../components/primitives";
import { KeyStrip, NoRule, NoSource } from "./common";
import { detailCut, detailTotals, filterDetails, roundingTolerance, type DetailCutRow, type DetailLine } from "../../../domain/engine/snapshots";

interface Row { r: CutRow; k: ScopeField; kid?: ScopeField; depth: number; id: string; scope: Scope; s: LimitStatus; red: number; amber: number; kids: number }
/** The row's figures, kept with an action chosen on it (names are added by the action form from the row's scope). */
const rowFigures = (patients: number | null, charge: number | null, average: number | null, overUnder: number | null): ActionFigures =>
  ({ businessUnit: "", specialty: "", doctor: "", diagnosis: "", serviceCode: "", service: "", patients, charge, average, overUnder });
const PLURAL: Record<string, [string, string]> = { doc: ["doctor", "doctors"], dx: ["diagnosis", "diagnoses"], spec: ["specialty", "specialties"] };

/** Drill-down: the service lines in the live app; else patient-level lines, or the details of the as-of DataDate on test snapshot data. */
export function DrillDown() {
  const c = useData();
  if (c.source !== "snapshot") return <PatientDrill />;
  // The service lines exist only in the live app.
  return liveSnapshots() ? <><PageHead title="Drill-down" /><ServiceLineDrill /></> : <SnapshotDrill />;
}

function PatientDrill() {
  const c = useData();
  const f = c.drill, g = c.sel.group, opd = g === "OPD_ER", nights = !opd, w = unitLow(g), cuts = c.perms.cuts;
  const view: ScopeField = cuts.includes(f.view) ? f.view : "spec";
  const vt = opd && f.vt ? f.vt : null, open = f.open || {};
  const levels = ({ spec: ["spec", "doc", "dx"], doc: ["doc", "dx"], dx: ["dx", "doc"], svc: ["svc"] } as Record<ScopeField, ScopeField[]>)[view].filter((k) => cuts.includes(k));
  const L = c.rule ? c.rule.limit : 0, min = c.data.setup.general.levelMin;
  const base = useMemo(() => filterLines(c.x, { from: f.from, to: f.to }, c.asof), [c.x, f.from, f.to, c.asof]);
  const lines = useMemo(() => (vt ? base.filter((l) => l.vt === vt) : base), [base, vt]);
  const all = useMemo(() => totals(base, L), [base, L]), tot = useMemo(() => totals(lines, L), [lines, L]);
  const q = f.q.trim().toLowerCase();
  const rows: Row[] = useMemo(() => {
    if (!c.rule) return [];
    const out: Row[] = [];
    const walk = (ls: ResolvedLine[], depth: number, scope: Scope, id: string) => {
      const k = levels[depth], kid = levels[depth + 1];
      let rs = cut(ls, k, L);
      if (vt) rs = rs.slice().sort((a, b) => b.charge - a.charge);
      if (depth === 0 && q) rs = rs.filter((r) => valName(r.v).toLowerCase().includes(q) || (kid && ls.some((l) => fieldValue(l, k) === r.v && valName(fieldValue(l, kid)).toLowerCase().includes(q))));
      rs.forEach((r) => {
        const me = id + "/" + k + ":" + r.v, mine = kid ? ls.filter((l) => fieldValue(l, k) === r.v) : [], sc = { ...scope, [k]: r.v };
        const st = kid && !vt ? cut(mine, kid, L).map((x) => rowStatus(x.charge, x.n, c.rule!, min)) : [];
        out.push({ r, k, kid, depth, id: me, scope: sc, s: rowStatus(r.charge, r.n, c.rule!, min), red: st.filter((x) => x === "red").length, amber: st.filter((x) => x === "amber").length, kids: st.length });
        if (kid && (open[me] || (q && depth === 0))) walk(mine, depth + 1, sc, me);
      });
    };
    walk(lines, 0, {}, "");
    return out;
  }, [lines, view, open, L, vt, c.rule, min, q, cuts.join()]);
  const head = <PageHead title="Drill-down" />;
  if (!c.rule || !c.m) return <>{head}<NoRule /></>;
  // The alert popup shows the row's month-to-date status as of the as-of day: the figures the alert engine uses, whatever days the table is filtered to.
  const alertOn = (x: Row, nm: string) => {
    const m = level(c.x, x.scope, c.asof, c.rule!, min);
    c.setSubscriptionDraft({ accountId: c.sel.accountId, buId: c.sel.buId, group: g, scope: x.scope, name: valName(x.r.v), path: nm, now: { status: m.status, avg: m.avg, limit: L, min, exact: true } });
  };
  const top = rows.filter((r) => r.depth === 0), sumC = top.reduce((a, r) => a + r.r.charge, 0);
  const hot = RANK[worse(c.m.status, c.m.projStatus)] > 0;
  const mine = (o: { accountId: string; buId: string; group: string }) => o.accountId === c.sel.accountId && (o.buId === c.sel.buId || o.buId === "All") && o.group === g;
  const acts = c.data.ops.actions.filter(mine);
  const canAct = (sc: Scope) => actionTypesFor(c.data.setup.actionTypes, sc).length > 0;
  // Level subscriptions (Settings › Alert subscriptions) that watch this rule.
  const wat = c.data.setup.subscriptions.filter((s) => s.active && s.type === "instant" && hasLevel(s) && (s.accountId === "All" || s.accountId === c.sel.accountId) && (s.buId === "All" || s.buId === c.sel.buId) && (s.group === "All" || s.group === g)).map((s) => ({ scope: levelScope(s) }));
  const [split, setSplitState] = useState(() => localStorage.getItem("ilc.drill.split") === "1");
  const setSplit = (on: boolean) => { localStorage.setItem("ilc.drill.split", on ? "1" : "0"); setSplitState(on); };
  const showSplit = opd && !vt && split;
  const vtCards: [VT | null, string, number, number][] = [[null, "All visits", all.N, all.C], ["E", VT_LABEL.E, all.byVt.E.n, all.byVt.E.c], ["F", VT_LABEL.F, all.byVt.F.n, all.byVt.F.c], ["R", VT_LABEL.R, all.byVt.R.n, all.byVt.R.c]];
  // Opening a level is a step Back can undo: Back returns to the parent level (for example the specialty above a doctor).
  const toggle = (x: Row) => { const id = x.id, o = { ...open }; if (o[id]) Object.keys(o).forEach((k) => k.indexOf(id) === 0 && delete o[k]); else { c.deepen(x.depth ? valName(x.scope[levels[x.depth - 1]] ?? "") : "Drill-down"); o[id] = 1; } c.setDrill({ open: o }); };
  return (
    <>
      {head}
      <KeyStrip />
      {opd && (
        <div className="vts" role="group" aria-label="Visit type">
          {vtCards.map(([k, l, n, ch]) => <button key={l} type="button" data-vt={k || "all"} aria-pressed={vt === k} onClick={() => c.setDrill({ vt: k })}><b>{l}</b><span className="vc">{sar(ch)}</span><small>{int(n)} patients · {all.C ? pct(ch / all.C) : "—"} of charge</small></button>)}
        </div>
      )}
      <Card>
        <div className="toolbar">
          <Field label="Start from" float="fixed"><Segmented label="Start from" value={view} onChange={(v) => c.setDrill({ view: v, open: {} })} options={cuts.map((k) => [k, FIELD[k]] as [ScopeField, string])} /></Field>
          <DateRangeInput label="Dates" from={iso(f.from || 1)} to={iso(Math.min(f.to || c.asof, c.asof))} min={iso(1)} max={iso(c.asof)} today={iso(c.today)}
            presets={[{ label: "Whole month to date", from: iso(1), to: iso(c.asof) }, { label: "Last 7 days", from: iso(Math.max(1, c.asof - 6)), to: iso(c.asof) }, { label: "Latest day", from: iso(c.asof), to: iso(c.asof) }]}
            onChange={(a, b) => { const x = isoToDay(a), y = isoToDay(b); c.setDrill({ from: x === 1 ? null : x, to: y === c.asof ? null : y }); }} />
          <SearchBox value={f.q} onChange={(v) => c.setDrill({ q: v })} placeholder={`Search ${levels.map((k) => FIELD[k].toLowerCase()).join(", ")}`} />
          <div className="grow" style={{ display: "flex", gap: 8 }}>
            {(f.from || f.to) && <Button onClick={() => c.setDrill({ from: null, to: null })}>Whole month to date</Button>}
            {Object.keys(open).length > 0 && <Button onClick={() => c.setDrill({ open: {} })}>Close all</Button>}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12, margin: "10px 0", flexWrap: "wrap" }}><p className="note" style={{ flex: "1 1 420px" }}>{vt ? `Charge for ${VT_LABEL[vt]} visits only. One limit covers OPD and ER together, so no status is shown here.` : "Open a row to see the level below it. Status compares the row's average with the limit. A row above the limit is a place to look, not a breach: the limit applies to the whole account."}</p>
          {opd && !vt && <label className="check" style={{ marginLeft: "auto" }}><input type="checkbox" role="switch" aria-label="Show split by visit type" checked={split} onChange={(e) => setSplit(e.target.checked)} />Show split by visit type (OPD examination, follow-up, ER)</label>}</div>
        {!rows.length ? <Empty title={q ? "No rows match the search" : "No charges for these days"} /> : (
          <div className={"tw sticky-first sticky-head sticky-foot" + (showSplit ? " split" : "")}><table className="dt" data-drill={view} data-split={showSplit ? "on" : "off"}><thead>
            {showSplit && <tr className="grp"><th colSpan={3}></th><th colSpan={2} className="gl">{VT_LABEL.E}</th><th colSpan={2} className="gl">{VT_LABEL.F}</th><th colSpan={2} className="gl">{VT_LABEL.R}</th><th colSpan={c.perms.createAction ? 4 : 3} className="gl">Total</th></tr>}
            <tr><th>{levels.map((k) => FIELD[k]).join(" › ")}</th>{!vt && <th>Status</th>}<th className="n">{nights ? "Patient-nights" : "Patients"}</th>{showSplit && <><th className="n gl">Patients</th><th className="n">Charge</th><th className="n gl">Patients</th><th className="n">Charge</th><th className="n gl">Patients</th><th className="n">Charge</th></>}<th className={"n" + (showSplit ? " gl" : "")}>Charge (SAR)</th><th className="n">Average</th>{!vt && <th className="n">Over / under (SAR)</th>}{c.perms.createAction && <th></th>}</tr>
          </thead>
            <tbody>{rows.map((x) => {
              const r = x.r, na = acts.filter((a) => sameScope(a.scope, x.scope)).length, nw = wat.filter((a) => sameScope(a.scope, x.scope)).length, miss = Object.values(x.scope).includes(""), nm = pathText(x.scope, valName) || valName(r.v);
              return (
                <tr key={x.id} className={"d" + x.depth} data-level={x.k} data-name={r.v}>
                  <td><div className="tn" style={{ paddingLeft: x.depth * 26 }}>
                    {x.kid ? <button type="button" className="tog" aria-expanded={!!open[x.id]} aria-label={(open[x.id] ? "Close " : "Open ") + valName(r.v)} onClick={() => toggle(x)}><Icon name={open[x.id] || (q && x.depth === 0) ? "chevronDown" : "chevronRight"} size={16} strokeWidth={2} /></button> : <span className="tog off" />}
                    <div><b>{valName(r.v)}</b>{x.kids > 0 && <small>{x.kids} {PLURAL[x.kid!][x.kids === 1 ? 0 : 1]}{x.red ? ` · ${x.red} above` : ""}{x.amber ? ` · ${x.amber} near` : ""}</small>}
                      {c.perms.screens.includes("patients") && (x.k === "spec" || x.k === "doc") &&
                        <button type="button" className="link" onClick={() => c.go("patients")?.set("origin", {
                          key: c.key, name: nm, filter: { scope: x.scope, from: f.from, to: f.to, vt }
                        })}>Patients</button>}
                      {(na > 0 || nw > 0) && <span className="marks">{na > 0 && <button type="button" className="chip brand sm" onClick={() => c.go("actions")}>{na} {na === 1 ? "action" : "actions"}</button>}{nw > 0 && <button type="button" className="chip brand sm" onClick={() => c.perms.editSetup ? c.go("subscriptions") : (c.setAlertTab("alerts"), c.go("alerts"))}>Subscription on</button>}</span>}
                    </div></div></td>
                  {!vt && <td><LevelChip s={x.s} nights={nights} /></td>}
                  <td className="n">{int(r.n)}</td>
                  {showSplit && <><td className="n gl">{int(r.byVt.E.n)}</td><td className="n">{int(r.byVt.E.c)}</td><td className="n gl">{int(r.byVt.F.n)}</td><td className="n">{int(r.byVt.F.c)}</td><td className="n gl">{int(r.byVt.R.n)}</td><td className="n">{int(r.byVt.R.c)}</td></>}
                  <td className={"n" + (showSplit ? " gl" : "")}><b>{int(r.charge)}</b></td><td className="n">{avg(r.avg)}</td>
                  {!vt && <td className={"n " + (r.contribution > 0 ? "t-red" : "")}><b>{signed(r.contribution)}</b></td>}
                  {c.perms.createAction && <td><div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                    <IconAction icon="plus" label={"Create action for " + nm} tip={miss ? "The value is missing in the feed" : !canAct(x.scope) ? "No action type allows this level" : "Add an action for this row"} disabled={miss || !canAct(x.scope)} onClick={() => c.setActionDraft({ scope: x.scope, level: true, direction: vt ? "" : r.contribution > 0 && hot ? "Decrease" : "", figures: rowFigures(r.n, r.charge, r.avg, vt ? null : r.contribution) })}>Action</IconAction>
                    {c.perms.editSetup && <IconAction icon="bell" label={"Subscribe to alerts for " + nm} tip={miss ? "The value is missing in the feed" : "Put an alert on this row"} disabled={miss} onClick={() => alertOn(x, nm)}>Alert</IconAction>}
                  </div></td>}
                </tr>
              );
            })}</tbody>
            <tfoot><tr><td>Total</td>{!vt && <td></td>}<td className="n">{int(tot.N)}</td>{showSplit && <><td className="n gl">{int(tot.byVt.E.n)}</td><td className="n">{int(tot.byVt.E.c)}</td><td className="n gl">{int(tot.byVt.F.n)}</td><td className="n">{int(tot.byVt.F.c)}</td><td className="n gl">{int(tot.byVt.R.n)}</td><td className="n">{int(tot.byVt.R.c)}</td></>}<td className={"n" + (showSplit ? " gl" : "")}>{int(tot.C)}</td><td className="n">{avg(tot.avg)}</td>{!vt && <td className="n">{signed(tot.contribution)}</td>}{c.perms.createAction && <td></td>}</tr></tfoot>
          </table></div>
        )}
        <div className="recon">
          {!q && !(Math.round(sumC) === Math.round(tot.C) && (!opd || Math.round(tot.byVt.E.c + tot.byVt.F.c + tot.byVt.R.c) === Math.round(tot.C))) && <Check ok={false}>the rows add up to the total charge</Check>}
          {opd && !vt && <span><Chip tone="brand" sm>Counted once</Chip> {int(tot.bothOpdEr)} patients visited both OPD and ER in these days. Each counts once in the total of {int(tot.N)} unique patients, so the visit-type columns add up to more than the total.</span>}
          <span className="note">Patients can add up to more than the total, because one patient can appear in several rows. {!vt && `A row needs at least ${min} ${w} to get a status.`}</span>
        </div>
      </Card>
    </>
  );
}

interface SRow { r: DetailCutRow; k: ScopeField; kid?: ScopeField; depth: number; id: string; scope: Scope; s: LimitStatus; kids: number }
const SNAP_PLURAL: Record<string, [string, string]> = { doc: ["doctor", "doctors"], svc: ["service", "services"] };

/**
 * Drill-down on the SQL snapshot details (one DataDate). Charge adds up at every level. Patients (patient-nights for INP and
 * ICU), average, status and over / under are exact for a row that is one source row (one doctor and service in one medical
 * department), and for a whole doctor or specialty, whose rows carry its exact count. Otherwise adding the rows would count
 * a patient once per row, so those cells stay empty.
 */
function SnapshotDrill() {
  const c = useData();
  const f = c.drill, g = c.sel.group, opd = g === "OPD_ER", icu = g === "ICU", nights = !opd, cuts = c.perms.cuts;
  const view: ScopeField = cuts.includes(f.view) ? f.view : "spec";
  // The Department switch narrows the rows of a limit made of two source departments: OPD / ER, or ICU / CCU.
  const switchVt: VT[] = opd ? ["E", "R"] : icu ? ["C", "U"] : [];
  const vt = f.vt && switchVt.includes(f.vt) ? f.vt : null, open = f.open || {};
  const levels = ({ spec: ["spec", "doc", "svc"], doc: ["doc", "svc"], svc: ["svc"], dx: ["svc"] } as Record<ScopeField, ScopeField[]>)[view].filter((k) => cuts.includes(k));
  const L = c.rule ? c.rule.limit : 0, min = c.data.setup.general.levelMin;
  const all = c.detail.lines;
  const lines = useMemo(() => filterDetails(all, {}, vt), [all, vt]);
  const tot = useMemo(() => detailTotals(all), [all]);
  const q = f.q.trim().toLowerCase();
  const fieldOf = (l: DetailLine, k: ScopeField) => (k === "spec" ? l.spec : k === "doc" ? l.doc : l.svc);
  const rows: SRow[] = useMemo(() => {
    if (!c.rule) return [];
    const out: SRow[] = [];
    const walk = (ls: DetailLine[], depth: number, scope: Scope, id: string) => {
      const k = levels[depth], kid = levels[depth + 1];
      let rs = detailCut(ls, k, L, all);
      if (depth === 0 && q) rs = rs.filter((r) => valName(r.v).toLowerCase().includes(q) || (kid && ls.some((l) => fieldOf(l, k) === r.v && valName(fieldOf(l, kid)).toLowerCase().includes(q))));
      rs.forEach((r) => {
        const me = id + "/" + k + ":" + r.v, mine = kid ? ls.filter((l) => fieldOf(l, k) === r.v) : [], sc = { ...scope, [k]: r.v };
        const kids = kid ? new Set(mine.map((l) => fieldOf(l, kid))).size : 0;
        out.push({ r, k, kid, depth, id: me, scope: sc, s: r.exact ? rowStatus(r.charge, r.n, c.rule!, min) : "nodata", kids });
        if (kid && (open[me] || (q && depth === 0))) walk(mine, depth + 1, sc, me);
      });
    };
    walk(lines, 0, {}, "");
    return out;
  }, [lines, view, open, L, c.rule, min, q, cuts.join()]);
  const head = <PageHead title="Drill-down" />;
  // The switch stays when the summary tables have nothing, so the service lines can still be opened.
  if (c.noSource(g)) return <>{head}<NoSource /></>;
  if (!c.rule || !c.m) return <>{head}<NoRule /></>;
  const hot = RANK[worse(c.m.status, c.m.projStatus)] > 0;
  const mine = (o: { accountId: string; buId: string; group: string }) => o.accountId === c.sel.accountId && (o.buId === c.sel.buId || o.buId === "All") && o.group === g;
  const acts = c.data.ops.actions.filter(mine);
  const canAct = (sc: Scope) => actionTypesFor(c.data.setup.actionTypes, sc).length > 0;
  const wat = c.data.setup.subscriptions.filter((s) => s.active && s.type === "instant" && hasLevel(s) && (s.accountId === "All" || s.accountId === c.sel.accountId) && (s.buId === "All" || s.buId === c.sel.buId) && (s.group === "All" || s.group === g)).map((s) => ({ scope: levelScope(s) }));
  // A status exists only for a row that is one SQL row; above that the popup says so instead of showing a figure.
  const alertOn = (x: SRow, nm: string) => c.setSubscriptionDraft({ accountId: c.sel.accountId, buId: c.sel.buId, group: g, scope: x.scope, name: valName(x.r.v), path: nm, now: { status: x.s, avg: x.r.exact ? x.r.avg : null, limit: L, min, exact: x.r.exact } });
  const toggle = (x: SRow) => { const id = x.id, o = { ...open }; if (o[id]) Object.keys(o).forEach((k) => k.indexOf(id) === 0 && delete o[k]); else { c.deepen(x.depth ? valName(x.scope[levels[x.depth - 1]] ?? "") : "Drill-down"); o[id] = 1; } c.setDrill({ open: o }); };
  const top = rows.filter((r) => r.depth === 0), sumC = top.reduce((a, r) => a + r.r.charge, 0), shown = lines.reduce((a, l) => a + l.charge, 0);
  const vtName = vt === "R" ? "ER" : vt === "U" ? "CCU" : vt === "C" ? "ICU" : "Outpatient";
  const sameDay = c.detail.date === iso(c.asof);
  const dateText = c.detail.date ? fmtDay(isoToDay(c.detail.date)) : "";
  return (
    <>
      {head}
      <KeyStrip />
      {/* Hidden when there is nothing to say, so it adds no gap of its own. */}
      <p className="note" data-snapshot-date={c.detail.date || ""} hidden={!c.detail.loading && !c.detail.error && !!c.detail.date && sameDay} style={{ margin: 0 }}>
        {c.detail.loading ? "Loading the details…" : c.detail.error ? <span className="t-red">The details could not be loaded: {c.detail.error}</span>
          : !c.detail.date ? "There is no snapshot on or before this day."
          : sameDay ? null : <>No snapshot on {fmtDay(c.asof)}: showing the latest one, <b>{dateText}</b>.</>}
      </p>
      <Card>
        <div className="toolbar">
          <Field label="Start from" float="fixed"><Segmented label="Start from" value={view} onChange={(v) => c.setDrill({ view: v, open: {} })} options={cuts.map((k) => [k, FIELD[k]] as [ScopeField, string])} /></Field>
          {/* One limit covers OPD and ER together: this only narrows the rows below (the Charge card above shows the split). */}
          {opd && <Field label="Department" float="fixed"><Segmented label="Department" value={(vt || "all") as "all" | "E" | "R"} onChange={(v) => c.setDrill({ vt: v === "all" ? null : v })} options={[["all", "All"], ["E", "Outpatient"], ["R", "ER"]]} /></Field>}
          {/* The ICU limit covers ICU and CCU together, like OPD and ER: this only narrows the rows below. */}
          {icu && <Field label="Department" float="fixed"><Segmented label="Department" value={(vt || "all") as "all" | "C" | "U"} onChange={(v) => c.setDrill({ vt: v === "all" ? null : v })} options={[["all", "All"], ["C", "ICU"], ["U", "CCU"]]} /></Field>}
          <SearchBox value={f.q} onChange={(v) => c.setDrill({ q: v })} placeholder={`Search ${levels.map((k) => FIELD[k].toLowerCase()).join(", ")}`} />
          <div className="grow" style={{ display: "flex", gap: 8, alignItems: "center" }}>{Object.keys(open).length > 0 && <Button onClick={() => c.setDrill({ open: {} })}>Close all</Button>}
          </div>
        </div>
        {c.detail.loading ? <Empty title="Loading the details…" />
          : c.detail.error ? <Empty title="The details could not be loaded" icon="alert">{c.detail.error}<div style={{ marginTop: 10 }}><Button kind="primary" onClick={c.detail.retry}>Try again</Button></div></Empty>
          : !rows.length ? <Empty title={q ? "No rows match the search" : "No detail rows for this limit on this date"} /> : (
          <div className="tw sticky-first sticky-head sticky-foot"><table className="dt" data-drill={view} data-source="snapshot"><thead>
            <tr><th>{levels.map((k) => FIELD[k]).join(" › ")}</th><th>Status</th><th className="n">{nights ? "Patient-nights" : "Patients"}</th><th className="n">Charge (SAR)</th><th className="n">Share</th><th className="n">Average</th><th className="n">Over / under (SAR)</th>{c.perms.createAction && <th></th>}</tr>
          </thead>
            <tbody>{rows.map((x) => {
              const r = x.r, na = acts.filter((a) => sameScope(a.scope, x.scope)).length, nw = wat.filter((a) => sameScope(a.scope, x.scope)).length, miss = Object.values(x.scope).includes(""), nm = pathText(x.scope, valName) || valName(r.v);
              return (
                <tr key={x.id} className={"d" + x.depth} data-level={x.k} data-name={r.v} data-exact={r.exact ? "1" : "0"}>
                  <td><div className="tn" style={{ paddingLeft: x.depth * 26 }}>
                    {x.kid ? <button type="button" className="tog" aria-expanded={!!open[x.id]} aria-label={(open[x.id] ? "Close " : "Open ") + valName(r.v)} onClick={() => toggle(x)}><Icon name={open[x.id] || (q && x.depth === 0) ? "chevronDown" : "chevronRight"} size={16} strokeWidth={2} /></button> : <span className="tog off" />}
                    <div><b>{valName(r.v)}</b>{x.kids > 0 && <small>{x.kids} {SNAP_PLURAL[x.kid!]?.[x.kids === 1 ? 0 : 1] || "rows"} · {int(r.rows)} rows</small>}
                      {(na > 0 || nw > 0) && <span className="marks">{na > 0 && <button type="button" className="chip brand sm" onClick={() => c.go("actions")}>{na} {na === 1 ? "action" : "actions"}</button>}{nw > 0 && <button type="button" className="chip brand sm" onClick={() => c.perms.editSetup ? c.go("subscriptions") : (c.setAlertTab("alerts"), c.go("alerts"))}>Subscription on</button>}</span>}
                    </div></div></td>
                  <td>{r.exact ? <LevelChip s={x.s} nights={nights} /> : <span className="note">—</span>}</td>
                  <td className="n">{r.exact ? int(r.n) : <span className="note" title={`Not shown: one ${nights ? "patient-night" : "patient"} can be in several of these rows, or the exact count was not loaded for them`}>—</span>}</td>
                  <td className="n"><b>{int(r.charge)}</b></td>
                  <td className="n">{shown ? pct(r.charge / shown) : "—"}</td>
                  <td className="n">{r.exact ? avg(r.avg) : "—"}</td>
                  <td className={"n " + (r.contribution != null && r.contribution > 0 ? "t-red" : "")}>{r.contribution == null ? "—" : <b>{signed(r.contribution)}</b>}</td>
                  {c.perms.createAction && <td><div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                    <IconAction icon="plus" label={"Create action for " + nm} tip={miss ? "The value is missing in the source" : !canAct(x.scope) ? "No action type allows this level" : "Add an action for this row"} disabled={miss || !canAct(x.scope)} onClick={() => c.setActionDraft({ scope: x.scope, level: true, direction: r.contribution != null && r.contribution > 0 && hot ? "Decrease" : "", figures: rowFigures(r.exact ? r.n : null, r.charge, r.exact ? r.avg : null, r.contribution ?? null) })}>Action</IconAction>
                    {c.perms.editSetup && <IconAction icon="bell" label={"Subscribe to alerts for " + nm} tip={miss ? "The value is missing in the source" : !r.exact ? "No alert here yet: this row has no exact average (one patient can be in several of its rows, or the exact count was not loaded for it). Put the alert on a doctor, a specialty or a service that has one." : "Put an alert on this row"} disabled={miss || !r.exact} onClick={() => alertOn(x, nm)}>Alert</IconAction>}
                  </div></td>}
                </tr>
              );
            })}</tbody>
            <tfoot><tr><td>Total{vt ? ` · ${vtName}` : ""}</td><td></td><td className="n">{!vt && sameDay ? int(c.m.N) : "—"}</td><td className="n">{int(shown)}</td><td className="n">{shown ? "100%" : "—"}</td><td className="n">{!vt && sameDay ? avg(c.m.avg) : "—"}</td><td className="n">{!vt && sameDay ? signed(c.m.C - L * c.m.N) : "—"}</td>{c.perms.createAction && <td></td>}</tr></tfoot>
          </table></div>
        )}
        <div className="recon">
          {!q && rows.length > 0 && Math.round(sumC) !== Math.round(shown) && <Check ok={false}>the rows add up to the total charge of the details</Check>}
          {!vt && sameDay && c.detail.lines.length > 0 && (() => { const gap = tot.charge - c.m.C, fits = Math.abs(gap) <= roundingTolerance(c.detail.lines.length); return fits ? null : <Check ok={false}>the details add up to the summary charge ({sar(c.m.C)}){Math.abs(gap) < 1 ? "" : fits ? `, within rounding: the details give ${sar(tot.charge)}` : `: the details give ${sar(tot.charge)}`}</Check>; })()}
          <span className="note">A row needs at least {min} patients to get a status.</span>
        </div>
      </Card>
    </>
  );
}
