/**
 * Patients (Synapse V3-V7 "Doctors & patients" + V5-V7 repeat-booking flag).
 * A review view: financial flags never block, delay or reduce care. A next-month request needs
 * confirmed clinical flexibility AND patient agreement, and is refused when a January booking already
 * exists (duplicate) or coverage needs review.
 *
 * Three sources: the live app lists the patients of the service lines; patient-level data sets (visits, services, appointments)
 * show the full review below; the test snapshot data shows the list of Charge Per Patient.
 */
import { useEffect, useMemo, useState } from "react";
import { DIM, fmtDay, iso, isoToDay, shortDay } from "../../../domain/calendar";
import { GROUP_LABEL, valName } from "../../../domain/constants";
import { filterLines, type DrillFilter } from "../../../domain/engine/drill";
import { exclude, inScope, splitInpatient, type InpatientLine, type ServiceLine } from "../../../domain/engine/serviceLines";
import { resolvePatients, SOURCE_BU } from "../../../domain/engine/snapshots";
import { avg, int, sar } from "../../../domain/format";
import type { PatientSnapshotRow } from "../../../domain/types";
import { useData, useViewState } from "../../../state/AppStore";
import { Pagination, usePagination } from "../../components/Pagination";
import { Button, Card, Chip, Empty, Kpi, Modal, PageHead, QuickChips, Safety, SearchBox, Select } from "../../components/primitives";
import { isNum, numberError } from "../../components/validation";
import { NoRule, NoSource } from "./common";

interface Pt { id: string; spec: string; doc: string; visits: number; nights: number; first: number; last: number; charge: number; perNight: number | null }

export function Patients() {
  const c = useData();
  if (c.serviceLines) return <LinePatients />;
  return c.source === "snapshot" ? <SnapshotPatients /> : <PatientLevelPatients />;
}

interface LinePt { code: string; departments: string; spec: string; doc: string; visits: number; nights: number; charge: number; perNight: number | null; lines: (ServiceLine & { at: string })[] }

/** The value with the highest charge. */
const top = (by: Map<string, number>) => [...by].sort((a, b) => b[1] - a[1])[0]?.[0] || "";

