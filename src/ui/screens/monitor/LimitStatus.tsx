import { useMemo, type ReactNode } from "react";
import { DIM, iso, shortDay } from "../../../domain/calendar";
import { avgWord, GROUP_LABEL, unitLow, unitWord } from "../../../domain/constants";
import { cut, filterLines, totals } from "../../../domain/engine/drill";
import { basisLabel, dayRows, ruleOnDay, worse, type ForecastBasis, type Projection } from "../../../domain/engine/limits";
import { staySummaries } from "../../../domain/engine/readModel";
import type { HistoryProjection } from "../../../domain/engine/historyForecast";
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
  // Service lines: the figures are worked out from charge lines, like patient-level data, so the snapshot-only parts do not apply.
  const fromLines = !!c.x?.fromLines, snap = c.source === "snapshot" && !fromLines;
  const snapSpec = useMemo(() => (snap && c.rule ? detailCut(c.detail.lines, "spec", c.rule.limit) : []), [snap, c.detail.lines, c.rule]);
  const snapDay = snap && c.snap ? c.snap.snapshotDays.includes(c.asof) : true;
  if (c.noSource(c.sel.group)) return <>{head}<NoSource /></>;
  if (!c.rule || !c.m) return <>{head}<NoRule /></>;
  const m = c.m, p = m.proj, r = c.rule;
  if (!p) return <>{head}<KeyStrip /><NotEnough /></>;
  // Service lines: the month-end forecast from the last 3 months decides the expected status; the two simple paces are shown beside it.
  const hp: HistoryProjection | null = fromLines ? c.histProj : null, hs = c.historyState, lm = fromLines ? c.lastMonth : null;
  const ps = hp ? hp.status : m.projStatus;
  const title = m.status === "nodata" ? "Too early to judge this limit" : m.status === "red" ? "This limit is exceeded" : m.status === "amber" ? (ps === "red" ? "Close to the limit, and expected to go over it" : "Close to the limit") : ps === "red" ? "Within the limit now, but expected to go over it" : ps === "amber" ? "Within the limit now, but expected to get close" : "Within the limit";
  const now = `Only ${int(m.N)} ${w} so far. A status needs at least ${r.min}.`;
  // The two month-end forecasts, side by side. The status uses the worse one (m.basis says which).
  const endText = (q: Projection | null) => !q ? "not available yet" : q.rem <= 0 ? "month closed" : (q.loss || 0) > 0 ? `${sar(q.loss)} over the limit` : `${sar(q.headroom)} under the limit`;
  const range = (q: HistoryProjection) => q.avgLo != null && q.avgHi != null && q.rem > 0 ? `, likely between ${sar(q.lossLo)} and ${sar(q.lossHi)}` : "";
  const next = hp
    ? `Expected by ${shortDay(DIM)}, from the last 3 months: ${endText(hp)}${(hp.loss || 0) > 0 ? range(hp) : ""}. ${lm ? `${lm.name} ended ${(lm.loss || 0) > 0 ? `${sar(lm.loss)} over the limit` : `${sar(lm.headroom)} under the limit`} · ` : ""}Pace since ${shortDay(1)}: ${endText(m.since1)}.`
    : `By ${shortDay(DIM)}: last 7 days ${endText(m.last7)} · since ${shortDay(1)} ${endText(m.since1)}.`;
  const snaps = c.x?.snaps, firstSnap = snap && snaps?.length ? snaps[0] : null, known = rows.filter((q) => q.known).length;
  const histDays = hp ? hp.months.map((x) => x.slice(0, 3)).join(", ") + (c.sel.group === "OPD_ER" ? " · same weekdays" : " · night price") : hs.loading ? "Loading the past months…" : hs.error ? "Past months not loaded" : "No past months";
  const cols: { key: ForecastBasis | "hist" | "lastMonth"; name: string; q: Projection | null; days: string }[] = [
    ...(fromLines ? [{ key: "hist" as const, name: "Last 3 months", q: hp, days: histDays }] : []),
    ...(fromLines ? [{ key: "lastMonth" as const, name: lm ? `${lm.name} (actual)` : "Last month", q: lm as Projection | null, days: lm ? `How it ended · ${lm.days} days` : hs.loading ? "Loading the past months…" : "Not loaded" }] : []),
    ...(fromLines ? [] : [{ key: "last7" as const, name: "Last 7 days", q: m.last7, days: !m.last7 ? "Needs two snapshots" : snaps ? `Change ${shortDay(c.asof - m.last7.window)} → ${shortDay(c.asof)}` : `${shortDay(c.asof - m.last7.window + 1)} – ${shortDay(c.asof)}` }]),
    { key: "since1", name: `Since ${shortDay(1)}`, q: m.since1, days: `Pace of ${c.asof} ${c.asof === 1 ? "day" : "days"}` },
  ];
  const allowed = (q: Projection) => (q.rem > 0 ? (r.limit * q.N - m.C) / q.rem : null);
  // Rows: [label, today, at each pace]. "Per day" compares the charge a day with the most that still ends within the limit.
  type FcRow = [string, ReactNode, (q: Projection) => ReactNode];
  const red = (v: number | null) => <b className={(v || 0) > r.limit ? "t-red" : ""}>{avg(v)}</b>;
  const fcTotal: FcRow[] = [
    [nights ? "Average a night" : "Average", red(m.avg), (q) => <>{red(q.avg)}{rangeOf(q, avg, "avgLo", "avgHi")}</>],
    ["Used %", pct(m.util), (q) => pct(q.util)],
    ["Loss", sar(m.loss), (q) => <>{sar(q.loss)}{rangeOf(q, sar, "lossLo", "lossHi")}</>],
    ["Status", <StatusChip s={m.status} sm />, (q) => <StatusChip s={q.status} sm />],
  ];
  const fcDay: FcRow[] = [
    [`New ${w} a day`, "—", (q) => q.newPerDay.toFixed(1)],
    ["Charge a day", "—", (q) => <b className={allowed(q) != null && q.chargePerDay > Math.max(0, allowed(q)!) ? "t-red" : ""}>{sar(q.chargePerDay)}</b>],
    ["Allowed a day", "—", (q) => { const a = allowed(q); return a == null ? "—" : a > 0 ? sar(a) : <span className="t-red">None left</span>; }],
  ];
  const used = (k: ForecastBasis | "hist" | "lastMonth") => (fromLines ? k === "hist" : k !== "hist" && k !== "lastMonth" && (m.basis === k || m.basis === "both"));
  const rangeOf = (q: Projection, f: (a: number) => string, lo: keyof HistoryProjection, hi: keyof HistoryProjection) => {
    const h = q as HistoryProjection;
    return h.avgLo != null && h.avgHi != null && h.rem > 0 ? <small className="fc-d" style={{ display: "block" }}>{f(h[lo] as number)} – {f(h[hi] as number)}</small> : null;
  };
  // Today, for the first column of the forecast table.
  // All figures: to date, and month-end at each pace.
  const L7 = fromLines ? (lm as Projection | null) : m.last7, S1 = m.since1, both = (f: (q: Projection) => string): string[] => [L7 ? f(L7) : "—", S1 ? f(S1) : "—", ...(fromLines ? [hp ? f(hp) : "—"] : [])];
  const tbl: string[][] = [
    [`New ${w} a day`, "", ...both((q) => q.newPerDay.toFixed(1))], ["Charge a day", "", ...both((q) => sar(q.chargePerDay))],
    [unitWord(g), int(m.N), ...both((q) => int(q.N))], ["Charge", sar(m.C), ...both((q) => sar(q.C))], [avgWord(g), avg(m.avg), ...both((q) => avg(q.avg))],
    ["Limit total", sar(m.ceiling), ...both((q) => sar(q.ceiling))], ["Used %", pct(m.util), ...both((q) => pct(q.util))], ["Room left", sar(m.headroom), ...both((q) => sar(q.headroom))], ["Loss (not claimable)", sar(m.loss), ...both((q) => sar(q.loss))],
  ];
  const total = rows.reduce((a, q) => a + q.charge, 0), canDay = c.perms.screens.includes("drill") && !fromLines;
  const sev = m.status === "nodata" ? "nodata" : worse(m.status, ps);
  // From Overview (hidden while there is one limit): open alerts of this limit, and source values left out (Admin).
  const openHere = c.alerts.filter((a) => c.isOpen(a) && a.accountId === c.sel.accountId && (a.buId === c.sel.buId || a.buId === "All") && a.group === g).length;
  const unmappedRows = c.unmapped.codes.reduce((a, u) => a + u.visits, 0);
  const openDay = (d: number) => { c.resetDrill({ from: d, to: d }); c.go("drill"); };
  return (
    <>
      {head}
      <div className={"say " + sev}><span className="ic"><Icon name={sev === "green" ? "checkCircle" : sev === "nodata" ? "clock" : "alert"} size={22} /></span><div style={{ flex: 1 }}><h2>{title}</h2>{m.status === "nodata" ? <p>{now}</p> : <p>{next}</p>}</div><div className="say-side">{openHere > 0 && <button type="button" className="chip bad sm" onClick={() => { c.setAlertTab("alerts"); c.go("alerts"); }}>{openHere} open {openHere === 1 ? "alert" : "alerts"}</button>}{m.status !== "nodata" && (hp ? <Chip tone="brand" sm icon="trend">Based on the last 3 months</Chip> : m.basis && <Chip tone="brand" sm icon="trend">{basisLabel(m.basis)}</Chip>)}</div></div>
      {/* The unmapped values are of the SQL summary: they leave nothing out of the service lines. */}
      {c.perms.editSetup && c.unmapped.codes.length > 0 && !fromLines && (
        <button type="button" className="slim-link" data-unmapped-link onClick={() => c.go("settings")}>
          <Icon name="link" size={16} /><span><b>{c.unmapped.codes.length} source value{c.unmapped.codes.length === 1 ? "" : "s"} not mapped</b> · {int(unmappedRows)} {snap ? "snapshot rows" : "visits"} left out · Map in Settings</span><Icon name="chevronRight" size={16} />
        </button>
      )}
      <KeyStrip />
      <div className="grid-2 eq">
        <Card title={`Month-end forecast · ${shortDay(DIM)}`} icon="trend" actions={<HintIcon text={fromLines ? "Last 3 months (used for the status): each day left is expected to bring what the same weekday brought near the same date in the last 3 full months, scaled to how this month compares so far (INP and ICU: nights at this month's pace, priced half at this month's average and half at the past months' average). The range below the figure is how far this method was off in those months at this point of the month: 8 in 10 cases fall inside it. Tested on September to November, it was about twice as close as the two simple paces. Last month (actual): how the last full month really ended, against today's limit, for comparison. Since 1st continues this month's simple pace, easy to check by hand." : "Each pace is continued to the end of the month. The last 7 days react to this week; the pace since the first day of the month is steadier. New patients slow down during the month while charges keep coming, so the last-7-days average usually rises. The status uses the worse of the two. Allowed a day: the most charge a day that still ends within the limit."} />}>
          <div className="tw"><table className="dt compact fc-table" data-forecast>
            <thead><tr><th></th>{/* No "Today" column: the cards above show the month to date. */}{cols.map((x) => <th key={x.key} className={"n" + (used(x.key) ? " fc-on" : "")}><span className="fc-h">{x.name}{used(x.key) && m.basis !== "both" && <Chip tone="brand" sm>Status</Chip>}</span><small className="fc-d">{x.days}</small></th>)}</tr></thead>
            <tbody>{[["", fcTotal], ["Per day", fcDay]].map(([sec, list]) => [
              sec ? <tr key={sec as string} className="fc-sec"><td colSpan={1 + cols.length}>{sec as string}</td></tr> : null,
              ...(list as FcRow[]).map(([label, , f]) => <tr key={label}><td>{label}</td>{cols.map((x) => <td key={x.key} className={"n" + (used(x.key) ? " fc-on" : "")}>{x.q ? f(x.q) : "—"}</td>)}</tr>),
            ])}</tbody>
          </table></div>
        </Card>
        {snap ? (
          <Card className="fill-card" title="Charges by specialty" icon="pie" sub={c.detail.date ? undefined : "No details for this day."}>
            <div className="fill-scroll"><RankedShareBars top={Infinity} rows={snapSpec.map((q) => ({ label: q.v || "Not recorded", value: q.charge, sub: `${int(q.rows)} rows` }))} total={snapSpec.reduce((a, q) => a + q.charge, 0)} onPick={canDay ? (v) => { c.resetDrill({ view: "spec", open: { ["/spec:" + v]: 1 } }); c.go("drill"); } : undefined} /></div>
          </Card>
        ) : (
          <Card className={fromLines ? "fill-card" : undefined} title="Which specialties move the average" icon="pie" sub="SAR above (+) or below (−) the limit">
            {/* Service lines have every specialty: the list scrolls inside the card, beside the forecast. */}
            <div className={fromLines ? "fill-scroll" : undefined}><PushBars rows={specRows.map((q) => ({ v: q.v, label: q.v || "Not recorded", contribution: q.contribution }))} onPick={canDay && c.perms.cuts.includes("doc") ? (v) => { c.resetDrill({ view: "spec", open: { ["/spec:" + v]: 1 } }); c.go("drill"); } : undefined} /></div>
          </Card>
        )}
      </div>
      <Card title="Day by day" icon="calendar" actions={<Segmented label="Daily chart" value={mode} onChange={setMode} options={[["charge", "Charge"], ["n", nights ? "Nights" : "Patients"], ["cum", "Average"]]} />}>
        {mode === "cum" ? <TrendChart rows={rows} limits={limits} unitLabel={avgWord(g).toLowerCase()} /> : snap && !known ? <Empty title="No daily figures yet" icon="calendar">A day needs a snapshot on it and on the day before. The first snapshot is {firstSnap ? shortDay(firstSnap) : "not loaded yet"}.</Empty> : <DayBars rows={rows} mode={mode} unitLabel={unitWord(g)} onDay={canDay && !snap ? openDay : undefined} />}
        {mode !== "cum" && !(snap && !known) && <p className="note">Busy day: more than {r.rush}% of the average volume of the days before.{snap ? ` Volume is new ${nights ? "patient-nights" : "unique patients"} that day.` : canDay && " Select a bar to see that day in Drill-down."}</p>}
      </Card>
      {/* The stays come from patient-level night stays; the SQL snapshots have no stays, only the month's patient-nights. */}
      {nights && !snap && (
        <Card title={`${GROUP_LABEL[g]} stays: charges ÷ patient-nights`} icon="bed" sub={`Each row is one patient: nights spent in ${GROUP_LABEL[g]} units and the charges attributed to those units by the unit code on each line. Only patients with at least one night are listed; Patients lists everyone with a charge. For information only: the limit applies to the whole account.`}>
          <Paged rows={stays} size={15}>{(vis) => (
            <div className="tw"><table className="dt compact" data-stays><thead><tr><th>Patient ID</th><th>Units</th><th>Nights</th><th className="n">Patient-nights</th><th className="n">Charge (SAR)</th><th className="n">Average per patient-night</th><th>Against limit</th></tr></thead>
              <tbody>{vis.map((s) => { const a = s.nights ? s.charge / s.nights : null; return <tr key={s.patientId} data-patient={s.patientId}><td className="nw"><b>{s.patientId}</b></td><td>{s.unitCodes.join(", ")}</td><td className="nw">{shortDay(s.firstNight)} – {shortDay(s.lastNight)}</td><td className="n">{s.nights}</td><td className="n">{int(s.charge)}</td><td className="n"><b>{avg(a)}</b></td><td>{a != null && a > r.limit ? <span className="t-red">Above {int(r.limit)}</span> : <span className="t-green">Below {int(r.limit)}</span>}</td></tr>; })}</tbody></table></div>
          )}</Paged>
          <div className="recon"><span>{int(stays.filter((s) => s.nights && s.charge / s.nights > r.limit).length)} of {int(stays.length)} patients average above the limit per night. Rule total: {sar(m.C)} ÷ {int(m.N)} patient-nights = <b>{avg(m.avg)}</b>.</span></div>
        </Card>
      )}
      <details className="card more">
        <summary><Icon name="chevronDown" size={16} />All figures and how they are calculated</summary>
        <div className="tw"><table className="dt compact" data-figures><thead><tr><th></th><th className="n">To date</th><th className="n">{fromLines ? (lm ? `${lm.name} · actual` : "Last month · actual") : `${shortDay(DIM)} · last 7 days`}</th><th className="n">{shortDay(DIM)} · since {shortDay(1)}</th>{fromLines && <th className="n">{shortDay(DIM)} · last 3 months</th>}</tr></thead>
          <tbody>{tbl.map((q) => <tr key={q[0]}><td>{q[0]}</td><td className="n">{q[1] || "—"}</td><td className="n">{q[2]}</td><td className="n">{q[3]}</td>{fromLines && <td className="n">{q[4]}</td>}</tr>)}<tr><td>Status</td><td className="n"><StatusChip s={m.status} sm /></td><td className="n">{L7 ? <StatusChip s={L7.status} sm /> : "—"}</td><td className="n">{S1 ? <StatusChip s={S1.status} sm /> : "—"}</td>{fromLines && <td className="n">{hp ? <StatusChip s={hp.status} sm /> : "—"}</td>}</tr></tbody></table></div>
        <ul className="plain">
          {fromLines && <li>Month-end forecast, last 3 months ({hp ? hp.months.join(", ") : hs.loading ? "loading" : "not available"}): {nights ? "nights keep the pace since the 1st, and each future night is priced half at this month's average and half at the average of those months, because one long stay can move a month a lot" : "each day left brings what the same weekday brought near the same date in those months (new patients and charge), scaled to how this month compares with them so far. New patients slow down during the month and Fridays are quiet; this method keeps both"}. The range is how far the method was off in those months at the same point of the month (8 in 10 cases fall inside it). Tested on September to November 2026, its month-end average was off by about {nights ? (g === "ICU" ? "3.5%" : "4.7%") : "4%"}, against {nights ? (g === "ICU" ? "3 to 4%" : "9%") : "8.5 to 9.5%"} for the simple paces. It decides the expected status on this screen.</li>}
          {fromLines && <li>Figures come from the service lines (Service Line table), 1 to {shortDay(c.asof)}: company share, services on the exclusion list not counted. A patient is new on the first day they have a line this month. INP and ICU nights are the Accommodation lines.</li>}
          {snap && <li>Figures come from the SQL snapshots (Charge Per Unique Patient), {c.snapKind === "dataverse" ? "loaded daily into Dataverse by the Dataflow" : "a test copy built from the demo data"}. Each snapshot is the month to date on its DataDate; snapshots are never added together.{snapDay ? "" : " There is no snapshot for this day: the figures are spread evenly between the snapshots before and after it."}</li>}
          {snap && <li>A daily figure is the change between the snapshot of that day and the day before: new {nights ? "patient-nights" : "unique patients"} and charge added that day. A day without both snapshots shows no daily figure; the running average shows on snapshot days.</li>}
          {g === "OPD_ER" && snap ? <li>One limit covers OPD and ER. SQL counts each patient once across OPD and ER.</li> : g === "OPD_ER" ? <li>One limit covers OPD and ER. A patient seen in both counts once ({int(tot.bothOpdEr)} such patients so far), and the charges of both are added.</li> : snap ? <li>{GROUP_LABEL[g]} has its own limit. The denominator is the Patient Nights of the snapshot (Charge Per Unique Patient), and the charge is the charge of the {GROUP_LABEL[g]} rows.</li> : <li>{GROUP_LABEL[g]} has its own limit. The denominator is patient-nights from night stays. Charges are attributed to {GROUP_LABEL[g]} by the unit code on each charge line.</li>}
          <li>Average = charge ÷ {w}. Limit total = {w} × limit. Used % = average ÷ limit. Loss = charge above the limit total.</li>
          <li>Warning from {r.amber}% of the limit, Over limit from {r.red}%. A status needs at least {r.min} {w}.</li>
          {fromLines && <li>{lm ? lm.name : "Last month"} (actual): how the last full month really ended, measured against today's limit. It is a comparison, not a forecast: months differ from each other by up to 15%.</li>}
          {!fromLines && <li>Two forecasts continue a pace for the {p.rem} days left: the last {m.last7?.window ?? 7} days, and every day since {shortDay(1)} (new {w} and charge per day). The month-end status uses the worse of the two. Recovery-plan attendees are left out of the pace.</li>}
        </ul>
        <h3 style={{ margin: "14px 0 8px", fontSize: 14 }}>Daily table</h3>
        <div className="tw"><table className="dt compact" data-days><thead><tr><th>Day</th><th className="n">{snap ? (nights ? "New patient-nights" : "New unique patients") : unitWord(g)}</th><th className="n">Charge (SAR)</th><th className="n">Daily average</th><th className="n">Running average</th><th className="n">Volume against usual</th>{canDay && <th></th>}</tr></thead>
          <tbody>{(firstSnap ? rows.filter((q) => q.day >= firstSnap) : rows).map((q) => <tr key={q.day}><td className="nw"><b>{shortDay(q.day)}</b>{snap && !q.known && <span className="sub">{q.snap ? (q.day === firstSnap ? `First snapshot: 1 – ${shortDay(q.day)}` : "No snapshot the day before") : "No snapshot"}</span>}</td><td className="n">{q.known ? int(q.n) : "—"}</td><td className="n">{q.known ? int(q.charge) : "—"}</td><td className="n">{avg(q.avg)}</td><td className="n">{avg(q.cum)}</td><td className="n">{q.ratio == null ? "—" : Math.round(q.ratio * 100) + "%"}{q.rush ? " Busy day" : ""}</td>{canDay && <td className="n">{snap ? "" : <button className="link" onClick={() => openDay(q.day)}>See day</button>}</td>}</tr>)}</tbody></table></div>
        <div className="recon"><Check ok={Math.round(total) === Math.round(m.C)}>daily charges add up to {sar(m.C)}</Check><span className="note">Rule {r.id} in force on {iso(c.asof)}.</span></div>
      </details>
    </>
  );
}
