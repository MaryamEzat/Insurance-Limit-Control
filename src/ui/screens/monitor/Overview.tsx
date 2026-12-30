import { useMemo, useState } from "react";
import { fmtDay } from "../../../domain/calendar";
import { GROUP_LABEL, GROUP_UNIT, LIMIT_GROUPS } from "../../../domain/constants";
import { basisLabel, evaluate, ruleOnDay, type Evaluation } from "../../../domain/engine/limits";
import { ruleKey } from "../../../domain/engine/readModel";
import { int, pct, sar } from "../../../domain/format";
import type { LimitGroup, LimitRule } from "../../../domain/types";
import { useData } from "../../../state/AppStore";
import { AlertTypeChip, Card, Chip, Kpi, PageHead, StatusChip } from "../../components/primitives";
import { Icon } from "../../icons";
import { COLOR_OF } from "../../components/primitives";

interface Cell { accountId: string; buId: string; group: LimitGroup; rule: LimitRule | null; m: Evaluation | null }

export function Overview() {
  const c = useData();
  const is = (k: "accountId" | "buId" | "group", v: string) => c.ov[k] === "All" || c.ov[k] === v;
  const accts = c.data.setup.accounts.filter((a) => a.active && is("accountId", a.id));
  // "All": the units the data has. One unit chosen in the filter bar: that unit, even when the source has no figures for it (a note above says so).
  const bus = (c.ov.buId === "All" ? c.data.bus : c.buChoices).filter((b) => b.active && (c.role.buId ? b.id === c.role.buId : is("buId", b.id)));
  const groups = LIMIT_GROUPS.filter((g) => is("group", g));
  const cells: Cell[] = useMemo(() => {
    const out: Cell[] = [];
    accts.forEach((a) => bus.forEach((b) => groups.forEach((g) => {
      const rule = ruleOnDay(c.data.setup, a.id, b.id, g, c.asof);
      out.push({ accountId: a.id, buId: b.id, group: g, rule, m: rule ? evaluate(c.indexOf(ruleKey(a.id, b.id, g)), rule, c.asof, c.data.setup.general.forecastMethod) : null });
    })));
    return out;
  }, [accts.map((a) => a.id).join(), bus.map((b) => b.id).join(), groups.join(), c.indexOf, c.asof, c.data.setup]);
  const live = cells.filter((x) => x.m && !c.noSource(x.group));
  const n = (s: string) => live.filter((x) => x.m!.status === s).length;
  const exposure = live.reduce((a, x) => a + (x.m!.proj?.loss || 0), 0);
  const loss = live.reduce((a, x) => a + (x.m!.loss || 0), 0);
  const recent = c.alerts.filter((a) => (!c.role.buId || a.buId === c.role.buId) && a.day === c.asof).slice(0, 6);
  const ruleRecent = is("group", "OPD_ER") ? (c.data.ops.ruleAlerts || []).filter((a) => a.day === c.asof) : [];
  const ruleShown = ruleRecent.slice(0, 6 - recent.length);
  const open = (x: Cell) => { c.select(x.accountId, x.buId, x.group); c.go("status"); };
  const unmappedVisits = new Set(c.unmapped.hits.map((h) => h.visitId)).size;
  const unmappedRows = c.unmapped.codes.reduce((a, u) => a + u.visits, 0);

  return (
    <>
      <PageHead title="Overview">
      </PageHead>
      <div className="kpis">
        <Kpi label="Over limit now" value={n("red")} tone="bad" icon="alert" sub={`${n("amber")} Warning · ${n("green")} Within limit · ${n("nodata")} not enough data`} />
        <Kpi label="Expected over limit" value={live.filter((x) => x.m!.projStatus === "red").length} tone="warn" icon="trend" />
        <Kpi label="Loss to date" value={sar(loss)} tone={loss > 0 ? "bad" : "ok"} icon="coins" />
        <Kpi label="Forecast exposure" value={sar(exposure)} tone={exposure > 0 ? "warn" : "ok"} icon="target" />
      </div>
      {c.perms.editSetup && c.unmapped.codes.length > 0 && (
        <button type="button" className="slim-link" data-unmapped-link onClick={() => c.go("settings")}>
          <Icon name="link" size={16} />{c.source === "snapshot"
            ? <span><b>{c.unmapped.codes.length} source value{c.unmapped.codes.length === 1 ? "" : "s"} not mapped</b> · {int(unmappedRows)} snapshot rows left out · Map in Settings</span>
            : <span><b>{c.unmapped.codes.length} Dotcare code{c.unmapped.codes.length === 1 ? "" : "s"} not mapped</b> · {int(unmappedVisits)} visits left out · Map in Settings</span>}<Icon name="chevronRight" size={16} />
        </button>
      )}
      <LimitTable cells={cells} groups={groups} open={open} />
      <Card title={`Alerts raised on ${fmtDay(c.asof)}`} icon="bell">
          {!recent.length && !ruleRecent.length ? <p className="note">No alerts were raised on this day.</p> : (
            <div className="tw"><table className="dt compact"><thead><tr><th>Alert</th><th>Type</th><th>Where</th></tr></thead>
              <tbody>{recent.map((a) => <tr key={a.id}><td className="code">{a.id}</td><td><AlertTypeChip t={a.type} sm /></td><td>{c.names.account(a.accountId)} · {c.names.bu(a.buId)} · {GROUP_LABEL[a.group]}</td></tr>)}{ruleShown.map((a) => <tr key={a.id}><td className="code">{a.id}</td><td><Chip tone={a.direction === "above" ? "warn" : "info"} sm>{a.direction === "above" ? "Above target" : "Below target"}</Chip></td><td>{GROUP_LABEL.OPD_ER} · {a.ruleName}<span className="sub">{a.trigger}</span></td></tr>)}</tbody></table></div>
          )}
          {ruleRecent.length > ruleShown.length && <button type="button" className="link" onClick={() => { c.setAlertTab("alerts"); c.go("alerts"); }}>Show all {recent.length + ruleRecent.length} in Alerts</button>}
      </Card>
    </>
  );
}