/** Patients of the live app: the month's service lines up to the As-of day, excluded services not charged nor listed. */
function LinePatients() {
  const c = useData(), shared = c.serviceLines!;
  const g = c.sel.group, nights = g !== "OPD_ER", L = c.rule?.limit || 0;
  const [q, setQ] = useViewState("lineq1", ""), [view, setView] = useViewState<"all" | "flag">("lineview1", "all");
  const [sort, setSort] = useViewState<"charge" | "id">("linesort1", "charge"), [open, setOpen] = useViewState<string | null>("linePatient", null);
  const to = iso(c.asof);
  // A patient opens as a page of its own: the browser's Back returns to the list.
  const openPatient = (code: string) => c.deepen("Patients").set("linePatient", code);
  const pts: LinePt[] = useMemo(() => {
    const codes = new Set(shared.codes.filter((x) => !x.deactivated && x.accountId === c.sel.accountId && x.group === (nights ? "INP_ICU" : "OPD_ER")).map((x) => x.code.toLowerCase()));
    const all: InpatientLine[] = exclude(inScope(nights ? shared.set.inp : shared.set.opd, c.sel.accountId, c.sel.buId), codes);
    // The days are picked after the split: a visit is judged as a whole.
    const lines = (g === "OPD_ER" ? all : splitInpatient(all)[g].lines).filter((l) => l.at.slice(0, 10) <= to);
    const by = new Map<string, { depts: Set<string>; visits: Set<string>; nights: Set<string>; charge: number; spec: Map<string, number>; doc: Map<string, number>; lines: LinePt["lines"] }>();
    const add = (m: Map<string, number>, k: string, v: number) => { if (k) m.set(k, (m.get(k) || 0) + v); };
    lines.forEach((l) => {
      if (!l.patient) return;
      let p = by.get(l.patient);
      if (!p) by.set(l.patient, (p = { depts: new Set(), visits: new Set(), nights: new Set(), charge: 0, spec: new Map(), doc: new Map(), lines: [] }));
      p.depts.add(nights ? (g === "ICU" ? "ICU" : "INP") : l.er ? "ER" : "OPD");
      if (l.visit) p.visits.add(l.visit);
      if (l.night) p.nights.add(l.night);
      if (l.excluded) return;
      p.charge += l.charge; add(p.spec, l.spec, l.charge); add(p.doc, l.doc, l.charge); p.lines.push(l);
    });
    return [...by].map(([code, p]) => ({ code, departments: [...p.depts].sort().join(", "), spec: top(p.spec), doc: top(p.doc), visits: p.visits.size, nights: p.nights.size, charge: p.charge, perNight: p.nights.size ? p.charge / p.nights.size : null, lines: p.lines }));
  }, [shared, c.sel.accountId, c.sel.buId, g, nights, to]);
  const flagged = (p: LinePt) => (nights ? (p.perNight || 0) > L : p.charge > L);
  const shown = pts
    .filter((p) => (!q || p.code.toLowerCase().includes(q.trim().toLowerCase())) && (view === "all" || flagged(p)))
    .sort((a, b) => (sort === "charge" ? b.charge - a.charge : a.code.localeCompare(b.code, undefined, { numeric: true })));
  const pg = usePagination(shown, [q, view, sort, g, c.sel.accountId, c.sel.buId, to].join("|")), vis = pg.rows;
  const one = pts.find((p) => p.code === open);
  const linePg = usePagination(one ? [...one.lines].sort((a, b) => a.at.localeCompare(b.at)) : [], [open, g, to].join("|"));
  const head = <PageHead title="Patients" sub={`Patient-level review for ${c.title}. Patient IDs only. ${nights ? "Average per patient-night is compared with the limit for information." : `A patient whose month-to-date charge exceeds the contract limit of SAR ${int(L)} is flagged for rebooking review.`}`} />;
  if (!c.rule || !c.m) return <>{head}<NoRule /></>;
  if (one) return (
    <>
      <PageHead title={`Patient ${one.code}`} sub={`${c.title} · ${fmtDay(1)} to ${fmtDay(c.asof)}`} />
      <div style={{ display: "flex", justifyContent: "flex-start", marginBottom: 10 }}>
        <Button kind="ghost" icon="chevronLeft" onClick={() => (c.backLabel === "Patients" ? history.back() : setOpen(null))}>Back to patients</Button>
      </div>
      <Safety text="Financial flags never block care. Keep medically indicated dates." />
      <div className="kpis">
        <Kpi label="Charge" value={sar(one.charge)} icon="coins" sub="Company share, month to date" />
        <Kpi label="Visits" value={int(one.visits)} icon="calendar" sub={one.departments} />
        {nights && <Kpi label="Nights" value={int(one.nights)} icon="bed" sub={one.perNight == null ? "No night recorded" : `Average ${avg(one.perNight)} per night`} />}
        <Kpi label="Review" value={flagged(one) ? "Above limit" : nights && one.perNight == null ? "No night" : "Within"} tone={flagged(one) ? "warn" : nights && one.perNight == null ? "muted" : "ok"} icon={flagged(one) ? "alert" : nights && one.perNight == null ? "bed" : "checkCircle"} sub={`Contract limit ${sar(L)}${nights ? " per night" : ""}`} />
      </div>
      <Card title="Services" icon="doc" sub={`${int(one.lines.length)} service lines`}>
        <div className="tw"><table className="dt compact"><thead><tr><th>Date</th><th>Service</th><th>Specialty</th><th>Doctor</th><th className="n">Charge (SAR)</th></tr></thead>
          <tbody>{linePg.rows.map((l, i) => (
            <tr key={i}><td>{shortDay(isoToDay(l.at.slice(0, 10)))}</td><td>{l.svc || "—"}</td><td>{l.spec || "—"}</td><td>{l.doc || "—"}</td><td className="n">{avg(l.charge)}</td></tr>
          ))}</tbody></table></div>
        <Pagination pager={linePg} />
      </Card>
    </>
  );
  const total = pts.filter(flagged).reduce((a, p) => a + p.charge, 0);
  return (
    <>
      {head}
      <Safety text="Financial flags never block care. Keep medically indicated dates." />
      <div className="kpis">
        <Kpi label="Unique patients" value={int(pts.length)} icon="users" sub={`${GROUP_LABEL[g]} · month to date`} />
        <Kpi label={nights ? "Above the limit per night" : "Above the limit"} value={int(pts.filter(flagged).length)} icon="alert" tone="warn" sub={nights ? `Average per night above SAR ${int(L)}` : `Month charge above SAR ${int(L)}`} />
        <Kpi label="Charge of patients above the limit" value={sar(total)} icon="coins" sub={`${fmtDay(1)} to ${fmtDay(c.asof)}`} />
        <Kpi label={nights ? "Limit per patient-night" : "Contract limit"} value={sar(L)} icon="target" sub="From the limit rule" />
      </div>
      <Card title="Patient list" icon="users" sub={`${int(shown.length)} patients · from the service lines`}>
        <div className="toolbar">
          <Select label="Sort" value={sort} onChange={(v) => setSort(v as "charge" | "id")} options={[["charge", "Highest charge first"], ["id", "Patient code"]]} />
          <SearchBox value={q} onChange={setQ} placeholder="Patient code" />
        </div>
        <div style={{ marginBottom: 10 }}><QuickChips value={view} onChange={setView} items={[["all", "All", pts.length], ["flag", nights ? "Above limit per night" : "Above limit", pts.filter(flagged).length]]} /></div>
        {!vis.length ? <Empty title={pts.length ? "No patients match" : "No service lines for this limit up to this day"} icon="search" /> : (
          <div className="tw"><table className="dt compact" data-patients="lines"><thead><tr><th>Patient</th><th>Department</th><th>Main specialty</th><th>Main doctor</th><th className="n">Visits</th>{nights && <th className="n">Nights</th>}<th className="n">Charge (SAR)</th><th>Review</th></tr></thead>
            <tbody>{vis.map((p) => (
              <tr key={p.code} data-patient={p.code} style={{ cursor: "pointer" }} onClick={() => openPatient(p.code)}>
                <td className="code"><button type="button" className="link" aria-label={"Open patient " + p.code}>{p.code}</button></td><td>{p.departments}</td><td>{p.spec || "—"}</td><td>{p.doc || "—"}</td><td className="n">{int(p.visits)}</td>{nights && <td className="n">{int(p.nights)}</td>}<td className="n">{int(p.charge)}</td>
                <td>{flagged(p) ? <Chip tone="warn" sm icon="alert">{nights ? `${avg(p.perNight)} / night` : `+${int(p.charge - L)} above`}</Chip> : <span className="t-muted">{nights && p.perNight == null ? "No night" : "Within"}</span>}</td>
              </tr>
            ))}</tbody></table></div>
        )}
        <Pagination pager={pg} />
        <p className="note" style={{ marginTop: 10 }}>Calculated from the service lines: company share, services on the exclusion list not counted or listed.</p>
      </Card>
    </>
  );
}

