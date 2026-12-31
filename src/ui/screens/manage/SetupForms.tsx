/**
 * Setup forms. One shell for every edit: validation, Dotcare code checks, and a change-log entry
 * per changed field (who, when, old value, new value; no reason asked).
 *
 * Validation is per field (src/ui/components/validation.tsx): each form lists a friendly message for every field that is wrong
 * (`rules`), the input turns red and shows it once the person has left the field, and Save reveals all of them.
 */
import { useMemo, useState, type ReactNode } from "react";
import { fmtISO } from "../../../domain/calendar";
import { FIELD, GROUP_LABEL, GROUP_UNIT, LIMIT_GROUPS, MAX_RULE_LIMIT } from "../../../domain/constants";
import { TEAM_CODE, teamByCode, teamOptions } from "../../../domain/teams";
import { overlap } from "../../../domain/engine/limits";
import { codeRegistry, validateDotcareCode } from "../../../domain/engine/mapping";
import type { Account, ActionType, ActivityEvent, BuMapping, CareUnit, DepartmentMapping, DotcareCodeType, GeneralSettings, LimitGroup, LimitRule, ScopeField, Team, TeamMember, ThresholdDefaults } from "../../../domain/types";
import { useData, type LogChange, type SetupOp } from "../../../state/AppStore";
import { Button, Errors, Field, Modal, NumberInput, Select, TextInput } from "../../components/primitives";
import { DateInput } from "../../components/pickers";
import { useAccountLookup } from "./useAccountLookup";
import { asNum, FormSummary, isNum, NOT_TYPED, numberError, useFormErrors, type FormErrors, type Rules } from "../../components/validation";

const yn = (v: boolean) => (v ? "Yes" : "No");
const SHOW = (v: unknown): string => (v === "" || v == null ? "—" : Array.isArray(v) ? v.join(", ") || "—" : typeof v === "boolean" ? yn(v) : typeof v === "object" ? JSON.stringify(v) : String(v));
function diff(labels: Record<string, string>, o: Record<string, unknown> | null | undefined, n: Record<string, unknown>) {
  return Object.keys(labels).filter((k) => JSON.stringify(o ? o[k] : undefined) !== JSON.stringify(n[k])).map((k) => ({ field: labels[k], old: o ? SHOW(o[k]) : "—", new: SHOW(n[k]) }));
}
const nextId = (list: { id: string }[], pre: string) => pre + String(Math.max(0, ...list.map((x) => +x.id.split("-")[1] || 0)) + 1).padStart(2, "0");

interface ShellProps {
  /** Activity log event. Default: "Rule changed" for limit rules, otherwise "Setting changed". */
  event?: ActivityEvent;
  title: string; table: string; record: string; labels: Record<string, string>; old: object | null | undefined; next: object;
  /** What is wrong with each field (field key -> friendly message). The Dotcare code's own check is added under the key "code". */
  rules?: Rules;
  ops: () => SetupOp[]; onClose: () => void;
  /** The fields. They get the form's validation (`v.f("name")` gives an input its message and blur handler). */
  children: (v: FormErrors) => ReactNode;
  warn?: ReactNode; okMsg?: string;
  codeCheck?: { code: string; type: DotcareCodeType; recordId: string | null; label: string };
  saveLabel?: string;
}
export function SetupForm(p: ShellProps) {
  const c = useData();
  const [top, setTop] = useState<string[]>([]);
  const registry = useMemo(() => codeRegistry(c.data.setup, { bu: c.names.bu }), [c.data.setup, c.names]);
  const check = p.codeCheck ? validateDotcareCode(p.codeCheck.code, p.codeCheck.type, registry, p.codeCheck.recordId) : null;
  const v = useFormErrors({ ...p.rules, code: check?.errors[0] });
  const save = async () => {
    if (check?.duplicateOf) await c.recordDuplicate({ code: p.codeCheck!.code, attemptedFor: p.codeCheck!.label, existingOwner: `${check.duplicateOf.target} (${check.duplicateOf.type})` });
    if (!v.check()) return setTop([]);
    const ch = diff(p.labels, p.old as Record<string, unknown>, p.next as Record<string, unknown>);
    if (!ch.length) return setTop(["Nothing has changed yet. Change a field first, or close this window."]);
    setTop([]);
    const event: ActivityEvent = p.event ?? (p.table === "Limit rule" ? "Rule changed" : "Setting changed");
    const changes: LogChange[] = ch.map((x) => ({ event, recordType: p.table, record: p.record, field: x.field, old: x.old, new: x.new }));
    if (await c.saveSetup(p.ops(), changes, p.okMsg)) p.onClose();
  };
  return (
    <Modal title={p.title} icon="settings" onClose={p.onClose} foot={<Button kind="primary" onClick={save}>{p.saveLabel || "Save"}</Button>}>
      <FormSummary v={v} />
      <Errors list={top} />
      <div className="fg">{p.children(v)}</div>
      {check && p.codeCheck!.code && !check.errors.length && <div className="okbox">Dotcare code <b>{p.codeCheck!.code}</b> is free. It is saved exactly as typed and must match Dotcare.</div>}
      {check?.warnings.map((w) => <div className="warnbox" key={w}>{w}</div>)}
      {p.warn && <div className="warnbox">{p.warn}</div>}
    </Modal>
  );
}
const codeHint = "Exactly as Dotcare sends it. Not trimmed or changed. Must be unique in Setup.";

