import { useMemo } from "react";
import { GROUP_LABEL, GROUP_UNIT, LIMIT_GROUPS } from "../../../domain/constants";
import { evaluate, ruleOnDay } from "../../../domain/engine/limits";
import { ruleKey } from "../../../domain/engine/readModel";
import { avg, int, pct, sar } from "../../../domain/format";
import { useData } from "../../../state/AppStore";
import { HBar } from "../../components/charts";
import { Button, Card, Kpi, PageHead, StatusChip } from "../../components/primitives";

/** Insurance portfolio: each contract's own exposure. One account's room left never offsets another's loss. */
export function Portfolio() {
  const c = useData();
  const is = (k: "accountId" | "buId" | "group", v: string) => c.ov[k] === "All" || c.ov[k] === v;
  const rows = useMemo(() => {
    const out: { accountId: string; buId: string; group: (typeof LIMIT_GROUPS)[number]; ruleId: string; limit: number; m: ReturnType<typeof evaluate> }[] = [];
    c.data.setup.accounts.filter((a) => a.active && is("accountId", a.id)).forEach((a) => c.data.bus.filter((b) => b.active && is("buId", b.id) && (!c.role.buId || b.id === c.role.buId)).forEach((b) => LIMIT_GROUPS.filter((g) => is("group", g)).forEach((g) => {
      const r = ruleOnDay(c.data.setup, a.id, b.id, g, c.asof);
      if (r) out.push({ accountId: a.id, buId: b.id, group: g, ruleId: r.id, limit: r.limit, m: evaluate(c.indexOf(ruleKey(a.id, b.id, g)), r, c.asof, c.data.setup.general.forecastMethod) });
    })));
    return out;
  }, [c.data.setup, c.data.bus, c.ov, c.indexOf, c.asof]);
  const byAcct = c.data.setup.accounts.filter((a) => rows.some((r) => r.accountId === a.id)).map((a) => {
    const rs = rows.filter((r) => r.accountId === a.id);
    return { a, rs, exposure: rs.reduce((s, r) => s + (r.m.proj?.loss || 0), 0), loss: rs.reduce((s, r) => s + (r.m.loss || 0), 0), headroom: rs.reduce((s, r) => s + Math.max(0, r.m.proj?.headroom || 0), 0) };
  });
  const combined = byAcct.reduce((s, x) => s + x.exposure, 0), maxE = Math.max(1, ...byAcct.map((x) => x.exposure));
  return (
    <>
      <PageHead title="Portfolio" sub="Forecast exposure per contract. Each rule has its own non-negative gap: unused room left in one account, BU or department cannot offset another's loss." />
      <div className="kpis">
        <Kpi label="Combined forecast exposure" value={sar(combined)} tone={combined ? "warn" : "ok"} icon="briefcase" sub={`${rows.length} rules in this filter`} />
        <Kpi label="Loss to date" value={sar(byAcct.reduce((s, x) => s + x.loss, 0))} tone="bad" icon="alert" sub="Month to date, all rules" />
        <Kpi label="Rules expected over limit" value={rows.filter((r) => r.m.projStatus === "red").length} tone="warn" icon="trend" sub={`${rows.filter((r) => r.m.status === "red").length} over limit now`} />
      </div>
      <Card title="Exposure by account" icon="briefcase">
        <div className="tw"><table className="dt"><thead><tr><th>Account</th><th className="n">Rules</th><th className="n">Loss to date</th><th className="n">Forecast exposure</th><th style={{ minWidth: 200 }}></th><th className="n">Forecast room left elsewhere</th></tr></thead>
          <tbody>{byAcct.map((x) => <tr key={x.a.id}><td><b>{x.a.name}</b><span className="sub">Dotcare {x.a.dotcareCode}</span></td><td className="n">{x.rs.length}</td><td className="n">{sar(x.loss)}</td><td className="n"><b className={x.exposure ? "t-red" : ""}>{sar(x.exposure)}</b></td><td><HBar v={x.exposure} max={maxE} color="var(--status-red)" /></td><td className="n note">{sar(x.headroom)} (not offset)</td></tr>)}</tbody>
          <tfoot><tr><td>Combined</td><td className="n">{rows.length}</td><td className="n">{sar(byAcct.reduce((s, x) => s + x.loss, 0))}</td><td className="n">{sar(combined)}</td><td></td><td></td></tr></tfoot></table></div>
      </Card>
      <WhatIf rows={rows.map((r) => ({ id: r.ruleId + "|" + r.buId, name: `${c.names.account(r.accountId)} · ${c.names.bu(r.buId)} · ${GROUP_LABEL[r.group]}`, unit: GROUP_UNIT[r.group], N: r.m.proj ? r.m.proj.N : r.m.N, C: r.m.proj ? r.m.proj.C : r.m.C, L: r.limit }))} />
      <Card title="Every rule" icon="layers" flush>
        <div className="tw"><table className="dt"><thead><tr><th>Account · BU · Department</th><th>Counted per</th><th className="n">Count</th><th className="n">Average</th><th className="n">Limit</th><th className="n">Used %</th><th>Now</th><th className="n">Forecast used %</th><th>Forecast</th><th className="n">Forecast exposure</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.ruleId + "|" + r.buId}><td><button className="link" onClick={() => { c.select(r.accountId, r.buId, r.group); c.go("status"); }}>{c.names.account(r.accountId)} · {c.names.bu(r.buId)} · {GROUP_LABEL[r.group]}</button></td><td>{GROUP_UNIT[r.group] === "night" ? "Patient-night" : "Unique patient"}</td><td className="n">{int(r.m.N)}</td><td className="n">{avg(r.m.avg)}</td><td className="n">{int(r.limit)}</td><td className="n">{pct(r.m.util)}</td><td><StatusChip s={r.m.status} sm /></td><td className="n">{pct(r.m.proj?.util)}</td><td><StatusChip s={r.m.projStatus} sm /></td><td className="n">{sar(r.m.proj?.loss)}</td></tr>)}</tbody></table></div>
      </Card>
    </>
  );
}

