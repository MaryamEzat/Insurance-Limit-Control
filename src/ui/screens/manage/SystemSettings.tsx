import { useMemo, useState, type ReactNode } from "react";
import { isoToDay, shortDay } from "../../../domain/calendar";
import { FIELD, GROUP_LABEL, GROUP_UNIT, LIMIT_GROUPS } from "../../../domain/constants";
import { codeRegistry, validateDotcareCode, type UnmappedCode } from "../../../domain/engine/mapping";
import { exclude, MEDICINE_PRICE_CAP, splitInpatient } from "../../../domain/engine/serviceLines";
import { int } from "../../../domain/format";
import type { LimitGroup } from "../../../domain/types";
import { useData, useViewState, type SetupOp } from "../../../state/AppStore";
import { Icon, type IconName } from "../../icons";
import { Button, Card, Chip, Empty, Kpi, PageHead, SearchBox, Select } from "../../components/primitives";
import { LIVE_ACCOUNT_NAMES } from "../../../config/accounts";
import { AccountForm, BuMappingForm, C1Form, CareUnitForm, DepartmentMappingForm, PlanningForm, SETTING_LABEL, SettingForm, TeamForm, TeamMemberForm, ThresholdForm, TypeForm } from "./SetupForms";

const per = (g: LimitGroup) => (GROUP_UNIT[g] === "night" ? "per patient-night" : "per unique patient");

/** Reference-data sections opened from System settings (Back returns to System settings). */
interface SectionDef { id: string; title: string; icon: IconName; card: string; note: string }
const SECTIONS: SectionDef[] = [
  { id: "accounts", title: "Insurance accounts", icon: "briefcase", card: "Insurance companies and their exact Dotcare account codes.", note: "The insurance company with its Dotcare account code. Codes must match Dotcare exactly and be unique." },
  { id: "bus", title: "Business units", icon: "hospital", card: "Dotcare codes for the existing Business Unit table.", note: "Business units come from the existing Dataverse Business Unit table (businessunit, read only here). That table has no Dotcare code, so the code is kept in the Insurance Limit Control mapping." },
  { id: "depts", title: "Departments and care units", icon: "layers", card: "Limit group of each department code, and the units every charge line is attributed to.", note: "Each department code from the source (Dotcare or SQL) maps to one limit group; there is no separate Department table. Care units carry the unit code on every charge line, so INP and ICU charges are attributed by unit, never by amount." },
  { id: "teams", title: "Teams", icon: "users", card: "The teams that own actions and receive alerts, and their members.", note: "The teams that own actions and receive alerts. A team is deactivated, not deleted." },
  { id: "types", title: "Action types", icon: "target", card: "Types, owner teams and scope offered when someone creates an action.", note: "Types offered when someone creates an action." },
  { id: "feed", title: "Data feed", icon: "database", card: "Refresh, backfill and data-quality counters.", note: "The simulated Dotcare feed for this data set and how each data-quality case is treated." },
];

/** Settings › System settings (admin only). `setupTab` holds the open reference-data section ("hub" = this page). */
export function SystemSettings() {
  const c = useData();
  const sec = SECTIONS.find((x) => x.id === c.setupTab);
  return sec ? <Section sec={sec} /> : <SettingsHome />;
}