export function AccountForm({ rec, preCode, onClose }: { rec?: Account; preCode?: string; onClose: () => void }) {
  const c = useData();
  const [f, setF] = useState<Account>(rec || { id: nextId(c.data.setup.accounts.map((a) => ({ id: a.id.replace("acc-", "AC-") })), "acc-"), name: "", dotcareCode: preCode || "", active: true, ownerTeam: TEAM_CODE.insurance });
  const t = { ...f, name: f.name.trim() };
  const taken = !rec && c.data.setup.accounts.some((a) => a.name.toLowerCase() === t.name.toLowerCase());
  return (
    <SetupForm title={rec ? `Edit account ${rec.name}` : "Add account"} table="Account" record={t.name || "New account"} labels={{ name: "Account name", dotcareCode: "Dotcare account code", active: "Active", ownerTeam: "Owner team" }} old={rec} next={t} onClose={onClose}
      codeCheck={{ code: f.dotcareCode, type: "Account", recordId: rec?.id || null, label: `Account ${t.name || "(new)"}` }}
      rules={{ name: !t.name ? "Please enter the account name." : taken && "An account with this name already exists. Use a different name, or edit the existing account." }}
      ops={() => [{ kind: "upsert", collection: "accounts", record: t }]} warn={rec && rec.active && !f.active ? "Deactivating the account stops all its rules and alerts." : null}>
      {(v) => <>
        <TextInput label="Account name" value={f.name} disabled={!!rec} onChange={(x) => setF({ ...f, name: x })} {...v.f("name")} />
        <TextInput label="Dotcare account code" value={f.dotcareCode} hint={codeHint} onChange={(x) => setF({ ...f, dotcareCode: x })} {...v.f("code")} />
        {!c.live && <Select label="Owner team" value={f.ownerTeam} onChange={(x) => setF({ ...f, ownerTeam: x })} options={[[TEAM_CODE.insurance, c.names.teamOfCode(TEAM_CODE.insurance)]]} />}
        <Select label="Active" value={yn(f.active)} onChange={(x) => setF({ ...f, active: x === "Yes" })} options={["Yes", "No"]} />
      </>}
    </SetupForm>
  );
}

export function BuMappingForm({ rec, preCode, onClose }: { rec?: BuMapping; preCode?: string; onClose: () => void }) {
  const c = useData();
  const [f, setF] = useState<BuMapping>(rec || { id: nextId(c.data.setup.buMappings, "BM-"), businessUnitId: c.data.bus[0]?.id || "", dotcareCode: preCode || "", active: true });
  return (
    <SetupForm title={rec ? `Edit Dotcare code for ${c.names.bu(rec.businessUnitId)}` : "Map a Dotcare BU code"} table="Dotcare code mapping" record={`${f.id} BU ${c.names.bu(f.businessUnitId)}`} labels={{ businessUnitId: "Business unit", dotcareCode: "Dotcare BU code", active: "Active" }} old={rec} next={f} onClose={onClose}
      codeCheck={{ code: f.dotcareCode, type: "Business unit", recordId: rec?.id || null, label: `BU ${c.names.bu(f.businessUnitId)}` }}
      rules={{ bu: !f.businessUnitId && "Please choose the business unit this code belongs to." }} ops={() => [{ kind: "upsert", collection: "buMappings", record: f }]}>
      {(v) => <>
        <Select label="Business unit (Dataverse)" value={f.businessUnitId} onChange={(x) => setF({ ...f, businessUnitId: x })} options={c.data.bus.map((b) => [b.id, b.name] as [string, string])} hint="From the existing Business Unit table" {...v.f("bu")} />
        <TextInput label="Dotcare BU code" value={f.dotcareCode} hint={codeHint} onChange={(x) => setF({ ...f, dotcareCode: x })} {...v.f("code")} />
        <Select label="Active" value={yn(f.active)} onChange={(x) => setF({ ...f, active: x === "Yes" })} options={["Yes", "No"]} />
      </>}
    </SetupForm>
  );
}

