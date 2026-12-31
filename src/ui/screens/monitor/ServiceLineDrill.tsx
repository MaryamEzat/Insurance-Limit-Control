import { useEffect, useMemo, useState, type ReactNode } from "react";
import { loadExclusions, type ExclusionCode } from "../../../data/dataverse/exclusionsDataverse";
import { loadServiceLines } from "../../../data/dataverse/serviceLinesDataverse";
import { loadPluginTargets, type PluginTargets } from "../../../data/dataverse/targetsDataverse";
import { fmtDay, fmtISO, iso } from "../../../domain/calendar";
import { pathText, rowStatus, sameScope } from "../../../domain/engine/drill";
import { RANK, registerValueNames, valName } from "../../../domain/constants";
import { serviceValue } from "../../../domain/engine/snapshots";
import { worse } from "../../../domain/engine/limits";
import type { Scope } from "../../../domain/types";
import { actionTypesFor } from "../act/ActionForms";
import { exclude, inScope, lineCut, lineTotals, splitInpatient, type InpatientLine, type LineLevel, type ServiceLine } from "../../../domain/engine/serviceLines";
import { avg, int, sar, signed } from "../../../domain/format";
import { useData } from "../../../state/AppStore";
import { Icon } from "../../icons";
import { Button, Card, Empty, Field, IconAction, Kpi, LevelChip, SearchBox, Segmented, StatusChip, TONE_OF } from "../../components/primitives";

const NAMES: Record<LineLevel, string> = { spec: "Specialty", doc: "Doctor", svc: "Service" };

/** A variance as "per patient | total". The total is the figure of the column; per patient is the same total ÷ the patients (or nights). */
const Var = ({ total, count }: { total: number | null; count: number }) => {
  if (total == null) return <>—</>;
  const per = count ? total / count : null;
  return <span style={{ whiteSpace: "nowrap", color: total > 0.5 ? "var(--bad)" : total < -0.5 ? "var(--ok)" : undefined }}>{(per != null && per > 0.005 ? "+" : "") + avg(per)}<span className="t-muted" style={{ margin: "0 8px" }}>|</span><b style={{ color: "inherit" }}>{signed(total)}</b></span>;
};
const varTone = (v: number | null) => "n " + (v != null && v > 0 ? "t-red" : v != null && v < 0 ? "t-green" : "");
const VarHead = ({ children, night }: { children: string; night?: boolean }) => <th className="n">{children}<div className="note" style={{ fontWeight: 400 }}>per {night ? "night" : "patient"} | total</div></th>;