/**
 * Limits by account and business unit (change 7): one compact table, worst first, instead of a card per rule.
 * Each cell: Used % and status, a bar with a marker at 100% of the limit, and the month-end forecast.
 */
function LimitTable({ cells, groups, open }: { cells: Cell[]; groups: LimitGroup[]; open: (x: Cell) => void }) {
  const c = useData();
  const rowsAll = useMemo(() => {
    const by = new Map<string, Cell[]>();
    cells.forEach((x) => { const k = x.accountId + "|" + x.buId; by.set(k, (by.get(k) || []).concat([x])); });
    const top = (r: Cell[], f: (m: Evaluation) => number | null | undefined) => Math.max(-1, ...r.map((x) => (x.m ? f(x.m) ?? -1 : -1)));
    return [...by.values()].sort((p, q) => top(q, (m) => m.util) - top(p, (m) => m.util) || top(q, (m) => m.proj?.util) - top(p, (m) => m.proj?.util));
  }, [cells]);
  const many = rowsAll.length > 25;
  const [onlyRisk, setOnlyRisk] = useState<boolean | null>(null);
  const risky = onlyRisk ?? many;
  const rows = risky ? rowsAll.filter((r) => r.some((x) => x.m && (x.m.status === "amber" || x.m.status === "red"))) : rowsAll;
  const rules = cells.map((x) => x.rule).filter((r): r is LimitRule => !!r);
  const same = rules.length > 0 && rules.every((r) => r.amber === rules[0].amber && r.red === rules[0].red);
  const hint = same ? `Within limit below ${rules[0].amber}% · Warning ${rules[0].amber}–${(rules[0].red - 0.1).toFixed(1)}% · Over limit ${rules[0].red}% and above.` : "Thresholds per rule.";
  const per = (g: LimitGroup) => (GROUP_UNIT[g] === "night" ? "per patient-night" : "per unique patient");
  return (
    <Card title="Limits by account and business unit" icon="grid" sub={`Select a cell to open its Limit status. ${hint}`}
      actions={(many || onlyRisk) && <label className="check"><input type="checkbox" role="switch" aria-label="Show only Warning and Over limit" checked={risky} onChange={(e) => setOnlyRisk(e.target.checked)} />Show only Warning and Over limit</label>}>
      {!rows.length ? <p className="note">No limit is at Warning or Over limit in this filter.</p> : (
        <div className={"tw" + (many ? " sticky-head" : "")}><table className="dt ov-table" data-overview>
          <thead><tr><th className="ov-name">Account · Business unit</th>{groups.map((g) => <th key={g}>{GROUP_LABEL[g]} · {per(g)}</th>)}</tr></thead>
          <tbody>{rows.map((r) => {
            const a = r[0];
            return (
              <tr key={a.accountId + a.buId} data-row={`${a.accountId}|${a.buId}`}>
                <td className="ov-name"><b>{c.names.account(a.accountId)}</b><span className="sub">{c.names.bu(a.buId)}</span></td>
                {groups.map((g) => {
                  const x = r.find((q) => q.group === g)!;
                  if (c.noSource(g)) return <td key={g} className="ov-cell" data-no-source><span className="ov-top"><b>—</b><Chip sm>No data source yet</Chip></span></td>;
                  if (!x.rule || !x.m) return <td key={g} className="ov-cell">{c.perms.editSetup ? <button type="button" className="link t-muted" onClick={() => c.go("rules")?.set("add", { accountId: x.accountId, buId: x.buId, group: g })}>No rule</button> : <span className="t-muted">No rule</span>}</td>;
                  const m = x.m;
                  if (m.status === "nodata") return <td key={g} className="ov-cell"><button type="button" className="ov-btn" data-cell={`${x.accountId}|${x.buId}|${g}`} aria-label={`Open ${c.names.account(x.accountId)} ${c.names.bu(x.buId)} ${GROUP_LABEL[g]}`} onClick={() => open(x)}><span className="ov-top"><b>—</b><Chip sm>Not enough data</Chip></span></button></td>;
                  const w = Math.min(m.util || 0, 1.1) / 1.1 * 100;
                  return (
                    <td key={g} className="ov-cell">
                      <button type="button" className="ov-btn" data-cell={`${x.accountId}|${x.buId}|${g}`} aria-label={`Open ${c.names.account(x.accountId)} ${c.names.bu(x.buId)} ${GROUP_LABEL[g]}`} onClick={() => open(x)}>
                        <span className="ov-top"><b>{pct(m.util)}</b><StatusChip s={m.status} sm /></span>
                        <span className="ov-bar"><i style={{ width: w + "%", background: COLOR_OF[m.status] }} /><em /></span>
                        <span className="ov-fc" title={m.basis ? basisLabel(m.basis) : undefined}>Month-end forecast <b style={{ color: COLOR_OF[m.projStatus] }}>{m.projStatus === "nodata" ? "—" : pct(m.proj?.util)}</b></span>
                      </button>
                    </td>
                  );
                })}
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
    </Card>
  );
}