function SettingsHome() {
  const c = useData(), s = c.data.setup, g = s.general;
  const [form, setForm] = useState<ReactNode>(null);
  const close = () => setForm(null);
  const rows: [string, ReactNode, (() => void) | null][] = [
    [SETTING_LABEL.levelMin, g.levelMin, () => setForm(<SettingForm k="levelMin" onClose={close} />)],
    [SETTING_LABEL.defaultGroup, <>{GROUP_LABEL[g.defaultGroup]} · month to date{c.live && <span className="sub">Not stored in Dataverse: kept for this session only</span>}</>, () => setForm(<SettingForm k="defaultGroup" onClose={close} />)],
    ["Default thresholds for new rules", `Warning from ${s.defaults.amber}% · Over limit from ${s.defaults.red}% · ${s.defaults.min} patients or nights · Busy day above ${s.defaults.rush}%`, () => setForm(<ThresholdForm onClose={close} />)],
    ["Data refresh", c.serviceLines ? "Service lines from Dataverse, read each time the app opens" : c.source === "snapshot" ? (c.snapKind === "dataverse" ? "Daily at 12:00 (Egypt time) by the Dataflow from SQL. Each load is the month to date of the day before." : "Test copy of the SQL snapshots, built from the demo data") : "Daily at 23:00 from Dotcare", null],
    ["Charge basis (C1)", <>Services done as billed · {g.chargeBasisConfirmed ? <Chip tone="ok" sm>Confirmed</Chip> : <Chip tone="warn" sm>Not yet confirmed</Chip>}</>, () => setForm(<C1Form onClose={close} />)],
  ];
  if (c.laterPhases) rows.push(["Later-phase settings (test)", `Patient reference SAR ${g.patientReference} · planning conversion ${g.planning.conversionPct}%`, () => setForm(<PlanningForm onClose={close} />)]);
  return (
    <>
      <PageHead title="System settings" />
      <Card title="System settings" icon="settings">
        <div className="tw"><table className="dt" data-settings><tbody>
          {rows.map(([label, value, edit]) => <tr key={label}><td style={{ width: "38%" }}><b>{label}</b></td><td>{value}</td><td className="n">{edit ? <Button size="xs" icon="edit" aria-label={`Edit ${label}`} onClick={edit}>Edit</Button> : <span className="note">Read only</span>}</td></tr>)}
        </tbody></table></div>
      </Card>
      {c.snapKind !== "dataverse" && <UnmappedCodes onForm={setForm} close={close} />}
      <section className="hubgroup" aria-label="Dotcare codes and reference data">
        <h2>Dotcare codes and reference data</h2>
        <div className="hub">
          {SECTIONS.map((x) => (
            <button key={x.id} type="button" className="hub-card" data-section={x.id} onClick={() => { c.deepen("System settings", true); c.setSetupTab(x.id); }}>
              <span className="hub-icon"><Icon name={x.icon} size={20} /></span>
              <span className="hub-copy"><strong>{x.title}</strong><small>{x.card}</small></span>
              <Icon name="chevronRight" size={18} />
            </button>
          ))}
          <button type="button" className="hub-card" data-section="mapping" onClick={() => c.go("mapping")}>
            <span className="hub-icon"><Icon name="link" size={20} /></span>
            <span className="hub-copy"><strong>Dotcare mapping details</strong><small>Daily unmapped-code check, every configured code and refused duplicates.</small></span>
            <Icon name="chevronRight" size={18} />
          </button>
        </div>
      </section>
      {form}
    </>
  );
}

