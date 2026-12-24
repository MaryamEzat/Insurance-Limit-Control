import { useMemo, type ReactNode } from "react";
import { DIM, iso, shortDay } from "../../../domain/calendar";
import { avgWord, GROUP_LABEL, unitLow, unitWord } from "../../../domain/constants";
import { cut, filterLines, totals } from "../../../domain/engine/drill";
import { basisLabel, dayRows, ruleOnDay, worse, type ForecastBasis, type Projection } from "../../../domain/engine/limits";
import { staySummaries } from "../../../domain/engine/readModel";
import { detailCut } from "../../../domain/engine/snapshots";
import { avg, int, pct, sar } from "../../../domain/format";
import { useData, useViewState } from "../../../state/AppStore";
import { DayBars, PushBars, RankedShareBars, TrendChart } from "../../components/charts";
import { Card, Check, Chip, Empty, HintIcon, Paged, PageHead, Segmented, StatusChip } from "../../components/primitives";
import { Icon } from "../../icons";
import { KeyStrip, NoRule, NoSource, NotEnough } from "./common";

export function LimitStatus() {
  const c = useData();
  const [mode, setMode] = useViewState<"charge" | "n" | "cum">("mode1", "charge");
  const g = c.sel.group, w = unitLow(g), nights = g !== "OPD_ER";
  const head = <PageHead title="Limit status" />;
  const rows = useMemo(() => dayRows(c.x, c.rule, c.asof), [c.x, c.rule, c.asof]);
  const limits = useMemo(() => Array.from({ length: c.asof }, (_, i) => ruleOnDay(c.data.setup, c.sel.accountId, c.sel.buId, g, i + 1)?.limit ?? null), [c.data.setup, c.sel, c.asof]);
  const specRows = useMemo(() => (c.rule ? cut(filterLines(c.x, {}, c.asof), "spec", c.rule.limit) : []), [c.x, c.rule, c.asof]);
  const stays = useMemo(() => staySummaries(c.x, c.asof), [c.x, c.asof]);
  const tot = useMemo(() => totals(filterLines(c.x, {}, c.asof), c.rule?.limit || 0), [c.x, c.rule, c.asof]);
  const snap = c.source === "snapshot";
  const snapSpec = useMemo(() => (snap && c.rule ? detailCut(c.detail.lines, "spec", c.rule.limit) : []), [snap, c.detail.lines, c.rule]);
  const snapDay = snap && c.snap ? c.snap.snapshotDays.includes(c.asof) : true;
  if (c.noSource(c.sel.group)) return <>{head}<NoSource /></>;
  if (!c.rule || !c.m) return <>{head}<NoRule /></>;
  const m = c.m, p = m.proj, r = c.rule;
  if (!p) return <>{head}<KeyStrip /><NotEnough /></>;
  const title = m.status === "nodata" ? "Too early to judge this limit" : m.status === "red" ? "This limit is exceeded" : m.status === "amber" ? (m.projStatus === "red" ? "Close to the limit, and expected to go over it" : "Close to the limit") : m.projStatus === "red" ? "Within the limit now, but expected to go over it" : m.projStatus === "amber" ? "Within the limit now, but expected to get close" : "Within the limit";
  const now = `Only ${int(m.N)} ${w} so far. A status needs at least ${r.min}.`;
  // The two month-end forecasts, side by side. The status uses the worse one (m.basis says which).
  const endText = (q: Projection | null) => !q ? "not available yet" : q.rem <= 0 ? "month closed" : (q.loss || 0) > 0 ? `${sar(q.loss)} over the limit` : `${sar(q.headroom)} under the limit`;
  const next = `By ${shortDay(DIM)}: last 7 days ${endText(m.last7)} · since ${shortDay(1)} ${endText(m.since1)}.`;
  const snaps = c.x?.snaps, firstSnap = snap && snaps?.length ? snaps[0] : null, known = rows.filter((q) => q.known).length;
  const cols: { key: ForecastBasis; name: string; q: Projection | null; days: string }[] = [
    { key: "last7", name: "Last 7 days", q: m.last7, days: !m.last7 ? "Needs two snapshots" : snaps ? `Change ${shortDay(c.asof - m.last7.window)} → ${shortDay(c.asof)}` : `${shortDay(c.asof - m.last7.window + 1)} – ${shortDay(c.asof)}` },
    { key: "since1", name: `Since ${shortDay(1)}`, q: m.since1, days: `Pace of ${c.asof} ${c.asof === 1 ? "day" : "days"}` },
  ];
  const allowed = (q: Projection) => (q.rem > 0 ? (r.limit * q.N - m.C) / q.rem : null);
  // Rows: [label, today, at each pace]. "Per day" compares the charge a day with the most that still ends within the limit.
  type FcRow = [string, ReactNode, (q: Projection) => ReactNode];
  const red = (v: number | null) => <b className={(v || 0) > r.limit ? "t-red" : ""}>{avg(v)}</b>;
  const fcTotal: FcRow[] = [
    [nights ? "Average a night" : "Average", red(m.avg), (q) => red(q.avg)],
    ["Used %", pct(m.util), (q) => pct(q.util)],
    ["Loss", sar(m.loss), (q) => sar(q.loss)],
    ["Status", <StatusChip s={m.status} sm />, (q) => <StatusChip s={q.status} sm />],
  ];
  const fcDay: FcRow[] = [
    [`New ${w} a day`, "—", (q) => q.newPerDay.toFixed(1)],
    ["Charge a day", "—", (q) => <b className={allowed(q) != null && q.chargePerDay > Math.max(0, allowed(q)!) ? "t-red" : ""}>{sar(q.chargePerDay)}</b>],
    ["Allowed a day", "—", (q) => { const a = allowed(q); return a == null ? "—" : a > 0 ? sar(a) : <span className="t-red">None left</span>; }],
  ];
  const used = (k: ForecastBasis) => m.basis === k || m.basis === "both";
  // Today, for the first column of the forecast table.
  // All figures: to date, and month-end at each pace.
  const L7 = m.last7, S1 = m.since1, both = (f: (q: Projection) => string): [string, string] => [L7 ? f(L7) : "—", S1 ? f(S1) : "—"];
  const tbl: [string, string, string, string][] = [
    [`New ${w} a day`, "", ...both((q) => q.newPerDay.toFixed(1))], ["Charge a day", "", ...both((q) => sar(q.chargePerDay))],
    [unitWord(g), int(m.N), ...both((q) => int(q.N))], ["Charge", sar(m.C), ...both((q) => sar(q.C))], [avgWord(g), avg(m.avg), ...both((q) => avg(q.avg))],
    ["Limit total", sar(m.ceiling), ...both((q) => sar(q.ceiling))], ["Used %", pct(m.util), ...both((q) => pct(q.util))], ["Room left", sar(m.headroom), ...both((q) => sar(q.headroom))], ["Loss (not claimable)", sar(m.loss), ...both((q) => sar(q.loss))],
  ];
  const total = rows.reduce((a, q) => a + q.charge, 0), canDay = c.perms.screens.includes("drill");
  const sev = m.status === "nodata" ? "nodata" : worse(m.status, m.projStatus);
  // From Overview (hidden while there is one limit): open alerts of this limit, and source values left out (Admin).
  const openHere = c.alerts.filter((a) => c.isOpen(a) && a.accountId === c.sel.accountId && a.buId === c.sel.buId && a.group === g).length;
  const unmappedRows = c.unmapped.codes.reduce((a, u) => a + u.visits, 0);
  const openDay = (d: number) => { c.resetDrill({ from: d, to: d }); c.go("drill"); };
  return (
    <>
      {head}
      <div className={"say " + sev}><span className="ic"><Icon name={sev === "green" ? "checkCircle" : sev === "nodata" ? "clock" : "alert"} size={22} /></span><div style={{ flex: 1 }}><h2>{title}</h2>{m.status === "nodata" ? <p>{now}</p> : <p>{next}</p>}</div><div className="say-side">{openHere > 0 && <button type="button" className="chip bad sm" onClick={() => { c.setAlertTab("alerts"); c.go("alerts"); }}>{openHere} open {openHere === 1 ? "alert" : "alerts"}</button>}{m.status !== "nodata" && m.basis && <Chip tone="brand" sm icon="trend">{basisLabel(m.basis)}</Chip>}</div></div>
      {c.perms.editSetup && c.unmapped.codes.length > 0 && (
        <button type="button" className="slim-link" data-unmapped-link onClick={() => c.go("settings")}>
          <Icon name="link" size={16} /><span><b>{c.unmapped.codes.length} source value{c.unmapped.codes.length === 1 ? "" : "s"} not mapped</b> · {int(unmappedRows)} {snap ? "snapshot rows" : "visits"} left out · Map in Settings</span><Icon name="chevronRight" size={16} />
        </button>
      )}
      <KeyStrip />
      <div className="grid-2 eq">
        <Card title={`Month-end forecast · ${shortDay(DIM)}`} icon="trend" actions={<HintIcon text="Each pace is continued to the end of the month. The last 7 days react to this week; the pace since the first day of the month is steadier. New patients slow down during the month while charges keep coming, so the last-7-days average usually rises. The status uses the worse of the two. Allowed a day: the most charge a day that still ends within the limit." />}>
          <div className="tw"><table className="dt compact fc-table" data-forecast>
            <thead><tr><th></th><th className="n"><span className="fc-h">Today</span><small className="fc-d">1 – {shortDay(c.asof)}</small></th>{cols.map((x) => <th key={x.key} className={"n" + (used(x.key) ? " fc-on" : "")}><span className="fc-h">{x.name}{used(x.key) && m.basis !== "both" && <Chip tone="brand" sm>Status</Chip>}</span><small className="fc-d">{x.days}</small></th>)}</tr></thead>
            <tbody>{[["", fcTotal], ["Per day", fcDay]].map(([sec, list]) => [
              sec ? <tr key={sec as string} className="fc-sec"><td colSpan={2 + cols.length}>{sec as string}</td></tr> : null,
              ...(list as FcRow[]).map(([label, today, f]) => <tr key={label}><td>{label}</td><td className="n">{today}</td>{cols.map((x) => <td key={x.key} className={"n" + (used(x.key) ? " fc-on" : "")}>{x.q ? f(x.q) : "—"}</td>)}</tr>),
            ])}</tbody>
          </table></div>
        </Card>
        {snap ? (
          <Card className="fill-card" title="Charges by specialty" icon="pie" sub={c.detail.date ? undefined : "No details for this day."}>
            <div className="fill-scroll"><RankedShareBars top={Infinity} rows={snapSpec.map((q) => ({ label: q.v || "Not recorded", value: q.charge, sub: `${int(q.rows)} rows` }))} total={snapSpec.reduce((a, q) => a + q.charge, 0)} onPick={canDay ? (v) => { c.resetDrill({ view: "spec", open: { ["/spec:" + v]: 1 } }); c.go("drill"); } : undefined} /></div>
          </Card>
        ) : (
          <Card title="Which specialties move the average" icon="pie" sub="SAR above (+) or below (−) the limit">
            <PushBars rows={specRows.map((q) => ({ v: q.v, label: q.v || "Not recorded", contribution: q.contribution }))} onPick={canDay && c.perms.cuts.includes("doc") ? (v) => { c.resetDrill({ view: "spec", open: { ["/spec:" + v]: 1 } }); c.go("drill"); } : undefined} />
          </Card>
        )}
      </div>
      <Card title="Day by day" icon="calendar" actions={<Segmented label="Daily chart" value={mode} onChange={setMode} options={[["charge", "Charge"], ["n", nights ? "Nights" : "Patients"], ["cum", "Average"]]} />}>
        {mode === "cum" ? <TrendChart rows={rows} limits={limits} unitLabel={avgWord(g).toLowerCase()} /> : snap && !known ? <Empty title="No daily figures yet" icon="calendar">A day needs a snapshot on it and on the day before. The first snapshot is {firstSnap ? shortDay(firstSnap) : "not loaded yet"}.</Empty> : <DayBars rows={rows} mode={mode} unitLabel={unitWord(g)} onDay={canDay && !snap ? openDay : undefined} />}
        {mode !== "cum" && !(snap && !known) && <p className="note">Busy day: more than {r.rush}% of the average volume of the days before.{snap ? ` Volume is new ${nights ? "patient-nights" : "unique patients"} that day.` : canDay && " Select a bar to see that day in Drill-down."}</p>}
      </Card>
      {/* The stays come from patient-level night stays; the SQL snapshots have no stays, only the month's patient-nights. */}
      {nights && !snap && (
        <Card title={`${GROUP_LABEL[g]} stays: charges ÷ patient-nights`} icon="bed" sub={`Each row is one patient: nights spent in ${GROUP_LABEL[g]} units and the charges attributed to those units by the unit code on each line. For information only: the limit applies to the whole account.`}>
          <Paged rows={stays} size={15}>{(vis) => (
            <div className="tw"><table className="dt compact" data-stays><thead><tr><th>Patient ID</th><th>Units</th><th>Nights</th><th className="n">Patient-nights</th><th className="n">Charge (SAR)</th><th className="n">Average per patient-night</th><th>Against limit</th></tr></thead>
              <tbody>{vis.map((s) => { const a = s.nights ? s.charge / s.nights : null; return <tr key={s.patientId} data-patient={s.patientId}><td className="nw"><b>{s.patientId}</b></td><td>{s.unitCodes.join(", ")}</td><td className="nw">{shortDay(s.firstNight)} – {shortDay(s.lastNight)}</td><td className="n">{s.nights}</td><td className="n">{int(s.charge)}</td><td className="n"><b>{avg(a)}</b></td><td>{a != null && a > r.limit ? <span className="t-red">Above {int(r.limit)}</span> : <span className="t-green">Below {int(r.limit)}</span>}</td></tr>; })}</tbody></table></div>
          )}</Paged>
          <div className="recon"><span>{int(stays.filter((s) => s.nights && s.charge / s.nights > r.limit).length)} of {int(stays.length)} patients average above the limit per night. Rule total: {sar(m.C)} ÷ {int(m.N)} patient-nights = <b>{avg(m.avg)}</b>.</span></div>
        </Card>
      )}
      <details className="card more">
        <summary><Icon name="chevronDown" size={16} />All figures and how they are calculated</summary>
        <div className="tw"><table className="dt compact" data-figures><thead><tr><th></th><th className="n">To date</th><th className="n">{shortDay(DIM)} · last 7 days</th><th className="n">{shortDay(DIM)} · since {shortDay(1)}</th></tr></thead>
          <tbody>{tbl.map((q) => <tr key={q[0]}><td>{q[0]}</td><td className="n">{q[1] || "—"}</td><td className="n">{q[2]}</td><td className="n">{q[3]}</td></tr>)}<tr><td>Status</td><td className="n"><StatusChip s={m.status} sm /></td><td className="n">{L7 ? <StatusChip s={L7.status} sm /> : "—"}</td><td className="n">{S1 ? <StatusChip s={S1.status} sm /> : "—"}</td></tr></tbody></table></div>
        <ul className="plain">
          {snap && <li>Figures come from the SQL snapshots (Charge Per Unique Patient), {c.snapKind === "dataverse" ? "loaded daily into Dataverse by the Dataflow" : "a test copy built from the demo data"}. Each snapshot is the month to date on its DataDate; snapshots are never added together.{snapDay ? "" : " There is no snapshot for this day: the figures are spread evenly between the snapshots before and after it."}</li>}
          {snap && <li>A daily figure is the change between the snapshot of that day and the day before: new {nights ? "patient-nights" : "unique patients"} and charge added that day. A day without both snapshots shows no daily figure; the running average shows on snapshot days.</li>}
          {g === "OPD_ER" && snap ? <li>One limit covers OPD and ER. SQL counts each patient once across OPD and ER.</li> : g === "OPD_ER" ? <li>One limit covers OPD and ER. A patient seen in both counts once ({int(tot.bothOpdEr)} such patients so far), and the charges of both are added.</li> : snap ? <li>{GROUP_LABEL[g]} has its own limit. The denominator is the Patient Nights of the snapshot (Charge Per Unique Patient), and the charge is the charge of the {GROUP_LABEL[g]} rows.</li> : <li>{GROUP_LABEL[g]} has its own limit. The denominator is patient-nights from night stays. Charges are attributed to {GROUP_LABEL[g]} by the unit code on each charge line.</li>}
          <li>Average = charge ÷ {w}. Limit total = {w} × limit. Used % = average ÷ limit. Loss = charge above the limit total.</li>
          <li>Warning from {r.amber}% of the limit, Over limit from {r.red}%. A status needs at least {r.min} {w}.</li>
          <li>Two forecasts continue a pace for the {p.rem} days left: the last {m.last7?.window ?? 7} days, and every day since {shortDay(1)} (new {w} and charge per day). The month-end status uses the worse of the two. Recovery-plan attendees are left out of the pace.</li>
        </ul>
        <h3 style={{ margin: "14px 0 8px", fontSize: 14 }}>Daily table</h3>
        <div className="tw"><table className="dt compact" data-days><thead><tr><th>Day</th><th className="n">{snap ? (nights ? "New patient-nights" : "New unique patients") : unitWord(g)}</th><th className="n">Charge (SAR)</th><th className="n">Daily average</th><th className="n">Running average</th><th className="n">Volume against usual</th>{canDay && <th></th>}</tr></thead>
          <tbody>{(firstSnap ? rows.filter((q) => q.day >= firstSnap) : rows).map((q) => <tr key={q.day}><td className="nw"><b>{shortDay(q.day)}</b>{snap && !q.known && <span className="sub">{q.snap ? (q.day === firstSnap ? `First snapshot: 1 – ${shortDay(q.day)}` : "No snapshot the day before") : "No snapshot"}</span>}</td><td className="n">{q.known ? int(q.n) : "—"}</td><td className="n">{q.known ? int(q.charge) : "—"}</td><td className="n">{avg(q.avg)}</td><td className="n">{avg(q.cum)}</td><td className="n">{q.ratio == null ? "—" : Math.round(q.ratio * 100) + "%"}{q.rush ? " Busy day" : ""}</td>{canDay && <td className="n">{snap ? "" : <button className="link" onClick={() => openDay(q.day)}>See day</button>}</td>}</tr>)}</tbody></table></div>
        <div className="recon"><Check ok={Math.round(total) === Math.round(m.C)}>daily charges add up to {sar(m.C)}</Check><span className="note">Rule {r.id} in force on {iso(c.asof)}.</span></div>
      </details>
    </>
  );
}