/**
 * A source department code and its limit group. There is no Department table (17 Dec data model): each Dotcare or
 * SQL department value maps straight to one limit group. The name is for display only.
 */
export function DepartmentMappingForm({ rec, preCode, onClose }: { rec?: DepartmentMapping; preCode?: string; onClose: () => void }) {
  const c = useData();
  const [f, setF] = useState<DepartmentMapping>(rec || { id: nextId(c.data.setup.departmentMappings, "DM-"), name: preCode || "", dotcareCode: preCode || "", limitGroup: "OPD_ER", active: true });
  return (
    <SetupForm title={rec ? `Edit department mapping ${rec.name}` : "Map a department code"} table="Dotcare code mapping" record={`${f.id} Department ${f.name || f.dotcareCode}`} labels={{ name: "Department name", dotcareCode: "Department code", limitGroup: "Limit group", active: "Active" }} old={rec} next={f} onClose={onClose}
      codeCheck={{ code: f.dotcareCode, type: "Department", recordId: rec?.id || null, label: `Department ${f.name || "(new)"}` }}
      rules={{ name: !f.name.trim() && "Please enter a department name. It is only shown in Settings." }} ops={() => [{ kind: "upsert", collection: "departmentMappings", record: { ...f, name: f.name.trim() } }]}
      warn={rec && rec.limitGroup !== f.limitGroup ? "Changing the limit group moves this department's charges to another limit from the next refresh." : null}>
      {(v) => <>
        <TextInput label="Department name" value={f.name} onChange={(x) => setF({ ...f, name: x })} hint="Shown in Settings only" {...v.f("name")} />
        <TextInput label="Department code" value={f.dotcareCode} hint={codeHint} onChange={(x) => setF({ ...f, dotcareCode: x })} {...v.f("code")} />
        <Select label="Limit group" value={f.limitGroup} onChange={(x) => setF({ ...f, limitGroup: x as LimitGroup })} options={LIMIT_GROUPS.map((g) => [g, `${GROUP_LABEL[g]} · per ${GROUP_UNIT[g] === "night" ? "patient-night" : "unique patient"}`] as [string, string])} hint="OPD and ER share one limit. INP and ICU each have their own." />
        <Select label="Active" value={yn(f.active)} onChange={(x) => setF({ ...f, active: x === "Yes" })} options={["Yes", "No"]} />
      </>}
    </SetupForm>
  );
}

export function CareUnitForm({ rec, preCode, onClose }: { rec?: CareUnit; preCode?: string; onClose: () => void }) {
  const c = useData();
  const [f, setF] = useState<CareUnit>(rec || { id: nextId(c.data.setup.careUnits, "CU-"), name: "", dotcareCode: preCode || "", limitGroup: "INP", active: true });
  return (
    <SetupForm title={rec ? `Edit care unit ${rec.name}` : "Add a care unit"} table="Dotcare code mapping" record={`${f.id} Unit ${f.name || f.dotcareCode}`} labels={{ name: "Unit name", dotcareCode: "Dotcare unit code", limitGroup: "Limit group", active: "Active" }} old={rec} next={f} onClose={onClose}
      codeCheck={{ code: f.dotcareCode, type: "Care unit", recordId: rec?.id || null, label: `Unit ${f.name || "(new)"}` }}
      rules={{ name: !f.name.trim() && "Please enter the name of the care unit." }} ops={() => [{ kind: "upsert", collection: "careUnits", record: { ...f, name: f.name.trim() } }]}
      okMsg="Care unit saved. Charges with this unit code are now counted.">
      {(v) => <>
        <TextInput label="Unit name" value={f.name} onChange={(x) => setF({ ...f, name: x })} {...v.f("name")} />
        <TextInput label="Dotcare unit code" value={f.dotcareCode} hint={codeHint} onChange={(x) => setF({ ...f, dotcareCode: x })} {...v.f("code")} />
        <Select label="Limit group" value={f.limitGroup} onChange={(x) => setF({ ...f, limitGroup: x as LimitGroup })} options={LIMIT_GROUPS.map((g) => [g, `${GROUP_LABEL[g]} · per ${GROUP_UNIT[g] === "night" ? "patient-night" : "unique patient"}`] as [string, string])} hint="A charge counts in the unit where the patient was on its service date." />
        <Select label="Active" value={yn(f.active)} onChange={(x) => setF({ ...f, active: x === "Yes" })} options={["Yes", "No"]} />
      </>}
    </SetupForm>
  );
}

