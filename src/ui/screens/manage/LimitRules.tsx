import { useEffect, useState, type ReactNode } from "react";
import { fmtDay, fmtISO, iso } from "../../../domain/calendar";
import { GROUP_LABEL, GROUP_UNIT, LIMIT_GROUPS } from "../../../domain/constants";
import { ruleOnDay } from "../../../domain/engine/limits";
import { int } from "../../../domain/format";
import type { LimitGroup } from "../../../domain/types";
import { useData, useViewState } from "../../../state/AppStore";
import { Button, Card, Chip, Empty, Field, PageHead, Segmented, Select } from "../../components/primitives";
import { RuleForm } from "./SetupForms";

const per = (g: LimitGroup) => (GROUP_UNIT[g] === "night" ? "per patient-night" : "per unique patient");

/** Settings › Limit rules (admin only). One rule per account, business unit (or all) and limit group. */
export function LimitRules() {
  const c = useData(), s = c.data.setup;
  const [form, setForm] = useState<ReactNode>(null);
  const close = () => setForm(null);
  const [acct, setAcct] = useViewState("account", "All");
  const [grp, setGrp] = useViewState<LimitGroup | "All">("group", "All");
  const [expired, setExpired] = useViewState("expired", false);
  // Opened from an Overview "No rule" cell: start Add rule with that account, BU and group.
  const [preset, setPreset] = useViewState<{ accountId: string; buId: string; group: LimitGroup } | null>("add", null);
  useEffect(() => { if (preset) { setForm(<RuleForm preset={preset} onClose={close} />); setPreset(null); } }, []);
  const today = iso(c.asof);
  const isExpired = (r: (typeof s.rules)[number]) => r.status !== "Active" || (!!r.to && r.to < today);
  const rules = s.rules.filter((r) => (acct === "All" || r.accountId === acct) && (grp === "All" || r.group === grp) && (expired || !isExpired(r)));
  return (
    <>
      <PageHead title="Limit rules" />
      <Card title="Limit rules" icon="gauge"
        actions={<Button kind="primary" icon="plus" onClick={() => setForm(<RuleForm onClose={close} />)}>Add rule</Button>}>
        <div className="toolbar">
          <Select label="Account" search value={acct} onChange={setAcct} options={[["All", "All accounts"] as [string, string]].concat(s.accounts.map((a) => [a.id, a.name] as [string, string]))} />
          <Field label="Limit group" float="fixed"><Segmented label="Limit group" value={grp} onChange={setGrp} options={([["All", "All"]] as [LimitGroup | "All", string][]).concat(LIMIT_GROUPS.map((g) => [g, GROUP_LABEL[g]] as [LimitGroup, string]))} /></Field>
          <Field label="Show expired" float="fixed"><label className="check box"><input type="checkbox" role="switch" aria-label="Show expired" checked={expired} onChange={(e) => setExpired(e.target.checked)} />{expired ? "On" : "Off"}</label></Field>
          <span className="note grow" role="status">{rules.length} rules</span>
        </div>
        {!!s.notes?.length && <div className="warnbox" role="status" data-setup-notes><b>Left out of the app until fixed in Dataverse:</b><ul style={{ margin: "4px 0 0 18px" }}>{s.notes.map((n) => <li key={n}>{n}</li>)}</ul></div>}
        {!rules.length ? <Empty title="No rules match" icon="gauge">Change the filters, or add a rule.</Empty> : (
          <div className="tw"><table className="dt" data-rules>
            <thead><tr><th>Account</th><th>Business unit</th><th>Limit group</th><th className="n">Limit per patient or night (SAR)</th><th className="n">Warning from (% of limit)</th><th className="n">Over limit from (% of limit)</th><th className="n">Patients or nights needed for a status</th><th className="n">Busy day above (% of a normal day)</th><th>Valid from</th><th>Valid to</th><th></th></tr></thead>
            <tbody>{rules.map((r) => (
              <tr key={r.id} data-rule={r.id} className={isExpired(r) ? "expired" : ""}>
                <td><b>{c.names.account(r.accountId)}</b><span className="sub">{r.id}{isExpired(r) ? " · expired" : ""}</span></td>
                <td>{r.buId === "All" ? (c.live ? "ALL" : "All") : c.names.bu(r.buId)}</td>
                <td>{GROUP_LABEL[r.group]}<span className="sub">{per(r.group)}</span></td>
                <td className="n">{int(r.limit)}</td><td className="n">{r.amber}%</td><td className="n">{r.red}%</td><td className="n">{r.min}</td><td className="n">{r.rush}%</td>
                <td className="nw">{fmtISO(r.from)}</td><td className="nw">{r.to ? fmtISO(r.to) : "—"}</td>
                <td className="n"><Button size="xs" icon="edit" onClick={() => setForm(<RuleForm rec={r} onClose={close} />)}>Edit</Button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      <LimitMatrix onEdit={(f) => setForm(f(close))} />
      {form}
    </>
  );
}

/**
 * Limits in force on the As-of day for every active account and business unit: three independent limits.
 * OPD & ER is ONE shared limit per unique patient; INP and ICU each have their own limit per patient-night.
 */
function LimitMatrix({ onEdit }: { onEdit: (f: (close: () => void) => ReactNode) => void }) {
  const c = useData(), s = c.data.setup;
  const accts = s.accounts.filter((a) => a.active), bus = c.data.bus.filter((b) => b.active);
  return (
    <Card title={`Limits in force on ${fmtDay(c.asof)}`} icon="grid">
      <div className="tw"><table className="dt limit-matrix" data-limit-matrix>
        <thead><tr><th>Account</th><th>Business unit</th>{LIMIT_GROUPS.map((g) => <th key={g} className="gl">{g === "OPD_ER" ? "OPD & ER · shared limit" : `${GROUP_LABEL[g]} limit`}<small>SAR {per(g)}{g === "OPD_ER" ? " (OPD and ER counted once)" : ""}</small></th>)}</tr></thead>
        <tbody>{accts.flatMap((a) => bus.map((b) => (
          <tr key={a.id + b.id}>
            <td><b>{a.name}</b><span className="sub">{a.dotcareCode}</span></td><td>{b.name}</td>
            {LIMIT_GROUPS.map((g) => {
              const r = ruleOnDay(s, a.id, b.id, g, c.asof);
              return (
                <td key={g} className="lim gl" data-group={g}>
                  {r ? <div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "space-between" }}>
                    <div><b>{int(r.limit)}</b><span className="sub">{r.id}{r.buId === "All" ? " · all BUs" : ""} · Warning {r.amber}% · Over limit {r.red}%</span></div>
                    <Button size="xs" icon="edit" aria-label={`Edit ${a.name} ${b.name} ${GROUP_LABEL[g]} limit`} onClick={() => onEdit((close) => <RuleForm rec={r} onClose={close} />)}>Edit</Button>
                  </div> : <div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "space-between" }}>
                    <Chip sm>No rule</Chip>
                    <Button size="xs" icon="plus" aria-label={`Add ${a.name} ${b.name} ${GROUP_LABEL[g]} limit`} onClick={() => onEdit((close) => <RuleForm preset={{ accountId: a.id, buId: b.id, group: g }} onClose={close} />)}>Add</Button>
                  </div>}
                </td>
              );
            })}
          </tr>
        )))}</tbody>
      </table></div>
    </Card>
  );
}
