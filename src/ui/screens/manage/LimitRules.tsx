import { useEffect, useState, type ReactNode } from "react";
import { fmtDay, fmtISO, iso } from "../../../domain/calendar";
import { GROUP_LABEL, GROUP_UNIT, LIMIT_GROUPS } from "../../../domain/constants";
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
  // The rule that decides the limit on the As-of day.
  const isCurrent = (r: (typeof s.rules)[number]) => !isExpired(r) && r.from <= today && !!s.accounts.find((a) => a.id === r.accountId)?.active;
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
          <span className="note grow" role="status">{rules.length} rules · {rules.filter(isCurrent).length} current on {fmtDay(c.asof)}</span>
        </div>
        {!!s.notes?.length && <div className="warnbox" role="status" data-setup-notes><b>Left out of the app until fixed in Dataverse:</b><ul style={{ margin: "4px 0 0 18px" }}>{s.notes.map((n) => <li key={n}>{n}</li>)}</ul></div>}
        {!rules.length ? <Empty title="No rules match" icon="gauge">Change the filters, or add a rule.</Empty> : (
          <div className="tw"><table className="dt" data-rules>
            <thead><tr><th>Account</th><th>Business unit</th><th>Limit group</th><th className="n">Limit per patient or night (SAR)</th><th className="n">Warning from (% of limit)</th><th className="n">Over limit from (% of limit)</th><th className="n">Patients or nights needed for a status</th><th className="n">Busy day above (% of a normal day)</th><th>Valid from</th><th>Valid to</th><th>Status</th><th></th></tr></thead>
            <tbody>{rules.map((r) => (
              <tr key={r.id} data-rule={r.id} className={isExpired(r) ? "expired" : ""} aria-current={isCurrent(r) || undefined}>
                <td style={isCurrent(r) ? { boxShadow: "inset 4px 0 0 var(--ok)" } : undefined}><b>{c.names.account(r.accountId)}</b><span className="sub">{r.id}</span></td>
                <td>{r.buId === "All" ? (c.live ? "ALL" : "All") : c.names.bu(r.buId)}</td>
                <td>{GROUP_LABEL[r.group]}<span className="sub">{per(r.group)}</span></td>
                <td className="n">{int(r.limit)}</td><td className="n">{r.amber}%</td><td className="n">{r.red}%</td><td className="n">{r.min}</td><td className="n">{r.rush}%</td>
                <td className="nw">{fmtISO(r.from)}</td><td className="nw">{r.to ? fmtISO(r.to) : "—"}</td>
                <td className="nw">{isCurrent(r) ? <Chip tone="ok" sm icon="checkCircle">Current</Chip> : isExpired(r) ? <Chip sm>Expired</Chip> : <Chip tone="brand" sm icon="calendar">Upcoming</Chip>}</td>
                <td className="n"><Button size="xs" icon="edit" onClick={() => setForm(<RuleForm rec={r} onClose={close} />)}>Edit</Button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {form}
    </>
  );
}
