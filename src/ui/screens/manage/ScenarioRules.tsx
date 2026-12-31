import { useCallback, useEffect, useState } from "react";
import { avg, int } from "../../../domain/format";
import { loadScenarioRules, loadTargets, matches, saveRuleTargets, saveScenarioRule, setScenarioRuleOn, targetLabel, type Direction, type LookAt, type ScenarioRule, type TargetRow } from "../../../data/dataverse/scenarioRulesDataverse";
import { targetsDay } from "../../../data/dataverse/targetsDataverse";
import { teamOptions } from "../../../domain/teams";
import { useData, type LogChange } from "../../../state/AppStore";
import { Button, Card, Empty, Modal, NumberInput, Segmented, Select, TextInput } from "../../components/primitives";
import { Pagination, usePagination } from "../../components/Pagination";
import { FormSummary, numberError, useFormErrors } from "../../components/validation";
import { MultiSelect } from "../../components/pickers";

const who = (r: ScenarioRule) => (!r.targets ? "Could not read" : r.targets.length ? r.targets.map((t) => t.label).join(", ") : `Any ${r.lookAt.toLowerCase()}`);
const condition = (r: Pick<ScenarioRule, "direction" | "pct" | "average">) =>
  r.pct != null ? `${r.direction === "above" ? "Above" : "Below"} target by ${r.pct}%` : r.average != null ? `Average ${r.direction === "above" ? ">=" : "<="} SAR ${int(r.average)}` : "—";
const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Editing = { mode: "new" } | { mode: "edit" | "copy"; rule: ScenarioRule };