/**
 * What-if (Synapse V7 portfolio): edit forecast count, charge and limit per contract, or add contracts,
 * to test exposure. Session only: nothing is saved to Setup and monitoring figures do not change.
 */
function WhatIf({ rows }: { rows: { id: string; name: string; unit: string; N: number; C: number; L: number }[] }) {
  const c = useData(), w = c.whatIf;
  const num = (v: string) => Math.max(1, Math.round(+v || 1));
  const setRow = (id: string, base: { N: number; C: number; L: number }, k: "N" | "C" | "L", v: string) => c.setWhatIf({ ...w, rows: { ...w.rows, [id]: { ...base, ...w.rows[id], [k]: num(v) } } });
  const setExtra = (id: string, k: "name" | "N" | "C" | "L", v: string) => c.setWhatIf({ ...w, extra: w.extra.map((x) => (x.id === id ? { ...x, [k]: k === "name" ? v : num(v) } : x)) });
  const exp = (N: number, C: number, L: number) => Math.max(0, C - N * L);
  const ruleRows = rows.map((r) => ({ ...r, ...(w.rows[r.id] || {}), edited: !!w.rows[r.id] }));
  const combined = ruleRows.reduce((a, r) => a + exp(r.N, r.C, r.L), 0) + w.extra.reduce((a, x) => a + exp(x.N, x.C, x.L), 0);
  const inp = (v: number, on: (v: string) => void, label: string) => <input className="input num" style={{ height: 32, width: 130 }} type="number" min={1} aria-label={label} value={Math.round(v)} onChange={(e) => on(e.target.value)} />;
  return (
    <Card title="What-if: test contract exposure" icon="scale" sub="Edit the forecast count, charge and limit of a contract, or add a contract, to see its exposure. Session only: nothing is saved and monitoring does not change. Each contract keeps its own non-negative gap."
      actions={<><Button size="sm" icon="plus" onClick={() => c.setWhatIf({ ...w, extra: w.extra.concat([{ id: "X-" + Date.now(), name: "New contract", N: 1000, C: 1000000, L: 1000 }]) })}>Add contract</Button><Button size="sm" icon="refresh" onClick={() => c.setWhatIf({ rows: {}, extra: c.scenario.portfolioExtras.map((x) => ({ ...x })) })}>Reset what-if</Button></>}>
      <div className="tw"><table className="dt compact" data-whatif><thead><tr><th>Contract</th><th className="n">Forecast count</th><th className="n">Forecast charge (SAR)</th><th className="n">Limit (SAR)</th><th className="n">Used %</th><th className="n">Exposure</th><th></th></tr></thead>
        <tbody>
          {ruleRows.map((r) => <tr key={r.id} className={r.edited ? "hl" : ""}><td>{r.name}<span className="sub">{r.edited ? "Edited" : "From the forecast"} · per {r.unit === "night" ? "patient-night" : "unique patient"}</span></td><td className="n">{inp(r.N, (v) => setRow(r.id, r, "N", v), r.name + " count")}</td><td className="n">{inp(r.C, (v) => setRow(r.id, r, "C", v), r.name + " charge")}</td><td className="n">{inp(r.L, (v) => setRow(r.id, r, "L", v), r.name + " limit")}</td><td className="n">{pct(r.C / (r.N * r.L), 2)}</td><td className={"n " + (exp(r.N, r.C, r.L) ? "t-red" : "t-green")}>{sar(exp(r.N, r.C, r.L))}</td><td className="n">{r.edited && <Button size="xs" kind="ghost" onClick={() => { const n = { ...w.rows }; delete n[r.id]; c.setWhatIf({ ...w, rows: n }); }}>Undo</Button>}</td></tr>)}
          {w.extra.map((x) => <tr key={x.id} data-extra={x.name}><td><input className="input" style={{ height: 32 }} aria-label="Contract name" value={x.name} onChange={(e) => setExtra(x.id, "name", e.target.value)} /><span className="sub">What-if contract</span></td><td className="n">{inp(x.N, (v) => setExtra(x.id, "N", v), x.name + " count")}</td><td className="n">{inp(x.C, (v) => setExtra(x.id, "C", v), x.name + " charge")}</td><td className="n">{inp(x.L, (v) => setExtra(x.id, "L", v), x.name + " limit")}</td><td className="n">{pct(x.C / (x.N * x.L), 2)}</td><td className={"n " + (exp(x.N, x.C, x.L) ? "t-red" : "t-green")}>{sar(exp(x.N, x.C, x.L))}</td><td className="n"><Button size="xs" kind="ghost" aria-label={"Remove " + x.name} onClick={() => c.setWhatIf({ ...w, extra: w.extra.filter((q) => q.id !== x.id) })}>Remove</Button></td></tr>)}
        </tbody>
        <tfoot><tr><td colSpan={5}>Combined what-if exposure</td><td className="n" data-combined>{sar(combined)}</td><td></td></tr></tfoot></table></div>
    </Card>
  );
}