/** Charge Per Patient rows already read, by repository and DataDate (one DataDate holds thousands of rows). */
const patientCache = new WeakMap<object, Map<string, PatientSnapshotRow[]>>();

/** One patient of the selected account and limit group, all departments of the group added together. */
interface SnapPt { code: string; departments: string; visits: number; nights: number; charge: number; perNight: number | null }

/** Patients on the SQL snapshots: the Charge Per Patient rows of the as-of DataDate. Patient IDs, so Insurance Limit Control roles only. */
function SnapshotPatients() {
  const c = useData();
  const g = c.sel.group, nights = g !== "OPD_ER", ref = c.data.setup.general.patientReference, L = c.rule?.limit || 0;
  const [q, setQ] = useViewState("snapq1", ""), [view, setView] = useViewState<"all" | "flag">("snapview2", "all");
  const [sort, setSort] = useViewState<"charge" | "id">("snapsort3", "charge");
  const date = c.detail.date, repo = c.data.repos.snapshots;
  const [state, setState] = useState<{ rows: PatientSnapshotRow[]; loading: boolean; error: string | null }>({ rows: [], loading: false, error: null });
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!date) { setState({ rows: [], loading: false, error: null }); return; }
    const cache = patientCache.get(repo) || new Map<string, PatientSnapshotRow[]>();
    patientCache.set(repo, cache);
    const hit = cache.get(date);
    if (hit) { setState({ rows: hit, loading: false, error: null }); return; }
    let live = true;
    setState({ rows: [], loading: true, error: null });
    repo.loadPatients(date).then(
      (rows) => { cache.set(date, rows); if (live) setState({ rows, loading: false, error: null }); },
      // A failed read is never kept: "Try again" reads again.
      (e) => { if (live) setState({ rows: [], loading: false, error: e instanceof Error ? e.message : String(e) }); },
    );
    return () => { live = false; };
  }, [repo, date, again]);
  const resolved = useMemo(() => resolvePatients(state.rows, c.data.setup), [state.rows, c.data.setup]);
  // One business unit chosen: its rows only. "All hospitals": every unit's rows (a patient seen in two units is added up).
  const one = c.sel.buId !== "All" && c.sel.buId !== SOURCE_BU.id;
  const pts: SnapPt[] = useMemo(() => {
    const by = new Map<string, { code: string; depts: Set<string>; visits: number; nights: number; charge: number }>();
    resolved.lines.forEach((l) => {
      if (l.accountId !== c.sel.accountId || l.group !== g || (one && l.bu !== c.sel.buId)) return;
      const p = by.get(l.code) || { code: l.code, depts: new Set<string>(), visits: 0, nights: 0, charge: 0 };
      p.depts.add(l.department); p.visits += l.visits; p.nights += l.nights; p.charge += l.charge;
      by.set(l.code, p);
    });
    return [...by.values()].map((p) => ({ code: p.code, departments: [...p.depts].sort().join(", "), visits: p.visits, nights: p.nights, charge: p.charge, perNight: p.nights ? p.charge / p.nights : null }));
  }, [resolved, c.sel.accountId, c.sel.buId, g, one]);
  const flagged = (p: SnapPt) => (nights ? (p.perNight || 0) > L : p.charge > ref);
  const shown = pts
    .filter((p) => (!q || p.code.toLowerCase().includes(q.trim().toLowerCase())) && (view === "all" || flagged(p)))
    .sort((a, b) => (sort === "charge" ? b.charge - a.charge : a.code.localeCompare(b.code, undefined, { numeric: true })));
  const pg = usePagination(shown, [q, view, sort, g, c.sel.accountId, c.sel.buId, date].join("|")), vis = pg.rows;
  const head = <PageHead title="Patients" sub={`Patient-level review for ${c.title}. Patient IDs only. ${nights ? "Average per patient-night is compared with the limit for information." : `A patient whose month-to-date charge exceeds the patient reference of SAR ${int(ref)} is flagged for rebooking review.`}`} />;
  if (c.noSource(g)) return <>{head}<NoSource /></>;
  if (!c.rule || !c.m) return <>{head}<NoRule /></>;
  const total = pts.reduce((a, p) => a + p.charge, 0);
  return (
    <>
      {head}
      <Safety text="Financial flags never block care. Keep medically indicated dates." />
      <div className="kpis">
        <Kpi label={nights ? "Patients with nights" : "Unique patients"} value={state.loading ? "Loading" : int(pts.length)} icon="users" sub={`${GROUP_LABEL[g]} · month to date`} />
        <Kpi label={nights ? "Above the limit per night" : "Above patient reference"} value={int(pts.filter(flagged).length)} icon="alert" tone="warn" sub={nights ? `Average per night above SAR ${int(L)}` : `Month charge above SAR ${int(ref)}`} />
        <Kpi label="Charge of these patients" value={sar(total)} icon="coins" sub={date ? `DataDate ${shortDay(isoToDay(date))}` : "No snapshot yet"} />
        <ReferenceKpi />
      </div>
      <Card title="Patient list" icon="users" sub={`${int(shown.length)} patients · from Charge Per Patient`}>
        <div className="toolbar">
          <Select label="Sort" value={sort} onChange={(v) => setSort(v as "charge" | "id")} options={[["charge", "Highest charge first"], ["id", "Patient code"]]} />
          <SearchBox value={q} onChange={setQ} placeholder="Patient code" />
        </div>
        <div style={{ marginBottom: 10 }}><QuickChips value={view} onChange={setView} items={[["all", "All", pts.length], ["flag", nights ? "Above limit per night" : "Above reference", pts.filter(flagged).length]]} /></div>
        {state.loading ? <Empty title="Loading the patients…" />
          : state.error ? <Empty title="The patients could not be loaded" icon="alert">{state.error}<div style={{ marginTop: 10 }}><Button kind="primary" onClick={() => setAgain((n) => n + 1)}>Try again</Button></div></Empty>
          : !date ? <Empty title="No snapshot yet" icon="calendar">There is no snapshot on or before this day, so there are no patients to list.</Empty>
          : !vis.length ? <Empty title={pts.length ? "No patients match" : "No patient rows for this limit on this date"} icon="search" /> : (
            <div className="tw"><table className="dt compact" data-patients="snapshot"><thead><tr><th>Patient</th><th>Department</th><th className="n">Visits</th>{nights && <th className="n">Nights</th>}<th className="n">Charge (SAR)</th><th>Review</th></tr></thead>
              <tbody>{vis.map((p) => (
                <tr key={p.code} data-patient={p.code}>
                  <td className="code">{p.code}</td><td>{p.departments}</td><td className="n">{int(p.visits)}</td>{nights && <td className="n">{int(p.nights)}</td>}<td className="n">{int(p.charge)}</td>
                  <td>{flagged(p) ? <Chip tone="warn" sm icon="alert">{nights ? `${avg(p.perNight)} / night` : `+${int(p.charge - ref)} above`}</Chip> : <span className="t-muted">Within</span>}</td>
                </tr>
              ))}</tbody></table></div>
          )}
        <Pagination pager={pg} />
        <p className="note" style={{ marginTop: 10 }}>Charge Per Patient has one row per patient and department. It has no specialty, doctor, visit or appointment detail, so this list shows charge, visits and patient-nights only. {resolved.unmapped ? `${int(resolved.unmapped)} row${resolved.unmapped === 1 ? "" : "s"} left out: the account or department is not mapped in Settings.` : ""}</p>
      </Card>
    </>
  );
}