/** The ranges are the ones the Dataverse columns accept (Warning from 1 to 199, Over limit from 1 to 200, Busy day above 101 to 500). */
const thresholdRules = (f: ThresholdDefaults): Rules => {
  const amber = numberError(f.amber, { what: "the percentage of the limit where a warning starts", lo: 1, hi: 199, unit: "%" });
  return {
    amber,
    // Over limit must come after Warning (said only while Warning itself is a good number).
    red: numberError(f.red, { what: "the percentage of the limit where it counts as over", lo: 1, hi: 200, unit: "%" }) || (!amber && isNum(f.amber) && f.amber >= f.red && `Over limit from must be higher than Warning from (${f.amber}%). Enter a number above ${f.amber}.`),
      min: numberError(f.min, { what: "how many patients or nights are needed for a status", lo: 1, whole: true }),
    rush: numberError(f.rush, { what: "the percentage that marks a busy day", lo: 101, hi: 500, unit: "%" }),
  };
};

/**
 * Limit rule (Settings › Limit rules). One rule per account, business unit (or all) and limit group.
 * The counting unit follows the group: OPD & ER per unique patient, INP and ICU per patient-night.
 * Rules are never deleted: to end one, set Valid to. No reason field: the Activity log keeps old and new values.
 */
export function RuleForm({ rec, preset, onClose }: { rec?: LimitRule; preset?: { accountId: string; buId: string; group: LimitGroup }; onClose: () => void }) {
  const c = useData(), s = c.data.setup, acct = useAccountLookup();
  // Every company is held to the same limit in all its hospitals, so a new rule is always for ALL business units and the form
  // has no Business unit field. To bring per-unit limits back, put the field back and use `preset?.buId` here.
  // A rule that already belongs to one business unit (set up in Dataverse) still shows the field, so it is never changed unseen.
  const showBu = !!rec && rec.buId !== "All";
  const [f, setF] = useState<LimitRule>(rec || { id: nextId(s.rules, "LR-"), accountId: preset?.accountId ?? s.accounts[0]?.id ?? "", buId: "All", group: preset?.group ?? "OPD_ER", limit: NOT_TYPED, ...s.defaults, from: "2026-12-01", to: "", status: "Active" });
  const ov = f.from ? overlap(s, f, rec?.id) : null;
  // The check only looks at this account's rules of the same limit group (OPD & ER with OPD & ER, INP with INP, ICU with ICU), and the message says which one.
  const ovMsg = ov && (ov.buId === f.buId ? `Rule ${ov.id} (${GROUP_LABEL[ov.group]}, ${fmtISO(ov.from)}${ov.to ? ` to ${fmtISO(ov.to)}` : " onwards"}) already covers these dates. Set its Valid to first.` : `Rule ${ov.id} (${GROUP_LABEL[ov.group]}) is for ${ov.buId === "All" ? "all business units" : c.names.bu(ov.buId)} and covers the same dates. A rule for all business units cannot run alongside a rule for one business unit. Set its Valid to first${showBu ? ", or choose the same business unit" : ""}.`);
  // The end of a rule cannot be before its start.
  const backwards = !!f.from && !!f.to && f.to < f.from;
  const name = `${acct.nameOf(f.accountId)} · ${f.buId === "All" ? "All business units" : c.names.bu(f.buId)} · ${GROUP_LABEL[f.group]}`;
  return (
    <SetupForm title={rec ? `Edit limit rule ${rec.id}` : "Add rule"} saveLabel="Save rule" table="Limit rule" record={`${f.id} ${name}`} old={rec} next={f} onClose={onClose}
      labels={{ accountId: "Account", buId: "Business unit", group: "Limit group", limit: "Limit per patient or night (SAR)", amber: "Warning from (% of limit)", red: "Over limit from (% of limit)", min: "Patients or nights needed for a status", rush: "Busy day above (% of a normal day)", from: "Valid from", to: "Valid to" }}
      rules={{
        account: !f.accountId && "Please choose an account.",
        limit: numberError(f.limit, { what: "the limit in SAR", above: 0, decimals: 2 }) || (isNum(f.limit) && f.limit > MAX_RULE_LIMIT && `The limit can't be more than ${MAX_RULE_LIMIT.toLocaleString("en-GB")} SAR per patient or night. Check for an extra zero.`),
        ...thresholdRules(f),
        from: !f.from ? "Please pick the day this rule starts." : backwards,
        to: backwards ? `Valid to can't be before Valid from (${fmtISO(f.from)}). Pick ${fmtISO(f.from)} or a later day, or clear the date to keep the rule running.` : ovMsg,
      }}
      ops={() => [{ kind: "upsert", collection: "rules", record: f }]}>
      {(v) => <>
        <Select label="Account" search searchLabel={acct.remote ? "Search all accounts" : "Search"} onSearch={acct.onSearch} emptyText={acct.emptyText} wide={!showBu} value={f.accountId} onChange={(x) => setF({ ...f, accountId: x })} options={acct.accounts.map((a) => [a.id, a.name] as [string, string])}
          hint={acct.remote ? "Type to search every account. An account joins the other screens once it has a rule." : undefined} {...v.f("account")} />
        {showBu && <Select label="Business unit" value={f.buId} onChange={(x) => setF({ ...f, buId: x })} options={[["All", c.live ? "All business units (ALL)" : "All business units"] as [string, string]].concat((c.live ? c.data.units : c.data.bus).map((b) => [b.id, b.name] as [string, string]))}
          hint={c.live ? (f.buId === "All" ? "ALL applies to any business unit." : "A rule for one business unit judges the snapshot rows of that unit.") : "ALL applies to any business unit and cannot overlap a rule for one business unit."} onBlur={() => v.touch("bu")} />}
        <Field wide label="Limit group"><div className="checks" role="radiogroup" aria-label="Limit group">{LIMIT_GROUPS.map((g) => <label key={g} className="check"><input type="radio" name="limit-group" checked={f.group === g} onChange={() => { v.touch("group"); setF({ ...f, group: g }); }} />{g === "OPD_ER" ? "OPD & ER (one shared limit, per unique patient)" : `${GROUP_LABEL[g]} (own limit, per patient-night)`}</label>)}</div></Field>
        <NumberInput label="Limit per patient or night (SAR)" hint={GROUP_UNIT[f.group] === "night" ? `Per ${GROUP_LABEL[f.group]} patient-night` : "Per unique patient across OPD and ER"} value={f.limit} step={0.01} onChange={(x) => setF({ ...f, limit: asNum(x) })} {...v.f("limit")} />
        <NumberInput label="Patients or nights needed for a status" hint="Below this, the status shows Not enough data." value={f.min} onChange={(x) => setF({ ...f, min: asNum(x) })} {...v.f("min")} />
        <NumberInput label="Warning from (% of limit)" value={f.amber} onChange={(x) => setF({ ...f, amber: asNum(x) })} {...v.f("amber", "red")} />
        <NumberInput label="Over limit from (% of limit)" value={f.red} onChange={(x) => setF({ ...f, red: asNum(x) })} {...v.f("red", "amber")} />
        <NumberInput label="Busy day above (% of a normal day)" value={f.rush} onChange={(x) => setF({ ...f, rush: asNum(x) })} {...v.f("rush")} />
        <span />
        <DateInput label="Valid from" value={f.from} onChange={(x) => setF({ ...f, from: x })} {...v.f("from", "to")} />
        <DateInput label="Valid to (optional)" value={f.to} onChange={(x) => setF({ ...f, to: x })} min={f.from || undefined} clearable hint="To end a rule, set Valid to. Rules are never deleted." {...v.f("to", "from", "account", "bu", "group")} />
      </>}
    </SetupForm>
  );
}

