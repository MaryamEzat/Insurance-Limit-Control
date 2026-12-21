import { useMemo } from "react";
import { unitLow, valName } from "../../../domain/constants";
import { cut, filterLines } from "../../../domain/engine/drill";
import { avg, int, pct, sar, signed } from "../../../domain/format";
import { useData } from "../../../state/AppStore";
import { HBar } from "../../components/charts";
import { Card, Kpi, PageHead } from "../../components/primitives";
import { KeyStrip, NoRule } from "./common";

const HIGH_COST = 900;

/** Root-cause view (Synapse "Drivers"): associations in the data, not clinical conclusions. */
export function Drivers() {
  const c = useData();
  const L = c.rule?.limit || 0, w = unitLow(c.sel.group);
  const lines = useMemo(() => filterLines(c.x, {}, c.asof), [c.x, c.asof]);
  const spec = useMemo(() => cut(lines, "spec", L), [lines, L]);
  const docs = useMemo(() => (c.perms.cuts.includes("doc") ? cut(lines, "doc", L).slice(0, 8) : []), [lines, L, c.perms.cuts]);
  const services = useMemo(() => {
    const m = new Map<string, { n: number; c: number; unit: number }>();
    lines.forEach((l) => { const s = m.get(l.service) || { n: 0, c: 0, unit: 0 }; s.n++; s.c += l.amount; s.unit = Math.max(s.unit, l.amount); m.set(l.service, s); });
    return [...m.entries()].map(([name, s]) => ({ name, ...s })).sort((a, b) => b.c - a.c);
  }, [lines]);
  if (!c.rule || !c.m) return <><PageHead title="Drivers" sub={c.title} /><NoRule /></>;
  const total = lines.reduce((a, l) => a + l.amount, 0) || 1;
  const high = lines.filter((l) => l.amount >= HIGH_COST).reduce((a, l) => a + l.amount, 0);
  const ret = c.m.retCharge, pos = spec.reduce((a, r) => a + Math.max(0, r.contribution), 0);
  const top = spec[0], maxSvc = services[0]?.c || 1;
  return (
    <>
      <PageHead title="Drivers" sub={`What moves the average for ${c.title}. These are associations in the billed data, not clinical conclusions or proof of a claims error.`} />
      <KeyStrip />
      <div className="kpis">
        <Kpi label="Largest positive contribution" value={top ? top.v || "Not recorded" : "—"} icon="pie" tone={top && top.contribution > 0 ? "bad" : "ok"} sub={top ? `${signed(top.contribution)} SAR across ${int(top.n)} ${w}` : ""} />
        <Kpi label="High-cost services" value={pct(high / total)} icon="coins" tone="warn" sub={`Lines of SAR ${HIGH_COST} or more · ${sar(high)}`} />
        {c.sel.group === "OPD_ER" && <Kpi label="Returning-visit charge" value={pct(ret / total)} icon="refresh" tone="info" sub={`${sar(ret)} adds charge without adding a patient`} />}
        <Kpi label="Offsets" value={sar(spec.filter((r) => r.contribution < 0).reduce((a, r) => a + r.contribution, 0))} icon="scale" tone="ok" sub="Specialties below the limit pull the average down" />
      </div>
      <Card title="Charge variance by specialty" icon="pie" sub={`Contribution = charge − limit × ${w}. Shares use positive contributions only. Negative amounts offset exposure across the account.`} flush>
        <div className="tw"><table className="dt"><thead><tr><th>Specialty</th><th className="n">{c.sel.group === "OPD_ER" ? "Patients" : "Patient-nights"}</th><th className="n">Visits</th><th className="n">Visits per {c.sel.group === "OPD_ER" ? "patient" : "night"}</th><th className="n">SAR per visit</th><th className="n">Average</th><th className="n">Variance (SAR)</th><th>Share of excess</th></tr></thead>
          <tbody>{spec.map((r) => <tr key={r.v}><td><button className="link" onClick={() => { c.resetDrill({ view: "spec", open: { ["/spec:" + r.v]: 1 } }); c.go("drill"); }}>{r.v || "Not recorded"}</button></td><td className="n">{int(r.n)}</td><td className="n">{int(r.visits)}</td><td className="n">{r.n ? (r.visits / r.n).toFixed(2) : "—"}</td><td className="n">{r.visits ? int(r.charge / r.visits) : "—"}</td><td className="n">{avg(r.avg)}</td><td className={"n " + (r.contribution > 0 ? "t-red" : "t-green")}>{signed(r.contribution)}</td><td style={{ minWidth: 160 }}><div style={{ display: "flex", gap: 8, alignItems: "center" }}><HBar v={Math.max(0, r.contribution)} max={pos} color="var(--status-red)" /><span className="nw">{r.share != null ? pct(r.share) : "—"}</span></div></td></tr>)}</tbody></table></div>
      </Card>
      <div className="grid-2">
        <Card title="Service mix" icon="layers" sub="Billed services by charge. High-cost services are SAR 900 or more per line.">
          <div className="tw"><table className="dt compact"><thead><tr><th>Service</th><th className="n">Lines</th><th className="n">Charge (SAR)</th><th>Share</th></tr></thead>
            <tbody>{services.slice(0, 14).map((s) => <tr key={s.name}><td>{s.name}{s.unit >= HIGH_COST && <span className="sub">High cost</span>}</td><td className="n">{int(s.n)}</td><td className="n">{int(s.c)}</td><td style={{ minWidth: 140 }}><div style={{ display: "flex", gap: 8, alignItems: "center" }}><HBar v={s.c} max={maxSvc} /><span className="nw">{pct(s.c / total)}</span></div></td></tr>)}</tbody></table></div>
        </Card>
        {docs.length > 0 ? (
          <Card title="Doctors with the largest contribution" icon="users" sub="Doctor-level figures are review triggers, not caps. Clinical Governance approves wording before doctor-level alerts are used.">
            <div className="tw"><table className="dt compact"><thead><tr><th>Doctor</th><th className="n">{c.sel.group === "OPD_ER" ? "Patients" : "Nights"}</th><th className="n">Average</th><th className="n">Variance (SAR)</th></tr></thead>
              <tbody>{docs.map((d) => <tr key={d.v}><td>{valName(d.v)}</td><td className="n">{int(d.n)}</td><td className="n">{avg(d.avg)}</td><td className={"n " + (d.contribution > 0 ? "t-red" : "t-green")}>{signed(d.contribution)}</td></tr>)}</tbody></table></div>
          </Card>
        ) : <Card title="Doctors" icon="users"><p className="note">Doctor-level figures are not shown for this role.</p></Card>}
      </div>
    </>
  );
}