function PatientLevelPatients() {
  const c = useData();
  const g = c.sel.group, nights = g !== "OPD_ER", ref = c.data.setup.general.patientReference, L = c.rule?.limit || 0;
  const [spec, setSpec] = useViewState("spec1", "all"), [doc, setDoc] = useViewState("doc2", "all"), [q, setQ] = useViewState("q3", ""), [view, setView] = useViewState<"all" | "flag" | "req">("view4", "all");
  const [sort, setSort] = useViewState<"charge" | "id">("sort5", "charge"), [open, setOpen] = useViewState<string | null>("patientId", null);
  const lines = useMemo(() => filterLines(c.x, {}, c.asof), [c.x, c.asof]);
  const [origin, setOrigin] = useViewState<{ key: string; name: string; filter: DrillFilter } | null>("origin", null);
  const matched = useMemo(() => origin && origin.key === c.key
    ? new Set(filterLines(c.x, origin.filter, c.asof).map(l => l.patientId)) : null, [origin, c.key, c.x, c.asof]);
  const pts: Pt[] = useMemo(() => {
    const by = new Map<string, { v: Set<string>; n: Set<number>; first: number; last: number; charge: number; spec: Record<string, number>; doc: Record<string, number> }>();
    lines.forEach((l) => {
      if (matched && !matched.has(l.patientId)) return;
      const p = by.get(l.patientId) || { v: new Set(), n: new Set(), first: l.day, last: l.day, charge: 0, spec: {}, doc: {} };
      p.v.add(l.visitId); p.n.add(l.day); p.first = Math.min(p.first, l.day); p.last = Math.max(p.last, l.day); p.charge += l.amount;
      p.spec[l.specialty] = (p.spec[l.specialty] || 0) + l.amount; if (l.doctor) p.doc[l.doctor] = (p.doc[l.doctor] || 0) + l.amount;
      by.set(l.patientId, p);
    });
    const top = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
    return [...by.entries()].map(([id, p]) => ({ id, spec: top(p.spec), doc: top(p.doc), visits: p.v.size, nights: p.n.size, first: p.first, last: p.last, charge: p.charge, perNight: p.n.size ? p.charge / p.n.size : null }));
  }, [lines, matched]);
  const flagged = (p: Pt) => (nights ? (p.perNight || 0) > L : p.charge > ref);
  const reqs = c.data.ops.nextMonthRequests;
  const specs = useMemo(() => [...new Set(pts.map((p) => p.spec))].filter(Boolean).sort(), [pts]);
  const docs = useMemo(() => [...new Set(pts.filter((p) => spec === "all" || p.spec === spec).map((p) => p.doc))].filter(Boolean).sort(), [pts, spec]);
  const shown = pts
    .filter((p) => (spec === "all" || p.spec === spec) && (doc === "all" || p.doc === doc) && (!q || p.id.toLowerCase().includes(q.trim().toLowerCase())) && (view === "all" || (view === "flag" ? flagged(p) : !!reqs[p.id])))
    .sort((a, b) => (sort === "charge" ? b.charge - a.charge : a.id < b.id ? -1 : 1));
  const pg = usePagination(shown, [spec, doc, q, view, sort, c.key, matched ? "drill" : ""].join("|")), vis = pg.rows;
  const sel = open ? pts.find((p) => p.id === open) : null;
  const head = <PageHead title="Patients" sub={`Patient-level review for ${c.title}. Patient IDs only. ${nights ? "Average per patient-night is compared with the limit for information." : `A patient whose month-to-date charge exceeds the patient reference of SAR ${int(ref)} is flagged for rebooking review.`}`} />;
  if (!c.rule || !c.m) return <>{head}<NoRule /></>;
  return (
    <>
      {head}
      {matched && <div className="toolbar"><b>Patients seen under {origin?.name} · full month-to-date charges</b>
        <Button size="sm" onClick={() => setOrigin(null)}>Clear drill-down</Button></div>}
      <Safety text="Financial flags never block care. Keep medically indicated dates. A next-month date is only offered for a clinically flexible visit when the patient agrees." />
      <div className="kpis">
        <Kpi label={nights ? "Patients with nights" : "Unique patients"} value={int(pts.length)} icon="users" sub={`${GROUP_LABEL[g]} · month to date`} />
        <Kpi label={nights ? "Above the limit per night" : "Above patient reference"} value={int(pts.filter(flagged).length)} icon="alert" tone="warn" sub={nights ? `Average per night above SAR ${int(L)}` : `Month charge above SAR ${int(ref)}`} />
        <Kpi label="January requests" value={int(Object.values(reqs).filter((r) => r.ruleKey === c.key).length)} icon="calendar" tone="info" sub="Clinically flexible, patient agreed" />
        <ReferenceKpi />
      </div>
      <div className="grid-32">
        <Card title="Patient list" icon="users" sub={`${int(shown.length)} patients`}>
          <div className="toolbar">
            <Select label="Specialty" value={spec} onChange={(v) => { setSpec(v); setDoc("all"); }} options={[["all", "All specialties"] as [string, string]].concat(specs.map((s) => [s, s] as [string, string]))} />
            {c.perms.cuts.includes("doc") && <Select label="Doctor" value={doc} onChange={setDoc} options={[["all", "All doctors"] as [string, string]].concat(docs.map((d) => [d, d] as [string, string]))} />}
            <Select label="Sort" value={sort} onChange={(v) => setSort(v as "charge" | "id")} options={[["charge", "Highest charge first"], ["id", "Patient ID"]]} />
            <SearchBox value={q} onChange={setQ} placeholder="Patient ID, e.g. P-00001" />
          </div>
          <div style={{ marginBottom: 10 }}><QuickChips value={view} onChange={setView} items={[["all", "All", pts.length], ["flag", nights ? "Above limit per night" : "Above reference", pts.filter(flagged).length], ["req", "January requested", pts.filter((p) => reqs[p.id]).length]]} /></div>
          {!vis.length ? <Empty title="No patients match" icon="search" /> : (
            <div className="tw"><table className="dt compact" data-patients><thead><tr><th>Patient ID</th><th>Specialty</th>{c.perms.cuts.includes("doc") && <th>Doctor</th>}<th className="n">{nights ? "Nights" : "Visits"}</th><th>Last day</th><th className="n">Charge (SAR)</th><th>Review</th><th></th></tr></thead>
              <tbody>{vis.map((p) => (
                <tr key={p.id} className={open === p.id ? "sel" : ""} data-patient={p.id}>
                  <td className="code">{p.id}</td><td>{p.spec}</td>{c.perms.cuts.includes("doc") && <td>{p.doc || "Not recorded"}</td>}
                  <td className="n">{nights ? p.nights : p.visits}</td><td className="nw">{shortDay(p.last)}</td><td className="n">{int(p.charge)}</td>
                  <td>{reqs[p.id] ? <Chip tone="info" sm>January {reqs[p.id].status.toLowerCase()}</Chip> : flagged(p) ? <Chip tone="warn" sm icon="alert">{nights ? `${avg(p.perNight)} / night` : `+${int(p.charge - ref)} above`}</Chip> : <span className="t-muted">Within</span>}</td>
                  <td className="n"><Button size="xs" onClick={() => { if (!open) c.deepen("Patients").set("patientId", p.id); else setOpen(p.id); }}>Open</Button></td>
                </tr>
              ))}</tbody></table></div>
          )}
          <Pagination pager={pg} />
        </Card>
        {sel ? <PatientDetail p={sel} flagged={flagged(sel)} onClose={() => c.backLabel === "Patients" ? history.back() : setOpen(null)} /> : <Card title="Patient detail" icon="doc"><Empty title="Select a patient" icon="users">Open a patient to see visits, services and the rebooking review.</Empty></Card>}
      </div>
    </>
  );
}