export function ThresholdForm({ rec, onClose }: { rec?: LimitRule; onClose: () => void }) {
  const c = useData();
  const [f, setF] = useState<ThresholdDefaults>(rec ? { amber: rec.amber, red: rec.red, min: rec.min, rush: rec.rush } : c.data.setup.defaults);
  return (
    <SetupForm title={rec ? `Edit thresholds for ${rec.id}` : "Edit defaults for new rules"} table={rec ? "Limit rule" : "Threshold defaults"} record={rec ? rec.id : "Defaults"} labels={{ amber: "Warning from (% of limit)", red: "Over limit from (% of limit)", min: "Patients or nights needed for a status", rush: "Busy day above (% of a normal day)" }}
      old={rec ? { amber: rec.amber, red: rec.red, min: rec.min, rush: rec.rush } : c.data.setup.defaults} next={f} onClose={onClose} rules={thresholdRules(f)}
      ops={() => (rec ? [{ kind: "upsert", collection: "rules", record: { ...rec, ...f } }] : [{ kind: "singleton", name: "defaults", value: f }])}>
      {(v) => <>
        <NumberInput label="Warning from (% of limit)" value={f.amber} onChange={(x) => setF({ ...f, amber: asNum(x) })} {...v.f("amber", "red")} />
        <NumberInput label="Over limit from (% of limit)" value={f.red} onChange={(x) => setF({ ...f, red: asNum(x) })} {...v.f("red", "amber")} />
        <NumberInput label="Patients or nights needed for a status" value={f.min} onChange={(x) => setF({ ...f, min: asNum(x) })} {...v.f("min")} />
        <NumberInput label="Busy day above (% of a normal day)" value={f.rush} onChange={(x) => setF({ ...f, rush: asNum(x) })} {...v.f("rush")} />
      </>}
    </SetupForm>
  );
}