/** Unmapped Dotcare codes (change 20): visits with these codes are left out until mapped. */
function UnmappedCodes({ onForm, close }: { onForm: (f: ReactNode) => void; close: () => void }) {
  const c = useData(), s = c.data.setup;
  const [pick, setPick] = useState<Record<string, string>>({});
  const [err, setErr] = useState<Record<string, string>>({});
  const registry = useMemo(() => codeRegistry(s, { bu: c.names.bu }), [s, c.names]);
  const options = (u: UnmappedCode): [string, string][] =>
    u.codeType === "Business unit" ? c.data.bus.map((b) => [b.id, b.name])
    : u.codeType === "Department" || u.codeType === "Care unit" ? LIMIT_GROUPS.map((x): [string, string] => [x, `${GROUP_LABEL[x]} · ${per(x)}`])
    : [];
  const save = async (u: UnmappedCode) => {
    const k = u.codeType + "|" + u.code, v = pick[k];
    if (!v) return setErr({ ...err, [k]: "Please choose what this code maps to." });
    const check = validateDotcareCode(u.code, u.codeType, registry, null);
    if (check.errors.length) {
      if (check.duplicateOf) await c.recordDuplicate({ code: u.code, attemptedFor: `${u.codeType} mapping`, existingOwner: `${check.duplicateOf.target} (${check.duplicateOf.type})` });
      return setErr({ ...err, [k]: check.errors[0] });
    }
    const nid = (list: { id: string }[], pre: string) => pre + String(Math.max(0, ...list.map((x) => +x.id.split("-")[1] || 0)) + 1).padStart(2, "0");
    let op: SetupOp, target = "";
    if (u.codeType === "Business unit") { op = { kind: "upsert", collection: "buMappings", record: { id: nid(s.buMappings, "BM-"), businessUnitId: v, dotcareCode: u.code, active: true } }; target = `BU ${c.names.bu(v)}`; }
    else if (u.codeType === "Department") { op = { kind: "upsert", collection: "departmentMappings", record: { id: nid(s.departmentMappings, "DM-"), name: u.code, dotcareCode: u.code, limitGroup: v as LimitGroup, active: true } }; target = `Department ${u.code} · ${GROUP_LABEL[v as LimitGroup]}`; }
    else { op = { kind: "upsert", collection: "careUnits", record: { id: nid(s.careUnits, "CU-"), name: u.code, dotcareCode: u.code, limitGroup: v as LimitGroup, active: true } }; target = `Unit ${u.code} · ${GROUP_LABEL[v as LimitGroup]}`; }
    setErr({ ...err, [k]: "" });
    await c.saveSetup([op], [{ event: "Setting changed", recordType: "Dotcare code mapping", record: u.code, field: u.codeType, old: "Unmapped", new: `Mapped to ${target}`, note: `${u.visits} visits counted from the next refresh` }], "Saved");
  };
  const list = c.unmapped.codes, snap = c.source === "snapshot";
  return (
    <Card title={<>{snap ? "Unmapped source values" : "Unmapped Dotcare codes"} {list.length > 0 && <span className="count-badge" aria-label={`${list.length} unmapped`}>{list.length}</span>}</>} icon="link" sub={snap ? "Contractor, Account Name and department values in the SQL snapshots that match no account or department mapping. Their rows are left out until mapped. An account is matched by its record (Account Name), or by its code or name ignoring letter case." : "Visits with these codes are left out until mapped."} id="unmapped">
      {!list.length ? <Empty title={snap ? "All source values are mapped." : "All Dotcare codes are mapped."} icon="checkCircle" /> : (
        <div className="tw"><table className="dt" data-unmapped-settings>
          <thead><tr><th>{snap ? "Source value" : "Dotcare code"}</th><th>Kind</th><th className="n">{snap ? "Rows left out" : "Visits left out"}</th><th>Map to</th><th></th></tr></thead>
          <tbody>{list.map((u) => {
            const k = u.codeType + "|" + u.code, opts = options(u);
            return (
              <tr key={k} data-code={u.code}>
                <td className="code">{u.code}<span className="sub">First seen {shortDay(u.firstDay)}</span></td>
                <td>{u.codeType}</td>
                <td className="n">{int(u.visits)}</td>
                <td>{u.codeType === "Account" ? <span className="note">{c.live ? "An account in the Account table" : "A new insurance account"}</span> : <Select ariaLabel={`Map ${u.code} to`} value={pick[k] || ""} onChange={(v) => { setPick({ ...pick, [k]: v }); setErr({ ...err, [k]: "" }); }} error={err[k] || undefined} options={[["", "Choose…"] as [string, string]].concat(opts)} />}
                  {err[k] && <span className="sub t-red" role="alert">{err[k]}</span>}</td>
                <td className="n">{u.codeType === "Account" ? (c.live ? null : <Button size="xs" kind="primary" icon="plus" onClick={() => onForm(<AccountForm preCode={u.code} onClose={close} />)}>Add account</Button>) : <Button size="xs" kind="primary" aria-label={`Save mapping for ${u.code}`} onClick={() => save(u)}>Save</Button>}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
    </Card>
  );
}

/** One reference-data section (Back returns to System settings). */
function Section({ sec }: { sec: SectionDef }) {
  const c = useData(), s = c.data.setup;
  const [form, setForm] = useState<ReactNode>(null);
  const close = () => setForm(null);
  const tab = sec.id;
  const [filters, setFilters] = useViewState<Record<string, { query: string; status: string }>>("filters", {});
  const filter = filters[tab] ?? { query: "", status: "all" };
  const update = (patch: Partial<typeof filter>) => setFilters({ ...filters, [tab]: { ...filter, ...patch } });
  const matches = (active: boolean | undefined, ...values: string[]) =>
    (filter.status === "all" || (active == null ? "missing" : active ? "active" : "inactive") === filter.status)
    && values.join(" ").toLowerCase().includes(filter.query.trim().toLowerCase());
  const accounts = s.accounts.filter(a => matches(a.active, a.name, a.dotcareCode, c.names.teamOfCode(a.ownerTeam)));
  const bus = c.data.bus.flatMap(b => {
    const mappings = s.buMappings.filter(m => m.businessUnitId === b.id);
    return (mappings.length ? mappings : [undefined]).filter(m => matches(m?.active, b.name, m?.dotcareCode ?? "")).map(m => ({ b, m }));
  });
  const departments = s.departmentMappings.filter(m => matches(m.active, m.name, m.dotcareCode, GROUP_LABEL[m.limitGroup]));
  const units = s.careUnits.filter(u => matches(u.active, u.name, u.dotcareCode, GROUP_LABEL[u.limitGroup]));
  const types = s.actionTypes.filter(t => matches(t.active, t.name, c.names.team(t.owner)));
  const membersOf = (id: string) => s.teamMembers.filter(m => m.active && m.teamId === id).map(m => m.userName).sort((a, b) => a.localeCompare(b));
  const teams = s.teams.filter(t => matches(t.active, t.name, t.code, ...membersOf(t.id))).sort((a, b) => a.name.localeCompare(b.name));
  const members = s.teamMembers.filter(m => matches(m.active, m.userName, c.names.team(m.teamId))).sort((a, b) => c.names.team(a.teamId).localeCompare(c.names.team(b.teamId)) || a.userName.localeCompare(b.userName));
  const counts: Record<string, number> = { accounts: accounts.length, bus: bus.length, depts: departments.length + units.length, types: types.length, teams: teams.length };
  const E = ({ on }: { on: () => void }) => <td className="n"><Button size="xs" icon="edit" onClick={on}>Edit</Button></td>;
  const q = c.base.quality, bf = c.data.feed.backfill;
  const add: Record<string, ReactNode> = {
    accounts: <Button kind="primary" icon="plus" onClick={() => setForm(<AccountForm onClose={close} />)}>Add account</Button>,
    bus: <Button kind="primary" icon="plus" onClick={() => setForm(<BuMappingForm onClose={close} />)}>Map a BU code</Button>,
    depts: <><Button icon="plus" onClick={() => setForm(<DepartmentMappingForm onClose={close} />)}>Map a department code</Button><Button kind="primary" icon="plus" onClick={() => setForm(<CareUnitForm onClose={close} />)}>Add care unit</Button></>,
    teams: <><Button icon="plus" onClick={() => setForm(<TeamMemberForm onClose={close} />)}>Add member</Button><Button kind="primary" icon="plus" onClick={() => setForm(<TeamForm onClose={close} />)}>Add team</Button></>,
    types: <Button kind="primary" icon="plus" onClick={() => setForm(<TypeForm onClose={close} />)}>Add action type</Button>,
  };
  const active = (on: boolean) => (on ? <Chip tone="ok" sm>Active</Chip> : <Chip sm>Inactive</Chip>);
  const table = (show: boolean, children: ReactNode) => (show ? <div className="tw">{children}</div> : null);
  return (
    <>
      <PageHead eyebrow="System settings" title={sec.title} sub={tab === "accounts" && c.live ? `Accounts come from the Account table in Dataverse and are read only here. The app loads ${LIVE_ACCOUNT_NAMES.join(", ")} and every account that has a limit rule or an alert subscription. To add another, choose it in Add rule (Settings › Limit rules).` : sec.note}>{tab === "accounts" && c.live ? null : add[tab]}</PageHead>
      <Card title={tab === "depts" ? "Departments" : undefined} icon={tab === "depts" ? "layers" : undefined} sub={tab === "depts" ? "Department code from the source and the limit group its charges count toward." : undefined}>
        {tab in counts && <>
          <div className="toolbar">
            <SearchBox placeholder="Search this section" value={filter.query} onChange={query => update({ query })} />
            <Select label="Status" value={filter.status} onChange={status => update({ status })}
              options={([["all", "All statuses"], ["active", "Active"], ["inactive", "Inactive"]] as [string, string][]).concat(tab === "bus" ? [["missing", "Not mapped"]] : [])} />
            <span className="note grow" role="status">{counts[tab]} records</span>
          </div>
          {!counts[tab] && <Empty title="No matching records">Clear the search or change the status filter.</Empty>}
        </>}
        {tab === "accounts" && table(accounts.length > 0,
          <table className="dt"><thead><tr><th>Account</th><th>{c.live ? "Account code" : "Dotcare account code"}</th><th>Owner team</th><th>Active</th><th className="n">Rules</th><th></th></tr></thead>
            <tbody>{accounts.map((a) => <tr key={a.id}><td><b>{a.name}</b></td><td className="code">{a.dotcareCode}</td><td>{c.names.teamOfCode(a.ownerTeam)}</td><td>{active(a.active)}</td><td className="n">{s.rules.filter((r) => r.accountId === a.id).length}</td>{c.live ? <td></td> : <E on={() => setForm(<AccountForm rec={a} onClose={close} />)} />}</tr>)}</tbody></table>)}
        {tab === "bus" && table(bus.length > 0,
          <table className="dt"><thead><tr><th>Business unit</th><th>Source</th><th>Dotcare BU code</th><th>Mapping active</th><th></th></tr></thead>
            <tbody>{bus.map(({ b, m }) => m ? <tr key={m.id}><td><b>{b.name}</b></td><td className="note">Dataverse · businessunit</td><td className="code">{m.dotcareCode}</td><td>{active(m.active)}</td><E on={() => setForm(<BuMappingForm rec={m} onClose={close} />)} /></tr> : <tr key={b.id}><td><b>{b.name}</b></td><td className="note">Dataverse · businessunit</td><td><Chip tone="warn" sm>No Dotcare code</Chip></td><td>—</td><td></td></tr>)}</tbody></table>)}
        {tab === "depts" && table(departments.length > 0,
          <table className="dt" data-departments><thead><tr><th>Department</th><th>Department code</th><th>Limit group</th><th>Counted per</th><th>Active</th><th></th></tr></thead>
            <tbody>{departments.map((m) => <tr key={m.id}><td><b>{m.name}</b></td><td className="code">{m.dotcareCode}</td><td>{GROUP_LABEL[m.limitGroup]}</td><td>{GROUP_UNIT[m.limitGroup] === "night" ? "Patient-night" : "Unique patient"}</td><td>{active(m.active)}</td><E on={() => setForm(<DepartmentMappingForm rec={m} onClose={close} />)} /></tr>)}</tbody></table>)}
        {tab === "teams" && table(teams.length > 0,
          <table className="dt" data-teams><thead><tr><th>Team</th><th>Code</th><th>Members</th><th>Teams chat ID</th><th>Active</th><th></th></tr></thead>
            <tbody>{teams.map((t) => <tr key={t.id}><td><b>{t.name}</b></td><td className="code">{t.code}</td><td>{membersOf(t.id).join(", ") || "—"}</td><td style={{ maxWidth: 220, overflowWrap: "anywhere" }}>{t.teamsChatId || "—"}</td><td>{active(t.active)}</td><E on={() => setForm(<TeamForm rec={t} onClose={close} />)} /></tr>)}</tbody></table>)}
        {tab === "types" && table(types.length > 0,
          <table className="dt"><thead><tr><th>Name</th><th>Owner team</th><th>Scope fields</th><th>Direction</th><th className="n">Due days</th><th>Active</th><th></th></tr></thead>
            <tbody>{types.map((t) => <tr key={t.id}><td><b>{t.name}</b></td><td>{c.names.team(t.owner)}</td><td>{t.scope.map((k) => FIELD[k]).join(", ") || "—"}</td><td>{t.direction}</td><td className="n">{t.dueDays}</td><td>{active(t.active)}</td><E on={() => setForm(<TypeForm rec={t} onClose={close} />)} /></tr>)}</tbody></table>)}
        {tab === "feed" && c.source === "snapshot" && (c.linesLoading || c.inpLoading ? <Empty title="Loading the service lines…" /> : c.serviceLines ? <LinesFeed /> : <SnapshotFeed />)}
        {tab === "feed" && c.source !== "snapshot" && <div>
          <div className="kpis"><Kpi label="Last refresh" value={`${shortDay(c.asof)}, 23:00`} icon="refresh" sub="Simulated Dotcare feed" /><Kpi label="Backfill" value={bf ? "Loaded" : "Not used"} icon="database" sub={bf ? `${shortDay(bf[0])} to ${shortDay(bf[1])}` : "Teaching data set"} /><Kpi label="Charge lines in feed" value={int(q.total)} icon="doc" sub="All days in this data set" /><Kpi label="Left out: unmapped codes" value={int(q.unmappedLines)} icon="link" tone={q.unmappedLines ? "warn" : "ok"} sub={`SAR ${int(q.unmappedCharge)} not counted until mapped`} /></div>
          <h3 style={{ margin: "16px 0 8px", fontSize: 15 }}>Data-quality counters</h3>
          <div className="tw"><table className="dt compact" data-quality><thead><tr><th>Check</th><th className="n">Lines</th><th>How it is treated</th></tr></thead>
            <tbody>{([["No account", q.noAccount, "Left out. They cannot be matched to a rule."], ["No doctor", q.noDoctor, "Counted. Shown as Not recorded in the drill-down."], ["No diagnosis", q.noDiagnosis, "Counted. Shown as Not recorded in the drill-down."], ["Negative amount, not a credit note", q.negative, "Counted as billed."], ["Duplicate line ID", q.duplicate, "The second copy is left out."], ["Account, BU or unit code not in Setup", q.unmappedLines, "Left out and listed under Unmapped Dotcare codes."]] as [string, number, string][]).map((r) => <tr key={r[0]}><td>{r[0]}</td><td className="n"><b>{int(r[1])}</b></td><td>{r[2]}</td></tr>)}</tbody></table></div>
          <p className="note" style={{ marginTop: 8 }}>{int(q.cancelled)} cancelled lines are left out and {int(q.credit)} credit notes reduce the charge.</p>
        </div>}
      </Card>
      {tab === "teams" && (
        <Card title="Team members" icon="users">
          {members.length ? <div className="tw"><table className="dt" data-team-members><thead><tr><th>Person</th><th>Team</th><th>Active</th><th></th></tr></thead>
            <tbody>{members.map((m) => <tr key={m.id}><td><b>{m.userName}</b></td><td>{c.names.team(m.teamId)}</td><td>{active(m.active)}</td><E on={() => setForm(<TeamMemberForm rec={m} onClose={close} />)} /></tr>)}</tbody></table></div>
            : <Empty title={s.teamMembers.length ? "No matching members" : "No team members yet"} />}
        </Card>
      )}
      {tab === "depts" && (
        <Card title="Care units" sub="Each charge line carries its unit code. INP and ICU charges are attributed by this code, never inferred from the amount." icon="bed">
          {units.length ? <div className="tw"><table className="dt" data-units><thead><tr><th>Unit</th><th>Dotcare unit code</th><th>Limit group</th><th>Active</th><th></th></tr></thead>
            <tbody>{units.map((u) => <tr key={u.id}><td><b>{u.name}</b></td><td className="code">{u.dotcareCode}</td><td>{`${GROUP_LABEL[u.limitGroup]} · ${per(u.limitGroup)}`}</td><td>{active(u.active)}</td><E on={() => setForm(<CareUnitForm rec={u} onClose={close} />)} /></tr>)}</tbody></table></div>
            : <Empty title="No matching care units">Clear the search or change the status filter.</Empty>}
        </Card>
      )}
      {form}
    </>
  );
}

/** Data feed section of the live app: the service lines of the month, as read when the app opened. */
function LinesFeed() {
  const c = useData(), L = c.serviceLines!;
  const lines = L.set.opd.concat(L.set.inp);
  const days = new Set(lines.map((l) => isoToDay(l.at.slice(0, 10))));
  const last = days.size ? Math.max(...days) : 0;
  const missing = Array.from({ length: last }, (_, k) => k + 1).filter((d) => !days.has(d));
  const codesOf = (g: "OPD_ER" | "INP_ICU") => new Set(L.codes.filter((q) => !q.deactivated && q.accountId === c.sel.accountId && q.group === g).map((q) => q.code.toLowerCase()));
  const excluded = exclude(L.set.opd, codesOf("OPD_ER")).concat(exclude(L.set.inp, codesOf("INP_ICU"))).filter((l) => l.excluded).length;
  // The excluded codes are marked first, so a line is given one reason only.
  const split = splitInpatient(exclude(L.set.inp, codesOf("INP_ICU"))), left = split.left, noPrice = L.set.inp.filter((l) => l.cls === "Medication" && l.price == null).length;
  return (
    <div data-lines-feed>
      <div className="kpis">
        <Kpi label="Latest service day" value={last ? shortDay(last) : "None"} icon="refresh" sub="Service date in Dataverse" />
        <Kpi label="Days with lines" value={int(days.size)} icon="calendar" sub={missing.length ? `No lines on ${missing.map(shortDay).join(", ")}` : "Every day so far"} tone={missing.length ? "warn" : "ok"} />
        <Kpi label="Service lines of the month" value={int(lines.length)} icon="database" sub={`OPD + ER ${int(L.set.opd.length)} · Inpatient ${int(L.set.inp.length)}`} />
        <Kpi label="Excluded lines" value={int(excluded)} icon="doc" sub="Of the selected account" />
      </div>
      <h3 style={{ margin: "16px 0 8px", fontSize: 15 }}>How the service lines are read</h3>
      <div className="tw"><table className="dt compact" data-quality><thead><tr><th>Check</th><th className="n">Lines</th><th>How it is treated</th></tr></thead>
        <tbody>{([
          ["No patient code", lines.filter((l) => !l.patient).length, "The charge is counted; the lines cannot be told apart by patient."],
          ["No specialty", lines.filter((l) => !l.spec).length, "Counted, and shown as Unknown in the Drill-down."],
          ["No doctor", lines.filter((l) => !l.doc).length, "Counted, and shown as Unknown in the Drill-down."],
          ["On the exclusion list", excluded, "Not charged and not listed. The patient and the night are still counted."],
          ["Inpatient: package lines", left.package.length, "Outside the INP and ICU limits, with no night."],
          ["Inpatient: package days without a paid night", left.packageDay.length, "Outside the INP and ICU limits."],
          ["Inpatient: one-day cases", left.oneDay.length, "No package and no paid Accommodation in the visit: the whole visit is outside the INP and ICU limits."],
          ["Inpatient: medicines above SAR " + MEDICINE_PRICE_CAP, left.medicine.length, "Not charged. The night is still counted."],
          ["Inpatient: rooms the contract does not state", split.PENDING.lines.length, "IMCU, Nursery, Isolation and ICU Isolation: in neither limit until Bupa confirms them in writing."],
          ["Inpatient: medicines without a unit price", noPrice, "Counted, because the price cannot be checked."],
        ] as [string, number, string][]).map((r) => <tr key={r[0]}><td>{r[0]}</td><td className="n"><b>{int(r[1])}</b></td><td>{r[2]}</td></tr>)}</tbody></table></div>
      <p className="note" style={{ marginTop: 8 }}>All accounts and business units are counted here. The lines are read when the app opens: reload to read new ones.</p>
    </div>
  );
}

/** Data feed section on SQL snapshot data: what was loaded and how each case is treated. */
function SnapshotFeed() {
  const c = useData(), i = c.snap!;
  const last = i.dates.length ? i.dates[i.dates.length - 1] : null;
  const missing = Array.from({ length: i.maxDay }, (_, k) => k + 1).filter((d) => !i.snapshotDays.includes(d));
  return (
    <div data-snapshot-feed>
      <div className="kpis">
        <Kpi label="Latest snapshot" value={last ? shortDay(isoToDay(last)) : "None"} icon="refresh" sub={c.snapKind === "dataverse" ? "DataDate in Dataverse" : "Test copy"} />
        <Kpi label="Snapshot days" value={int(i.dates.length)} icon="calendar" sub={missing.length ? `No snapshot on ${missing.map(shortDay).join(", ")}` : "One for every day so far"} tone={missing.length ? "warn" : "ok"} />
        <Kpi label="Summary rows used" value={int(i.summaryRows)} icon="doc" sub="One per DataDate, contractor and department" />
        <Kpi label="Details of the as-of day" value={c.detail.loading ? "Loading" : int(c.detail.all.length)} icon="database" sub={c.detail.date ? `DataDate ${shortDay(isoToDay(c.detail.date))}` : "No snapshot yet"} />
      </div>
      <h3 style={{ margin: "16px 0 8px", fontSize: 15 }}>How the snapshots are read</h3>
      <div className="tw"><table className="dt compact" data-quality><thead><tr><th>Check</th><th className="n">Rows</th><th>How it is treated</th></tr></thead>
        <tbody>{([
          ["DataDate loaded more than once", i.duplicates + c.detail.duplicates, "The copy loaded last is used; older copies are ignored."],
          ["Contractor or department not mapped", c.unmapped.codes.reduce((a, u) => a + u.visits, 0), "Left out and listed under Unmapped source values."],
          ["INP or ICU rows without patient-nights", i.unsupported.reduce((a, u) => a + u.rows, 0), `Not used: INP and ICU are limited per patient-night, so a row with an empty or zero Patient Nights cannot be counted. ${int(i.nightRows)} INP or ICU row${i.nightRows === 1 ? " is" : "s are"} counted.`],
          ["Days without a snapshot", missing.length, "The change between the snapshots before and after is spread evenly over the days in between."],
        ] as [string, number, string][]).map((r) => <tr key={r[0]}><td>{r[0]}</td><td className="n"><b>{int(r[1])}</b></td><td>{r[2]}</td></tr>)}</tbody></table></div>
      <p className="note" style={{ marginTop: 8 }}>{i.buIds.length ? `The snapshot rows carry a business unit (${i.buIds.length} in this month): each unit is judged by its own rule, or by an "All" rule. "All hospitals" is the units added together, so a patient seen in two units counts in both.` : 'No snapshot row has a business unit yet, so the figures are shown for "All hospitals" and judged against rules for all business units.'}{i.merged.length ? ` Several source departments are counted in one limit group (${i.merged.join("; ")}): their patients are added, so a patient in both may count twice.` : ""}</p>
    </div>
  );
}