function ReferenceKpi() {
  const c = useData(), ref = c.data.setup.general.patientReference;
  const [v, setV] = useState<number | "">(ref), [msg, setMsg] = useState("");
  if (c.sel.group !== "OPD_ER") return <Kpi label="Limit per patient-night" value={sar(c.rule?.limit)} icon="target" sub="Contract limit of this rule" />;
  const save = () => {
    const bad = numberError(v, { what: "the patient reference in SAR", lo: 1 });
    if (bad || !isNum(v)) return setMsg(bad || "Please enter the patient reference in SAR.");
    setMsg("");
    if (v === ref) return;
    c.saveSetup([{ kind: "singleton", name: "general", value: { ...c.data.setup.general, patientReference: v } }], [{ event: "Setting changed", recordType: "System settings", record: "Patient reference", field: "Patient reference (SAR)", old: String(ref), new: String(v) }], "Saved");
  };
  return (
    <article className="kpi tone-info"><span className="kic">SAR</span><div className="kb"><small>Patient reference (SAR / month)</small>
      {c.perms.editSetup ? <><div style={{ display: "flex", gap: 6, alignItems: "center" }}><input className={"input num" + (msg ? " err" : "")} aria-invalid={msg ? true : undefined} style={{ height: 32 }} type="number" min={1} aria-label="Patient reference" value={v} onChange={(e) => { setMsg(""); setV(e.target.value === "" ? "" : +e.target.value); }} /><Button size="xs" onClick={save}>Save</Button></div>{msg && <span className="hint err" role="alert" style={{ display: "block", marginTop: 4 }}>{msg}</span>}</> : <div className="kv">{int(ref)}</div>}
      <span className="ks">Separate from the contract limit · equality is not flagged</span></div></article>
  );
}