export function TypeForm({ rec, onClose }: { rec?: ActionType; onClose: () => void }) {
  const c = useData();
  const scopeFields: ScopeField[] = ["spec", "dx", "doc", "svc"];
  const teams = c.data.setup.teams, choices = teamOptions(teams, rec?.owner);
  const [f, setF] = useState<ActionType>(rec || { id: nextId(c.data.setup.actionTypes, "AT-"), name: "", owner: (teamByCode(teams.filter((t) => t.active), TEAM_CODE.insurance)?.id ?? choices[0]?.[0]) || "", scope: ["spec"], direction: "Both", dueDays: 3, segment: false, active: true });
  return (
    <SetupForm title={rec ? "Edit action type" : "Add action type"} table="Action type" record={f.name || "New type"} labels={{ name: "Name", owner: "Owner team", scope: "Scope fields", direction: "Direction", dueDays: "Default due days", active: "Active" }} old={rec && { ...rec, owner: c.names.team(rec.owner) }} next={{ ...f, owner: c.names.team(f.owner) }} onClose={onClose}
      rules={{ owner: !f.owner && "Please choose the owner team.", name: !f.name.trim() && "Please enter a name for this action type.", dueDays: numberError(f.dueDays, { what: "how many days an action is due in", lo: 0, whole: true }) }} ops={() => [{ kind: "upsert", collection: "actionTypes", record: { ...f, name: f.name.trim() } }]}>
      {(v) => <>
        <TextInput wide label="Name" value={f.name} onChange={(x) => setF({ ...f, name: x })} {...v.f("name")} />
        <Select label="Owner team" value={f.owner} onChange={(x) => setF({ ...f, owner: x })} options={f.owner ? choices : [["", "Choose"] as [string, string]].concat(choices)} {...v.f("owner")} />
        <Select label="Direction allowed" value={f.direction} onChange={(x) => setF({ ...f, direction: x as ActionType["direction"] })} options={["Both", "Increase", "Decrease"]} />
        <NumberInput label="Default due days" value={f.dueDays} onChange={(x) => setF({ ...f, dueDays: asNum(x) })} {...v.f("dueDays")} />
        <Select label="Active" value={yn(f.active)} onChange={(x) => setF({ ...f, active: x === "Yes" })} options={["Yes", "No"]} />
        <Field wide label="Scope fields allowed"><div className="checks">{scopeFields.map((k) => <label key={k} className="check"><input type="checkbox" checked={f.scope.includes(k)} onChange={(e) => setF({ ...f, scope: scopeFields.filter((q) => (q === k ? e.target.checked : f.scope.includes(q))) })} />{FIELD[k]}</label>)}</div></Field>
      </>}
    </SetupForm>
  );
}

/** A team: added, renamed or deactivated here, never deleted. Its code is fixed once saved, because roles and flows find the team by it. */
export function TeamForm({ rec, onClose }: { rec?: Team; onClose: () => void }) {
  const c = useData(), all = c.data.setup.teams;
  const [f, setF] = useState<Team>(rec || { id: nextId(all, "TM-"), name: "", code: "", active: true, teamsChatId: "", legacy: null });
  const t: Team = { ...f, name: f.name.trim(), code: f.code.trim().toUpperCase(), teamsChatId: f.teamsChatId.trim() };
  const others = all.filter((x) => x.id !== t.id);
  const types = c.data.setup.actionTypes.filter((x) => x.active && x.owner === t.id).map((x) => x.name);
  return (
    <SetupForm title={rec ? `Edit team ${rec.name}` : "Add team"} table="Team" record={t.name || "New team"} labels={{ name: "Name", code: "Code", active: "Active", teamsChatId: "Teams chat ID" }} old={rec} next={t} onClose={onClose}
      rules={{
        name: !t.name ? "Please enter the team name." : t.name.length > 100 ? "Use 100 characters or fewer." : others.some((x) => x.name.trim().toLowerCase() === t.name.toLowerCase()) && "Another team already has this name.",
        code: !rec && (!t.code ? "Please enter a code." : !/^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(t.code) ? "Use letters, numbers and dashes only, for example BED-MGMT." : others.some((x) => x.code.toUpperCase() === t.code) && "Another team already has this code."),
      }}
      ops={() => [{ kind: "upsert", collection: "teams", record: t }]}
      warn={rec?.active && !f.active ? `The team leaves every list. Its past actions keep its name.${types.length ? ` These action types use it and will ask for another team: ${types.join(", ")}.` : ""}` : null}>
      {(v) => <>
        <TextInput label="Name" value={f.name} onChange={(x) => setF({ ...f, name: x })} {...v.f("name")} />
        <TextInput label="Code" value={f.code} disabled={!!rec} hint={rec ? "The code cannot be changed." : "Short and unique. It cannot be changed later."} onChange={(x) => setF({ ...f, code: x.toUpperCase() })} {...v.f("code")} />
        <TextInput wide label="Teams chat ID (optional)" value={f.teamsChatId} onChange={(x) => setF({ ...f, teamsChatId: x })} />
        <Select label="Active" value={yn(f.active)} onChange={(x) => setF({ ...f, active: x === "Yes" })} options={["Yes", "No"]} />
      </>}
    </SetupForm>
  );
}