/** Drill-down on the service lines: month to the as-of day, specialty › doctor › service. */
export function ServiceLineDrill() {
  const c = useData();
  const from = iso(1), to = iso(c.asof);
  const group = c.sel.group, inpatient = group !== "OPD_ER";
  // The lines the app read once when it opened (live app); they are only read here when the app has none.
  const shared = c.serviceLines;
  const [own, setData] = useState<{ lines: InpatientLine[]; loading: boolean; error: string }>({ lines: [], loading: true, error: "" });
  const read = useMemo(() => (shared ? { lines: (inpatient ? shared.set.inp : shared.set.opd).filter((l) => l.at.slice(0, 10) <= to), loading: false, error: "" } : own), [shared, inpatient, to, own]);
  // Only the lines of the chosen account and business unit.
  const data = useMemo(() => ({ ...read, lines: inScope(read.lines, c.sel.accountId, c.sel.buId) }), [read, c.sel.accountId, c.sel.buId]);
  useEffect(() => {
    if (shared) registerValueNames(shared.set.opd.concat(shared.set.inp).filter((l) => l.svcId).map((l) => [serviceValue(l.svcId!), l.svc] as [string, string]));
  }, [shared]);
  const [tries, setTries] = useState(0);
  const [start, setStart] = useState<LineLevel>("spec");
  const [dept, setDept] = useState<"all" | "opd" | "er">("all");
  // A specialty picked on another screen (Drivers, Limit status) arrives already opened.
  const [open, setOpen] = useState<Record<string, true>>(() => Object.fromEntries(Object.keys(c.drill.open || {}).map((k) => [k, true as const])));
  const [q, setQ] = useState("");
  // One search box: digits (with or without a letter prefix, like ABC-123) are a patient code, other text is a name.
  // Patient codes are only for the roles that may see the patients.
  const byPatient = c.perms.screens.includes("patients");
  const patient = byPatient && /^([a-z]+-)?\d+$/i.test(q.trim()) ? q.trim().toLowerCase() : "";

  useEffect(() => {
    let live = true;
    if (shared) return;
    setData({ lines: [], loading: true, error: "" });
    loadServiceLines(from, to, inpatient).then(
      (lines) => {
        if (!live) return;
        // An action keeps the service by its id; this gives the id its name on the screen.
        registerValueNames(lines.filter((l) => l.svcId).map((l) => [serviceValue(l.svcId!), l.svc] as [string, string]));
        setData({ lines, loading: false, error: "" });
      },
      (e) => live && setData({ lines: [], loading: false, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => { live = false; };
  }, [from, to, inpatient, tries, shared]);

  // The targets the server plugin saved (ilc_target).
  const [plugin, setPlugin] = useState<{ saved: PluginTargets | null; loading: boolean; error: string }>({ saved: null, loading: true, error: "" });
  useEffect(() => {
    let live = true;
    if (inpatient) return;
    setPlugin({ saved: null, loading: true, error: "" });
    loadPluginTargets().then(
      (saved) => live && setPlugin({ saved, loading: false, error: "" }),
      (e) => live && setPlugin({ saved: null, loading: false, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => { live = false; };
  }, [inpatient, tries]);

  // The excluded codes are read each time the view opens. No figures until they are known.
  // With the shared lines, the codes read with them, so these figures and Limit status use the same exclusions.
  const [ownCodes, setCodes] = useState<{ rows: ExclusionCode[]; loading: boolean; error: string }>({ rows: [], loading: true, error: "" });
  const codes = useMemo(() => (shared ? { rows: shared.codes, loading: false, error: "" } : ownCodes), [shared, ownCodes]);
  useEffect(() => {
    let live = true;
    if (shared) return;
    setCodes({ rows: [], loading: true, error: "" });
    loadExclusions().then(
      (rows) => live && setCodes({ rows, loading: false, error: "" }),
      (e) => live && setCodes({ rows: [], loading: false, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => { live = false; };
  }, [tries, shared]);
  const excluded = useMemo(() => new Set(codes.rows.filter((x) => !x.deactivated && x.accountId === c.sel.accountId && x.group === (inpatient ? "INP_ICU" : "OPD_ER")).map((x) => x.code.toLowerCase())), [codes.rows, c.sel.accountId, inpatient]);
  const current = useMemo(() => exclude(data.lines, excluded), [data.lines, excluded]);

  // The doctor-level view is only for the roles that may see it.
  const levels = (["spec", "doc", "svc"] as LineLevel[]).filter((k) => c.perms.cuts.includes(k));
  const path = levels.slice(Math.max(0, levels.indexOf(start)));
  const split = useMemo(() => (inpatient ? splitInpatient(current) : null), [current, inpatient]);
  const inView: ServiceLine[] = useMemo(() => (split ? split[group === "ICU" ? "ICU" : "INP"].lines : dept === "all" ? current : current.filter((l) => l.er === (dept === "er"))), [split, group, current, dept]);
  // Filtered after the split, so the patient filter never changes which night a line belongs to.
  const lines = useMemo(() => (patient ? inView.filter((l) => l.patient.toLowerCase().includes(patient)) : inView), [inView, patient]);
  const total = useMemo(() => lineTotals(lines, inpatient), [lines, inpatient]);
  const limit = c.rule?.limit ?? null, min = c.data.setup.general.levelMin;
  const find = patient ? "" : q.trim().toLowerCase();
  // The plugin saves one set: its data day, OPD and ER together, under the newest limit rule. Any other view has no target.
  const pluginFits = useMemo(() => {
    const rule = c.rule, saved = plugin.saved;
    if (inpatient || !rule || !saved?.count || saved.day !== to) return false;
    const newest = c.data.setup.rules.every((r) => r.id === rule.id || r.status !== "Active" || r.group !== rule.group || r.from > to || (!!r.to && r.to < to) || r.from < rule.from);
    return newest && inScope(read.lines, rule.accountId, rule.buId).length === data.lines.length;
  }, [plugin.saved, inpatient, c.rule, c.data.setup.rules, to, read.lines, data.lines]);
  /** The share of the limit total that belongs to a row, or null when the row has no target (a service). */
  const shareOf = (spec: string | undefined, doc: string | undefined) => {
    // A target is for all the patients of a row, so it cannot be compared with the filtered ones.
    if (patient || !pluginFits) return null;
    const saved = plugin.saved!;
    if (spec === undefined) {
      const depts = (["OPD", "ER"] as const).filter((d) => dept === "all" || d === dept.toUpperCase()).map((d) => saved.amount("Department", d, d)).filter((v): v is number => v != null);
      return depts.length ? depts.reduce((t, v) => t + v, 0) : null;
    }
    // Specialties and doctors are saved for OPD and ER together only.
    if (dept !== "all") return null;
    return doc === undefined ? saved.amount("Specialty", spec, spec) : saved.amount("Doctor", spec, doc);
  };

  const targetNote = plugin.loading ? "Loading the targets…"
    : plugin.error ? "The targets could not be read: " + plugin.error
    : !plugin.saved?.count ? "No targets: the server plugin has saved none yet."
    : plugin.saved.day !== to ? `No targets for this day: they are saved for ${fmtISO(plugin.saved.day)} only.`
    : !pluginFits ? "No targets for this account and business unit: they are saved for the newest limit rule only."
    : dept !== "all" ? `Target: saved by the server plugin for ${fmtDay(c.asof)}. For one department only the total has a target.`
    : `Target: saved by the server plugin for ${fmtDay(c.asof)}.`;

  const acts = c.data.ops.actions.filter((a) => a.accountId === c.sel.accountId && (a.buId === c.sel.buId || a.buId === "All") && a.group === group);
  const hot = !!c.m && RANK[worse(c.m.status, c.m.projStatus)] > 0;

  const rows: ReactNode[] = [];
  // The search looks at every level: a row stays when it, or a row under it, matches.
  const hit = (v: string) => v.toLowerCase().includes(find);
  const under = (ls: ServiceLine[], depth: number) => ls.some((l) => path.slice(depth).some((k) => (k !== "svc" || !l.excluded) && hit(l[k])));
  const walk = (ls: ServiceLine[], depth: number, parent: string, above: Scope, matched = false) => {
    const k = path[depth], kid = path[depth + 1];
    lineCut(k === "svc" ? ls.filter((l) => !l.excluded) : ls, k, inpatient)
      .filter((r) => !find || matched || hit(r.value) || under(r.lines, depth + 1))
      .forEach((r) => {
        const id = parent + "/" + k + ":" + r.value, name = r.value || "Unknown";
        // INP and ICU limits are per patient-night. A service row is compared too, over the nights it was charged on.
        const count = inpatient ? r.nights : r.patients, judged = count > 0;
        const over = !judged || limit == null ? null : r.charge - limit * count;
        const svcId = k === "svc" ? r.lines[0].svcId : "";
        const scope: Scope = { ...above, [k]: svcId ? serviceValue(svcId) : r.value };
        const nm = pathText(scope, valName) || name;
        const na = acts.filter((a) => sameScope(a.scope, scope)).length;
        const share = inpatient || k === "svc" ? null : shareOf(scope.spec, scope.doc);
        const target = share != null && r.patients ? share / r.patients : null, gap = share == null ? null : r.charge - share;
        const miss = Object.values(scope).includes(""), allowed = actionTypesFor(c.data.setup.actionTypes, scope).length > 0;
        // A subscription keeps the doctor by number when it is known (the daily flow looks for it), else by name.
        const docKey = scope.doc ? c.doctorKeyOf(scope.doc) || scope.doc : "";
        const alertTip = patient ? "Clear the patient code to add an alert" : miss ? "The value is missing in the source" : k === "svc" && !svcId ? "The service number is not known" : !c.rule ? "No limit rule on this day" : "";
        const alertOn = () => {
          const to = scope.doc ? { ...scope, doc: docKey } : scope;
          c.setSubscriptionDraft({ accountId: c.sel.accountId, buId: c.sel.buId, group, scope: to, name, path: pathText(to, valName) || name, now: { status: c.rule && judged ? rowStatus(r.charge, count, c.rule, min) : "nodata", avg: r.average, limit: limit ?? 0, min, exact: true } });
        };
        rows.push(
          <tr key={id} className={"d" + depth} data-level={k} data-name={r.value}>
            <td><div className="tn" style={{ paddingLeft: depth * 26 }}>
              {kid ? <button type="button" className="tog" aria-expanded={!!open[id] || (!!find && !matched && !hit(r.value))} aria-label={(open[id] ? "Close " : "Open ") + name} onClick={() => setOpen((o) => { const n = { ...o }; if (n[id]) delete n[id]; else n[id] = true; return n; })}><Icon name={open[id] ? "chevronDown" : "chevronRight"} size={16} strokeWidth={2} /></button> : <span className="tog off" />}
              <div><b>{name}</b>{na > 0 && <span className="marks"><button type="button" className="chip brand sm" onClick={() => c.go("actions")}>{na} {na === 1 ? "action" : "actions"}</button></span>}</div>
            </div></td>
            <td>{c.rule && judged ? <LevelChip s={rowStatus(r.charge, count, c.rule, min)} nights={inpatient} /> : <span className="note">—</span>}</td>
            <td className="n">{int(count)}</td>
            <td className="n"><b>{int(r.charge)}</b></td>
            {!inpatient && <td className="n">{target == null ? "—" : avg(target)}</td>}
            <td className="n">{avg(r.average)}</td>
            {!inpatient && <td className={varTone(gap)}><Var total={gap} count={r.patients} /></td>}
            <td className={varTone(over)}><Var total={over} count={count} /></td>
            {(c.perms.createAction || c.perms.editSetup) && <td><div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
              {c.perms.createAction && <IconAction icon="plus" label={"Create action for " + nm} tip={patient ? "Clear the patient code to add an action" : miss ? "The value is missing in the source" : !allowed ? "No action type allows this level" : "Add an action for this row"} disabled={miss || !allowed || !!patient} onClick={() => c.setActionDraft({ scope, level: true, direction: over != null && over > 0 && hot ? "Decrease" : "", figures: { businessUnit: "", specialty: "", doctor: "", diagnosis: "", serviceCode: "", service: "", patients: r.patients, charge: r.charge, average: r.average, overUnder: over } })}>Action</IconAction>}
              {c.perms.editSetup && <IconAction icon="bell" label={"Subscribe to alerts for " + nm} tip={alertTip || "Put an alert on this row"} disabled={!!alertTip} onClick={alertOn}>Alert</IconAction>}
            </div></td>}
          </tr>,
        );
        // A match further down opens its parents.
        if (kid && (open[id] || (find && !matched && !hit(r.value)))) walk(r.lines, depth + 1, id, scope, matched || (!!find && hit(r.value)));
      });
  };
  if (path.length) walk(lines, 0, "", {});
  // Total target: all the targets in SAR together, per patient (each patient counted once).
  const totalShare = inpatient ? null : shareOf(undefined, undefined);
  const totalTarget = totalShare != null && total.patients ? totalShare / total.patients : null, totalGap = totalShare == null ? null : total.charge - totalShare;

  // The key figures of the rows below: the same total as the Total row, and they follow the Department switch.
  const count = inpatient ? total.nights : total.patients;
  const ceiling = limit == null ? null : limit * count, gapAll = ceiling == null ? null : total.charge - ceiling;
  const status = c.rule && count ? rowStatus(total.charge, count, c.rule, c.rule.min) : null;
  const erCharge = lines.filter((l) => l.er).reduce((t, l) => t + l.charge, 0);
  const deptWord = inpatient ? (group === "ICU" ? "ICU" : "INP") : dept === "opd" ? "Outpatient" : dept === "er" ? "ER" : "OPD + ER";
  const loss = gapAll != null && gapAll > 0;
  const cards = !data.loading && !codes.loading && !data.error && !codes.error && limit != null && (
    <div className="kpis">
      <Kpi label={inpatient ? "Average per patient-night" : "Average per unique patient"} value={avg(total.average)} tone={!status || TONE_OF[status] === "muted" ? "muted" : (TONE_OF[status] as "ok")} icon="gauge" sub={`Limit ${avg(limit)}${totalTarget != null ? " · Target " + avg(totalTarget) : ""}`} extra={status && <StatusChip s={status} sm />} />
      <Kpi label={inpatient ? "Patient-nights" : "Unique patients"} value={int(count)} icon={inpatient ? "bed" : "users"} sub={inpatient ? deptWord + ", from the Accommodation lines" : deptWord + ", counted once"} />
      <Kpi label="Charge" value={sar(total.charge)} icon="coins" sub={!inpatient && dept === "all" ? `OPD ${int(total.charge - erCharge)} + ER ${int(erCharge)}` : deptWord + ", company share"} />
      <Kpi label="Limit total" value={sar(ceiling)} icon="target" sub={`${int(count)} × ${avg(limit)}`} />
      <Kpi label={loss ? "Loss to date" : "Room left"} value={sar(gapAll == null ? null : Math.abs(gapAll))} tone={loss ? "bad" : "ok"} icon={loss ? "alert" : "checkCircle"} sub={loss ? "Not claimable" : undefined} />
    </div>
  );

  return (
    <>
    {cards}
    <Card>
      <div className="toolbar">
        <Field label="Start from" float="fixed"><Segmented label="Start from" value={start} onChange={(v) => { setStart(v as LineLevel); setOpen({}); }} options={levels.map((k) => [k, NAMES[k]] as [LineLevel, string])} /></Field>
        {!inpatient && <Field label="Department" float="fixed"><Segmented label="Department" value={dept} onChange={(v) => setDept(v as "all" | "opd" | "er")} options={[["all", "All"], ["opd", "Outpatient"], ["er", "ER"]]} /></Field>}
        <SearchBox value={q} onChange={setQ} placeholder={`Search ${path.map((k) => NAMES[k].toLowerCase()).join(", ")}${byPatient ? " or patient code" : ""}`} />
      </div>
      <p className="note" style={{ margin: "10px 0" }}>
        Calculated from the service lines, {fmtDay(1)} to {fmtDay(c.asof)}. Charge is the company share. Services on the exclusion list are not counted or listed. Unbilled lines are not separated yet.
        {patient && ` Showing only patient codes that contain "${q.trim()}".${inpatient ? "" : " Targets are hidden while this filter is on."}`}
        {!inpatient && !patient && " " + targetNote}
        {inpatient && " ICU includes CCU, PICU, NICU and IMCU. Nights are counted from the Accommodation lines."}
      </p>
      {data.loading || codes.loading ? <Empty title="Loading the service lines…" />
        : codes.error ? <Empty title="The excluded codes could not be loaded" icon="alert">{codes.error}<div style={{ marginTop: 10 }}><Button kind="primary" onClick={() => setTries((n) => n + 1)}>Try again</Button></div></Empty>
        : data.error ? <Empty title="The service lines could not be loaded" icon="alert">{data.error}<div style={{ marginTop: 10 }}><Button kind="primary" onClick={() => setTries((n) => n + 1)}>Try again</Button></div></Empty>
        : !rows.length ? <Empty title={patient && !lines.length ? "No service lines for this patient code" : find ? "No rows match the search" : "No service lines for these days"} /> : (
          <div className={"tw sticky-first sticky-head sticky-foot" + (c.perms.createAction || c.perms.editSetup ? " sticky-last" : "")}><table className="dt" data-source="lines">
            <thead><tr><th>{path.map((k) => NAMES[k]).join(" › ")}</th><th>Status</th><th className="n">{inpatient ? "Patient-nights" : "Patients"}</th><th className="n">Charge (SAR)</th>{!inpatient && <th className="n">Target</th>}<th className="n">Average</th>{!inpatient && <VarHead night={inpatient}>Above / below target (SAR)</VarHead>}<VarHead night={inpatient}>{inpatient ? "Over / under (SAR)" : "Over / under limit (SAR)"}</VarHead>{(c.perms.createAction || c.perms.editSetup) && <th></th>}</tr></thead>
            <tbody>{rows}</tbody>
            <tfoot><tr><td>Total</td><td></td><td className="n">{int(inpatient ? total.nights : total.patients)}</td><td className="n">{int(total.charge)}</td>{!inpatient && <td className="n">{totalTarget == null ? "—" : avg(totalTarget)}</td>}<td className="n">{avg(total.average)}</td>{!inpatient && <td className={varTone(totalGap)}><Var total={totalGap} count={total.patients} /></td>}<td className={varTone(gapAll)}><Var total={gapAll} count={count} /></td>{(c.perms.createAction || c.perms.editSetup) && <td></td>}</tr></tfoot>
          </table></div>
        )}
      <div className="recon">
        <span className="note">Total: {sar(total.charge)}. A {inpatient ? "night" : "patient"} can appear in several rows, so the rows can add up to more than the total. A row needs at least {min} {inpatient ? "patient-nights" : "patients"} to get a status.</span>
      </div>
    </Card>
    </>
  );
}