function PatientDetail({ p, flagged, onClose }: { p: Pt; flagged: boolean; onClose: () => void }) {
  const c = useData(), nights = c.sel.group !== "OPD_ER", ref = c.data.setup.general.patientReference;
  const [confirm, setConfirm] = useState(false), [flex, setFlex] = useState(false), [agree, setAgree] = useState(false), [tried, setTried] = useState(false);
  const lines = useMemo(() => filterLines(c.x, {}, c.asof).filter((l) => l.patientId === p.id), [c.x, c.asof, p.id]);
  const visits = useMemo(() => {
    const m = new Map<string, { day: number; type: string; unit: string; doc: string; svc: [string, number][] }>();
    lines.forEach((l) => { const v = m.get(l.visitId) || { day: l.day, type: c.base.visits.get(l.visitId)?.type || (l.plan ? "Plan visit" : ""), unit: l.unitCode, doc: l.doctor, svc: [] }; v.svc.push([l.service, l.amount]); m.set(l.visitId, v); });
    return [...m.entries()].sort((a, b) => a[1].day - b[1].day);
  }, [lines]);
  const jan = c.data.feed.appointments.filter((a) => a.patientId === p.id && a.day > DIM);
  const upcoming = c.data.feed.appointments.filter((a) => a.patientId === p.id && a.day > c.asof && a.day <= DIM);
  const coverageOk = !c.data.feed.coverageReview.includes(p.id);
  const req = c.data.ops.nextMonthRequests[p.id];
  const block = nights ? "Next-month requests apply to clinically flexible OPD visits." : req ? null : jan.length ? "An appointment already exists next month. Check it before creating another request (duplicate)." : !coverageOk ? "Coverage requires review before a new booking." : !c.perms.requestNextMonth ? "Insurance or the OPD Coordinator records requests." : null;
  return (
    <Card title={p.id} icon="users" sub={`${p.spec} · ${p.doc || "doctor not recorded"} · last recorded ${fmtDay(p.last)}`} actions={<Button size="xs" kind="ghost" icon="chevronLeft" aria-label="Close patient" onClick={onClose}>Back to list</Button>}>
      <dl className="list-kv" data-patient-detail>
        <dt>Charge this month</dt><dd>{sar(p.charge)}</dd>
        <dt>{nights ? "Nights" : "Visits"}</dt><dd>{nights ? `${p.nights} · ${avg(p.perNight)} per night` : p.visits}</dd>
        <dt>Coverage</dt><dd>{coverageOk ? <Chip tone="ok" sm>Verified</Chip> : <Chip tone="warn" sm>Requires review</Chip>}</dd>
        <dt>Next month</dt><dd>{jan.length ? `Existing appointment ${jan[0].id} on ${fmtDay(jan[0].day)} — check duplicate` : "No appointment"}</dd>
        <dt>Rest of this month</dt><dd>{upcoming.length ? `${upcoming.length} booked (${upcoming.map((a) => shortDay(a.day)).join(", ")})` : "None booked"}</dd>
      </dl>
      <div className={flagged ? "warnbox" : "okbox"} style={{ marginTop: 12 }}>
        {nights ? (flagged ? `Average per patient-night ${avg(p.perNight)} is above the limit of ${int(c.rule?.limit)}. For information only: the limit applies to the whole account.` : "Average per patient-night is within the limit.")
          : flagged ? `⚑ Above the patient reference by ${sar(p.charge - ref)}. Review scheduling with the patient.` : "Within the patient reference."} Financial flags never block care.
      </div>
      <div style={{ marginTop: 12, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        {req ? <><Chip tone="info">January request {req.id} · {req.status}</Chip><span className="note">by {req.by}, {shortDay(req.day)}</span></> : !nights && <Button kind="primary" icon="calendar" disabled={!!block} title={block || undefined} onClick={() => { setFlex(false); setAgree(false); setTried(false); setConfirm(true); }}>Request January alternative</Button>}
        {block && !req && <span className="note">{block}</span>}
      </div>
      <h3 style={{ margin: "16px 0 8px", fontSize: 14 }}>Visits and services</h3>
      <div className="tw"><table className="dt compact"><thead><tr><th>Date</th><th>Visit</th><th>Unit</th><th>Services</th><th className="n">Total</th></tr></thead>
        <tbody>{visits.map(([id, v]) => <tr key={id}><td className="nw">{shortDay(v.day)}</td><td>{v.type}<span className="sub">{id}</span></td><td>{v.unit}</td><td>{v.svc.map(([s, a]) => `${valName(s)} ${int(a)}`).join(" · ")}</td><td className="n"><b>{int(v.svc.reduce((t, x) => t + x[1], 0))}</b></td></tr>)}</tbody>
        <tfoot><tr><td colSpan={4}>Total</td><td className="n">{int(p.charge)}</td></tr></tfoot></table></div>
      {confirm && (
        <Modal title={`Request a January date for ${p.id}`} icon="calendar" onClose={() => setConfirm(false)}
          foot={<Button kind="primary" onClick={() => { setTried(true); if (!flex || !agree) return; c.requestNextMonth(p.id, c.key, p.charge, ref); setConfirm(false); }}>Record request</Button>}>
          <Safety text="Only a clinically flexible visit can move. Urgent and time-sensitive care keeps its medically indicated date." />
          <div className={"field" + (tried && !flex ? " bad" : "")}><label className="check"><input type="checkbox" aria-invalid={tried && !flex ? true : undefined} checked={flex} onChange={(e) => setFlex(e.target.checked)} />The next visit is clinically flexible (confirmed by the treating clinician)</label>{tried && !flex && <span className="hint err" role="alert">Please tick this once the treating clinician has confirmed that the visit can move.</span>}</div>
          <div className={"field" + (tried && !agree ? " bad" : "")}><label className="check"><input type="checkbox" aria-invalid={tried && !agree ? true : undefined} checked={agree} onChange={(e) => setAgree(e.target.checked)} />The patient agreed to a January date</label>{tried && !agree && <span className="hint err" role="alert">Please tick this once the patient has agreed to a January date.</span>}</div>
          <p className="note">The request goes to the Contact Center as a task without patient details in the message. No appointment is created automatically.</p>
        </Modal>
      )}
    </Card>
  );
}