/** A person in a team. The person is one of the app users; taking someone out of a team is setting them inactive. */
export function TeamMemberForm({ rec, onClose }: { rec?: TeamMember; onClose: () => void }) {
  const c = useData(), { teams, teamMembers } = c.data.setup;
  const [f, setF] = useState<TeamMember>(rec || { id: nextId(teamMembers, "MB-"), teamId: "", userId: "", userName: "", active: true });
  const people = c.people.filter((p) => !p.inactive).map((p) => [p.id, p.name] as [string, string]);
  if (rec && !people.some(([id]) => id === rec.userId)) people.unshift([rec.userId, rec.userName]);
  const shown = (m: TeamMember) => ({ ...m, teamId: c.names.team(m.teamId) });
  return (
    <SetupForm title={rec ? "Edit team member" : "Add team member"} table="Team member" record={f.userName || "New member"} labels={{ teamId: "Team", userName: "Person", active: "Active" }} old={rec && shown(rec)} next={shown(f)} onClose={onClose}
      rules={{ teamId: !f.teamId && "Please choose the team.", userId: !f.userId ? "Please choose the person." : teamMembers.some((m) => m.id !== f.id && m.teamId === f.teamId && m.userId === f.userId) && "This person is already in this team. Edit that row instead." }}
      ops={() => [{ kind: "upsert", collection: "teamMembers", record: f }]}>
      {(v) => <>
        <Select label="Team" value={f.teamId} onChange={(x) => setF({ ...f, teamId: x })} options={[["", "Choose"] as [string, string]].concat(teamOptions(teams, rec?.teamId))} {...v.f("teamId")} />
        <Select label="Person" value={f.userId} onChange={(x) => setF({ ...f, userId: x, userName: people.find(([id]) => id === x)?.[1] || "" })} options={[["", "Choose"] as [string, string]].concat(people)} {...v.f("userId")} />
        <Select label="Active" value={yn(f.active)} onChange={(x) => setF({ ...f, active: x === "Yes" })} options={["Yes", "No"]} />
      </>}
    </SetupForm>
  );
}

/** One row of System settings, edited on its own (label, value, Edit). */
export type SettingKey = "levelMin" | "defaultGroup" | "forecastMethod";
export const SETTING_LABEL: Record<SettingKey, string> = {
  levelMin: "Minimum patients for a drill-down row status", defaultGroup: "Default view", forecastMethod: "Month-end forecast method",
};
/** Settings that live data keeps in this session only (not in Dataverse): the default view is a preference and the forecast method is not defined yet. */
export const SESSION_ONLY_SETTINGS: SettingKey[] = ["defaultGroup", "forecastMethod"];
export function SettingForm({ k, onClose }: { k: SettingKey; onClose: () => void }) {
  const c = useData(), o = c.data.setup.general;
  const [f, setF] = useState<GeneralSettings>(o);
  const sessionOnly = c.live && SESSION_ONLY_SETTINGS.includes(k);
  return (
    <SetupForm title={`Edit ${SETTING_LABEL[k].toLowerCase()}`} table="System settings" record={SETTING_LABEL[k]} labels={{ [k]: SETTING_LABEL[k] }} old={o} next={f} onClose={onClose}
      rules={{ value: k === "levelMin" && numberError(f.levelMin, { what: "the minimum number of patients", lo: 1, whole: true }) }}
      ops={() => [{ kind: "singleton", name: "general", value: f }]} warn={sessionOnly ? "This setting is not stored in Dataverse. It is kept for this session only." : null}>
      {(v) => <>
        {k === "levelMin" && <NumberInput label={SETTING_LABEL[k]} value={f.levelMin} onChange={(x) => setF({ ...f, levelMin: asNum(x) })} {...v.f("value")} />}
        {k === "defaultGroup" && <Select label={SETTING_LABEL[k]} value={f.defaultGroup} onChange={(x) => setF({ ...f, defaultGroup: x as LimitGroup })} options={LIMIT_GROUPS.map((g) => [g, `${GROUP_LABEL[g]} · month to date`] as [string, string])} />}
        {k === "forecastMethod" && <Select label={SETTING_LABEL[k]} value={f.forecastMethod} onChange={(x) => setF({ ...f, forecastMethod: x as GeneralSettings["forecastMethod"] })} options={[["trailing7", "Pace of the last 7 days"], ["monthToDate", "Month-to-date run rate"]]} />}
      </>}
    </SetupForm>
  );
}