/** Alerts › Scenario rules: rules on specialties or doctors compared with their target. Admin edits, others read. A rule is switched off, never deleted. */
export function ScenarioRules() {
  const c = useData(), admin = c.perms.editSetup;
  const [rules, setRules] = useState<ScenarioRule[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [confirm, setConfirm] = useState<ScenarioRule | null>(null);
  const load = useCallback(async () => {
    try { setRules(await loadScenarioRules()); setError(""); } catch (e) { setError(message(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const pg = usePagination(rules || [], "");
  const typeName = (id: string) => c.data.setup.actionTypes.find((t) => t.id === id)?.name || "Unknown action type";

  const toggle = async (r: ScenarioRule) => {
    setConfirm(null);
    await c.writeAndLog("Save", async () => {
      await setScenarioRuleOn(r.id, !r.on);
      return { changes: [{ event: "Scenario rule changed", recordType: "Scenario rule", record: r.code || r.name, field: "On", old: r.on ? "On" : "Off", new: r.on ? "Off" : "On" }], message: "Saved" };
    });
    await load();
  };

  return (
    <>
      <Card title="Scenario rules" icon="bell"
        actions={admin ? <Button kind="primary" icon="plus" disabled={!rules} onClick={() => { setNotice(""); setEditing({ mode: "new" }); }}>Add rule</Button> : undefined}>
        {notice && <div className="banner warn" role="status" style={{ marginBottom: 10 }}>{notice}</div>}
        {error ? <Empty title="Could not load the scenario rules" icon="alert">{error} <Button size="xs" onClick={() => void load()}>Try again</Button></Empty>
          : !rules ? <Empty title="Loading…" icon="bell" />
          : !rules.length ? <Empty title="No scenario rules yet" icon="bell">{admin ? "Add one to be alerted about specialties or doctors far from their target." : "An Admin adds them here."}</Empty> : (
            <div className="tw"><table className="dt" data-scenario-rules>
              <thead><tr><th>Name</th><th>Code</th><th>Look at</th><th>Who</th><th>Condition</th><th className="n">Min patients</th><th>Action</th><th>Send to</th><th>On/Off</th>{admin && <th></th>}</tr></thead>
              <tbody>{pg.rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td className="code">{r.code || "—"}</td>
                  <td>{r.lookAt}</td>
                  <td style={{ maxWidth: 260 }}>{who(r)}</td>
                  <td className="nw">{condition(r)}</td>
                  <td className="n">{int(r.minPatients)}</td>
                  <td>{r.actionTypeId ? typeName(r.actionTypeId) : "—"}</td>
                  <td>{r.sendTo ? c.names.team(r.sendTo) : "—"}</td>
                  <td>{admin
                    ? <button type="button" className={"chip sm " + (r.on ? "ok" : "")} aria-label={`Turn ${r.on ? "off" : "on"} ${r.name}`} disabled={!r.on && !r.targets} onClick={() => setConfirm(r)}>{r.on ? "On" : "Off"}</button>
                    : <span className={"chip sm " + (r.on ? "ok" : "muted")}>{r.on ? "On" : "Off"}</span>}</td>
                  {admin && <td className="n"><div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                    <Button size="xs" icon="edit" disabled={!r.targets} onClick={() => { setNotice(""); setEditing({ mode: "edit", rule: r }); }}>Edit</Button>
                    <Button size="xs" disabled={!r.targets} onClick={() => { setNotice(""); setEditing({ mode: "copy", rule: r }); }}>Copy</Button>
                  </div></td>}
                </tr>
              ))}</tbody>
            </table></div>
          )}
        <Pagination pager={pg} />
      </Card>
      {confirm && (
        <Modal title={confirm.on ? "Switch this rule off?" : "Switch this rule on?"} onClose={() => setConfirm(null)}
          foot={<Button kind="primary" onClick={() => void toggle(confirm)}>{confirm.on ? "Switch off" : "Switch on"}</Button>}>
          <p><b>{confirm.name}</b> · {confirm.lookAt}: {who(confirm)} · {condition(confirm)}.</p>
        </Modal>
      )}
      {editing && rules && <ScenarioRuleForm editing={editing} rules={rules} onClose={() => setEditing(null)} onSaved={(n) => { setEditing(null); setNotice(n); void load(); }} />}
    </>
  );
}

function ScenarioRuleForm({ editing, rules, onClose, onSaved }: { editing: Editing; rules: ScenarioRule[]; onClose: () => void; onSaved: (notice: string) => void }) {
  const c = useData();
  const rec = editing.mode === "new" ? null : editing.rule;
  const id = editing.mode === "edit" ? editing.rule.id : undefined;
  const [name, setName] = useState(rec ? (editing.mode === "copy" ? `Copy of ${rec.name}` : rec.name) : "");
  const [code, setCode] = useState(editing.mode === "edit" ? rec!.code : "");
  const [on, setOn] = useState(editing.mode === "edit" ? rec!.on : false);
  const [lookAt, setLookAt] = useState<LookAt>(rec?.lookAt || "Specialty");
  const [ticked, setTicked] = useState<string[]>(() => (rec?.targets || []).map((t) => t.id));
  const [direction, setDirection] = useState<Direction>(rec?.direction || "above");
  const [by, setBy] = useState<"pct" | "average">(rec && rec.average != null ? "average" : "pct");
  const [pct, setPct] = useState<number | "">(rec?.pct ?? "");
  const [average, setAverage] = useState<number | "">(rec?.average ?? "");
  const [sendTo, setSendTo] = useState(rec?.sendTo || "");
  const [min, setMin] = useState<number | "">(rec ? rec.minPatients : 10);
  const [actionTypeId, setActionTypeId] = useState(rec?.actionTypeId || "");
  const [data, setData] = useState<{ lookAt: LookAt; rows: TargetRow[] } | null>(null);
  const [day, setDay] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let current = true;
    setError("");
    Promise.all([loadTargets(lookAt), targetsDay()]).then(
      ([rows, d]) => { if (current) { setData({ lookAt, rows }); setDay(d); } },
      (e) => { if (current) setError(message(e)); },
    );
    return () => { current = false; };
  }, [lookAt]);
  const rows = data?.lookAt === lookAt ? data.rows : null;

  const value = by === "pct" ? pct : average;
  const types = c.data.setup.actionTypes, typeName = (x: string) => types.find((t) => t.id === x)?.name || "Unknown action type";
  const typeOptions = types.filter((t) => t.active || t.id === actionTypeId).map((t) => [t.id, t.active ? t.name : `${t.name} (inactive)`] as [string, string]).sort((a, b) => a[1].localeCompare(b[1]));
  if (actionTypeId && !types.some((t) => t.id === actionTypeId)) typeOptions.unshift([actionTypeId, typeName(actionTypeId)]);
  /** The type suggests its owner team for Send to; it can be changed afterwards. No action leaves Send to as it is. */
  const pickType = (x: string) => {
    setActionTypeId(x);
    const owner = types.find((t) => t.id === x)?.owner;
    if (owner && c.data.setup.teams.some((t) => t.active && t.id === owner)) setSendTo(owner);
  };
  const v = useFormErrors({
    name: !name.trim() ? "Please enter a name." : rules.some((r) => r.id !== id && norm(r.name) === norm(name)) && "Another rule already has this name.",
    value: numberError(value, { what: by === "pct" ? "a percentage" : "an average", above: 0 }),
    min: numberError(min, { what: "the minimum patients", lo: 0, whole: true }),
  });

  // The link rows the rule has now (a new rule or a copy has none), and what has to change.
  const links = id ? rec!.targets || [] : [];
  const add = ticked.filter((t) => !links.some((l) => l.id === t)), remove = links.filter((l) => !ticked.includes(l.id));
  const linksChange = add.length > 0 || remove.length > 0;

  const condNow = { direction, pct: by === "pct" && pct !== "" ? pct : null, average: by === "average" && average !== "" ? average : null, minPatients: min === "" ? 0 : min };
  const found = rows && value !== "" ? matches(rows, day, condNow, new Set(ticked)) : null;


  const save = async () => {
    if (!v.check() || saving) return;
    setSaving(true);
    const rule = { name: name.trim(), code: code.trim(), on, lookAt, direction, pct: condNow.pct, average: condNow.average, minPatients: condNow.minPatients, sendTo, actionTypeId };
    let notice = "";
    const ok = await c.writeAndLog("Save", async () => {
      // While the targets change, the rule is Off: it is switched On only after every row is written.
      let saved = await saveScenarioRule(linksChange ? { ...rule, on: false } : rule, id);
      let failed = "";
      if (linksChange) {
        try {
          const chosen = add.map((t) => ({ id: t, key: rows!.find((r) => r.id === t)?.key || t }));
          await saveRuleTargets(saved, rule.code || rule.name, chosen, remove.map((l) => l.linkId));
          if (rule.on) saved = await saveScenarioRule(rule, saved);
        } catch (e) {
          failed = message(e);
          notice = `"${rule.name}" was saved switched Off, because its ${lookAt.toLowerCase()} list could not be saved in full (${failed}). Open Edit, check the list and save again.`;
        }
      }
      const record = rule.code || rule.name;
      const describe = (r: Pick<ScenarioRule, "name" | "code" | "on" | "lookAt" | "direction" | "pct" | "average" | "minPatients" | "sendTo" | "actionTypeId">) =>
        `${r.name} · ${r.lookAt} · ${condition(r)} · min ${r.minPatients}${r.actionTypeId ? ` · action ${typeName(r.actionTypeId)}` : ""}${r.sendTo ? ` · to ${c.names.team(r.sendTo)}` : ""} · ${r.on ? "On" : "Off"}`;
      const changes: LogChange[] = id
        ? [{ event: "Scenario rule changed", recordType: "Scenario rule", record, field: "Rule", old: describe(rec!), new: describe({ ...rule, on: failed ? false : rule.on }) }]
        : [{ event: "Scenario rule added", recordType: "Scenario rule", record, field: "Rule", old: "", new: describe({ ...rule, on: failed ? false : rule.on }) }];
      return { changes, message: failed ? "Saved, but switched Off" : id ? "Saved" : "Rule added" };
    });
    setSaving(false);
    if (ok) onSaved(notice);
  };

  return (
    <Modal wide title={editing.mode === "edit" ? "Edit scenario rule" : editing.mode === "copy" ? "Copy scenario rule" : "Add scenario rule"} onClose={onClose}
      foot={<Button kind="primary" disabled={saving || !rows} onClick={() => void save()}>Save rule</Button>}>
      <FormSummary v={v} />
      {error && <div className="errors" role="alert"><p>{error}</p></div>}
      <div className="fg">
        <TextInput label="Rule name" value={name} onChange={setName} {...v.f("name")} />
        <TextInput label="Rule code (optional)" value={code} onChange={setCode} />
        <TextInput label="Limit group" value="OPD & ER" onChange={() => undefined} disabled />
        <Select label="Look at" value={lookAt} onChange={(x) => { setLookAt(x as LookAt); setTicked([]); }} options={[["Specialty", "Specialty"], ["Doctor", "Doctor"]]} />
      </div>

      <div style={{ margin: "12px 0" }}>
        <MultiSelect wide chooseAll label={rows ? "Who" : "Who (loading…)"} value={ticked} onChange={setTicked} disabled={!rows}
          noun={lookAt === "Doctor" ? "doctors" : "specialties"} searchLabel={lookAt === "Doctor" ? "Search doctor or specialty" : "Search specialty"}
          options={(rows || []).filter((r) => r.name).map((r) => ({ value: r.id, label: targetLabel(r, lookAt) }))}
          hint={ticked.length ? `${ticked.length} chosen` : "Nothing chosen = any"} />
      </div>

      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        <Segmented label="Direction" value={direction} onChange={setDirection} options={[["above", "Above target"], ["below", "Below target"]]} />
        <Segmented label="By" value={by} onChange={setBy} options={[["pct", "Percent"], ["average", "Fixed average (SAR)"]]} />
      </div>
      <div className="fg">
        {by === "pct"
          ? <NumberInput label="Percent from target" value={pct} onChange={setPct} min={0} {...v.f("value")} />
          : <NumberInput label="Average (SAR)" value={average} onChange={setAverage} min={0} {...v.f("value")} />}
        <NumberInput label="Minimum patients" value={min} onChange={setMin} min={0} step={1} {...v.f("min")} />
        <Select label="Action (optional)" value={actionTypeId} onChange={pickType} options={[["", "No action"] as [string, string]].concat(typeOptions)} />
        <Select label="Send to (optional)" value={sendTo} onChange={setSendTo} options={[["", "Not chosen"] as [string, string]].concat(teamOptions(c.data.setup.teams, sendTo))} />
      </div>
      <div style={{ margin: "12px 0" }}>
        <Segmented label="On or off" value={on ? "on" : "off"} onChange={(x) => setOn(x === "on")} options={[["off", "Off"], ["on", "On"]]} />
      </div>

      <div style={{ borderTop: "1px solid var(--line-2)", paddingTop: 10 }}>
        <b>Check</b> <span className="note">{day ? `on the targets of ${day}` : ""}</span>
        {!found ? <p className="note">{rows ? "Enter a number to see who matches." : "Loading…"}</p> : (
          <>
            <p><b>{found.length}</b> match today</p>
            {found.length > 20 && <div className="banner warn">More than 20 match: this rule would raise many alerts.</div>}
            {found.length > 0 && (
              <div className="tw" style={{ maxHeight: 220, overflowY: "auto" }}><table className="dt compact" data-scenario-check>
                <thead><tr><th>Name</th><th className="n">Patients</th><th className="n">Average</th><th className="n">Target</th><th className="n">From target</th></tr></thead>
                <tbody>{found.map((r) => <tr key={r.id}><td>{targetLabel(r, lookAt)}</td><td className="n">{int(r.patients)}</td><td className="n">{avg(r.average)}</td><td className="n">{avg(r.target)}</td><td className="n">{r.pct > 0 ? "+" : ""}{r.pct.toFixed(1)}%</td></tr>)}</tbody>
              </table></div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