/** Settings of the later-phase screens (patient reference and recovery planning). Shown only when Test tools shows later phases. */
export function PlanningForm({ onClose }: { onClose: () => void }) {
  const c = useData(), o = c.data.setup.general;
  const [f, setF] = useState<GeneralSettings>(o);
  const pl = f.planning;
  return (
    <SetupForm title="Edit later-phase settings" table="System settings" record="Later-phase settings" old={{ ...o, ...o.planning }} next={{ ...f, ...f.planning }} onClose={onClose}
      labels={{ patientReference: "Patient reference (SAR)", conversionPct: "Planning conversion %", unitCost: "Planning SAR per assignment", capacitySharePct: "Planning capacity share %", trials: "Planning trials" }}
      rules={{
        patientReference: numberError(f.patientReference, { what: "the patient reference in SAR", lo: 1 }),
        conversion: numberError(pl.conversionPct, { what: "the share of contacts who become eligible", lo: 1, hi: 100, unit: "%" }),
        unitCost: numberError(pl.unitCost, { what: "the price per assignment in SAR", lo: 0 }),
        capacity: numberError(pl.capacitySharePct, { what: "the capacity share", above: 0, hi: 100, unit: "%" }),
        trials: numberError(pl.trials, { what: "the number of trials", lo: 50, hi: 2000, whole: true }),
      }}
      ops={() => [{ kind: "singleton", name: "general", value: f }]}>
      {(v) => <>
        <NumberInput label="Patient reference (SAR per month)" hint="Rebooking review trigger, separate from the contract limit" value={f.patientReference} onChange={(x) => setF({ ...f, patientReference: asNum(x) })} {...v.f("patientReference")} />
        <NumberInput label="Planning: contact → eligible %" value={pl.conversionPct} onChange={(x) => setF({ ...f, planning: { ...pl, conversionPct: asNum(x) } })} {...v.f("conversion")} />
        <NumberInput label="Planning: SAR per assignment" value={pl.unitCost} onChange={(x) => setF({ ...f, planning: { ...pl, unitCost: asNum(x) } })} {...v.f("unitCost")} />
        <NumberInput label="Planning: capacity share of baseline (%)" value={pl.capacitySharePct} onChange={(x) => setF({ ...f, planning: { ...pl, capacitySharePct: asNum(x) } })} {...v.f("capacity")} />
        <NumberInput label="Planning: probability trials" value={pl.trials} onChange={(x) => setF({ ...f, planning: { ...pl, trials: asNum(x) } })} {...v.f("trials")} />
        <p className="note wide">Planning values are assumptions for the simulator, not confirmed business rules.</p>
      </>}
    </SetupForm>
  );
}

export function C1Form({ onClose }: { onClose: () => void }) {
  const c = useData(), g = c.data.setup.general;
  const [n, setN] = useState(g.chargeBasisConfirmed);
  return (
    <SetupForm title="Charge basis (C1)" table="System settings" record="Charge basis (C1)" labels={{ chargeBasisConfirmed: "Confirmed" }} old={g} next={{ ...g, chargeBasisConfirmed: n }} onClose={onClose}
      ops={() => [{ kind: "singleton", name: "general", value: { ...g, chargeBasisConfirmed: n } }]}>
      {() => <>
        <Select label="Charge basis" value="billed" onChange={() => undefined} options={[["billed", "Services done as billed"]]} />
        <label className="check" style={{ alignSelf: "end", minHeight: 40 }}><input type="checkbox" checked={n} onChange={(e) => setN(e.target.checked)} />Confirmed</label>
        <p className="wide note">{n ? "When confirmed, the charge-basis note is not shown on any screen." : "While not confirmed, the note is shown on every screen."}</p>
      </>}
    </SetupForm>
  );
}
