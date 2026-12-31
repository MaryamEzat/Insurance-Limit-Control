import { useEffect, useState } from "react";
import { liveSnapshots } from "../../../data";
import { loadExclusions, saveExclusion, type ExclusionCode, type ExclusionGroup } from "../../../data/dataverse/exclusionsDataverse";
import { fmtDay, isoToDay } from "../../../domain/calendar";
import { useData, type LogChange } from "../../../state/AppStore";
import { Pagination, usePagination } from "../../components/Pagination";
import { readSheets } from "../../readSheet";
import { Button, Card, Chip, Empty, Field, Modal, PageHead, SearchBox, Segmented, Select, TextInput } from "../../components/primitives";

const GROUPS: [ExclusionGroup, string][] = [["OPD_ER", "OPD & ER"], ["INP_ICU", "INP & ICU"]];
// The categories of the Bupa exclusion list.
const ALL_CATEGORIES = ["Surgical procedures", "Oncology drugs", "Immunological drugs", "CT scan", "MRI", "Nuclear medicine", "Blood & blood products", "Hemodialysis", "Ventilator", "Holter", "Other"];
const CATEGORIES: Record<ExclusionGroup, string[]> = { OPD_ER: ALL_CATEGORIES, INP_ICU: ALL_CATEGORIES };
/** Rows on one page: the list holds thousands of codes. */
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Draft = Omit<ExclusionCode, "id"> & { id?: string };
type State = "all" | "active" | "off";

/** Codes saved at the same time during an import. */
const AT_ONCE = 8;
const key = (x: { accountId: string; group: string; code: string }) => `${x.accountId}|${x.group}|${x.code.toLowerCase()}`;
/** "OPD & ER", "ER", "INP and ICU"... to the limit group; null when it names neither or both. */
const groupOf = (v: string): ExclusionGroup | null => {
  const opd = /\b(opd|er)\b/i.test(v), inp = /\b(inp|icu)\b/i.test(v);
  return opd === inp ? null : opd ? "OPD_ER" : "INP_ICU";
};

/**
 * The rows of an Excel file with the headings Service code, Service name and Limit group (Category and Deactivate may be added).
 * The first sheet with those headings is used.
 */
function codesOf(sheets: string[][][], accountId: string): { codes: Draft[]; wrong: string[] } {
  for (const rows of sheets) {
    const head = (rows[0] || []).map((h) => h.toLowerCase().replace(/[^a-z]/g, ""));
    const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
    const code = col("servicecode", "code"), name = col("servicename", "name"), group = col("limitgroup"), category = col("category"), off = col("deactivate");
    if (code < 0 || name < 0 || group < 0) continue;
    const codes: Draft[] = [], wrong: string[] = [];
    rows.slice(1).forEach((r, i) => {
      const g = groupOf(r[group] || "");
      if (!r[code] || !r[name] || !g) wrong.push(`Row ${i + 2}: ${!r[code] ? "no service code" : !r[name] ? "no service name" : `limit group "${r[group] || ""}" is not OPD & ER or INP & ICU`}.`);
      else codes.push({ code: r[code], name: r[name].slice(0, 200), group: g, accountId, category: (category >= 0 && r[category]) || "Other", deactivated: off >= 0 && /^(yes|true|1)$/i.test(r[off] || "") });
    });
    return { codes, wrong };
  }
  throw new Error("No sheet has the headings Service code, Service name and Limit group in its first row.");
}

/** Settings › Exclusions: the codes that are not in the limit. A code is deactivated, never deleted. */
export function Exclusions() {
  const c = useData();
  const [rows, setRows] = useState<ExclusionCode[] | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [state, setState] = useState<State>("all");
  const [group, setGroup] = useState<"all" | ExclusionGroup>("all");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [list, setList] = useState<{ accountId: string; file: string; sheets: string[][][] | null; done: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const live = liveSnapshots();

  const load = () => loadExclusions().then((r) => { setRows(r); setError(""); c.applyExclusions(r); }, (e) => setError(message(e)));
  useEffect(() => { if (live) load(); }, [live]);

  const find = q.trim().toLowerCase();
  const all = rows || [];
  const shown = all.filter((x) => (state === "all" || x.deactivated === (state === "off")) && (group === "all" || x.group === group) && (!find || [x.name, x.code, x.category].some((v) => v.toLowerCase().includes(find))));
  const pg = usePagination(shown, [state, group, find].join("|"));

  const head = <PageHead title="Exclusions" />;
  if (!live) return <>{head}<Card><Empty title="Only in the live app">Exclusion codes are kept in Dataverse.</Empty></Card></>;

  const edit = c.perms.editSetup;
  const accounts = c.data.setup.accounts;
  const taken = (e: Draft, all: Draft[]) => all.some((x) => x.id !== e.id && !x.deactivated && x.accountId === e.accountId && x.group === e.group && x.code.toLowerCase() === e.code.toLowerCase());
  const open = (d: Draft) => { setProblem(""); setDraft(d); };

  const groupName = (g: ExclusionGroup) => GROUPS.find(([k]) => k === g)![1];
  /** The code is saved by now: a problem here is about the Activity log only, and is shown as that. */
  const log = (changes: LogChange[], done: string) =>
    c.writeAndLog("Saved, but writing the Activity log", async () => ({ changes, message: done }));
  /** One Activity log row for a new code, or one for each field that changed. */
  const logCode = (e: Draft, done: string) => {
    const was = e.id ? (rows || []).find((x) => x.id === e.id) : undefined;
    const base = { recordType: "Exclusion code", record: e.code, note: `${c.names.account(e.accountId)} · ${groupName(e.group)}` };
    if (!was) return log([{ ...base, event: "Exclusion added", field: "Code", old: "", new: `${e.code} · ${e.name} · ${e.category}` }], done);
    const fields = (x: Draft): [string, string][] => [["Code", x.code], ["Name", x.name], ["Limit group", groupName(x.group)], ["Category", x.category], ["Account", c.names.account(x.accountId)], ["State", x.deactivated ? "Deactivated" : "Active"]];
    const now = fields(e);
    return log(fields(was).flatMap(([field, old], i) => (old === now[i][1] ? [] : [{ ...base, event: "Exclusion changed" as const, field, old, new: now[i][1] }])), done);
  };

  const save = async (d: Draft) => {
    const e = { ...d, name: d.name.trim(), code: d.code.trim() };
    if (!e.code || !e.name || !e.category || !e.accountId) return setProblem("Fill in the code, name, category and account.");
    if (!e.deactivated && taken(e, rows || [])) return setProblem("This code is already excluded for this account and limit group.");
    setSaving(true);
    try { await saveExclusion(e); setDraft(null); await logCode(e, e.id ? "Saved" : "Code added"); await load(); } catch (x) { setProblem(message(x)); } finally { setSaving(false); }
  };

  const pick = async (file: File | undefined) => {
    if (!file || !list) return;
    setProblem("");
    try { setList({ ...list, file: file.name, sheets: await readSheets(file), done: 0 }); } catch (x) { setList({ ...list, file: file.name, sheets: null, done: 0 }); setProblem(message(x)); }
  };
  // What the chosen file would add: a code already in the table (active or not) is left as it is, so a file can be imported again safely.
  let plan: { add: Draft[]; there: number; wrong: string[] } | null = null, unreadable = "";
  if (list?.sheets) {
    try {
      const { codes, wrong } = codesOf(list.sheets, list.accountId);
      const have = new Set((rows || []).map(key)), add: Draft[] = [];
      let there = 0;
      for (const e of codes) { if (have.has(key(e))) there++; else { have.add(key(e)); add.push(e); } }
      plan = { add, there, wrong };
    } catch (x) { unreadable = message(x); }
  }

  const importFile = async () => {
    if (!list || !plan?.add.length || !rows) return;
    const todo = plan.add;
    setSaving(true); setProblem("");
    let done = 0;
    const added: string[] = [];
    try {
      for (; done < todo.length; done += AT_ONCE) {
        // Every save of the group ends before a failure is reported, so the Activity log names exactly the codes that were added.
        const group = todo.slice(done, done + AT_ONCE), ends = await Promise.allSettled(group.map(saveExclusion));
        ends.forEach((r, i) => { if (r.status === "fulfilled") added.push(group[i].code); });
        const failed = ends.find((r) => r.status === "rejected");
        if (failed) throw (failed as PromiseRejectedResult).reason;
        setList((x) => x && { ...x, done: Math.min(done + AT_ONCE, todo.length) });
      }
      setList(null);
    } catch (x) { setProblem(`${message(x)} Some codes are saved. Press Add again to add the rest.`); } finally {
      // One row for the whole file: a list can hold thousands of codes.
      if (added.length) await log([{ event: "Exclusion added", recordType: "Exclusion code", record: list.file, field: "Import", old: "", new: `${added.length} ${added.length === 1 ? "code" : "codes"} added for ${c.names.account(list.accountId)}`, note: added.join(", ") }], `${added.length} ${added.length === 1 ? "code" : "codes"} added`);
      setSaving(false); await load();
    }
  };

  const toggle = async (x: ExclusionCode) => {
    if (x.deactivated && taken({ ...x, deactivated: false }, rows || [])) return setError("This code is already active in another row.");
    const e = { ...x, deactivated: !x.deactivated };
    try { await saveExclusion(e); await logCode(e, e.deactivated ? "Code deactivated" : "Code activated"); await load(); } catch (e) { setError(message(e)); }
  };

  const person = (id?: string) => (c.people as { id?: string; name: string }[]).find((p) => p.id === id)?.name || "—";
  const counts: [State, string, number][] = [["all", "All", all.length], ["active", "Active", all.filter((x) => !x.deactivated).length], ["off", "Deactivated", all.filter((x) => x.deactivated).length]];
  const accountOptions = accounts.map((a) => [a.id, a.name] as [string, string]);

  return (
    <>
      {head}
      <Card title="Exclusion codes" icon="doc" sub="Matched by code, never by words in a name. A code is deactivated, not deleted."
        actions={edit ? <><Button onClick={() => { setProblem(""); setList({ accountId: accounts[0]?.id || "", file: "", sheets: null, done: 0 }); }} disabled={!rows}>Import Excel</Button><Button kind="primary" icon="plus" onClick={() => open({ name: "", code: "", category: "", accountId: accounts[0]?.id || "", group: "OPD_ER", deactivated: false })}>Add code</Button></> : undefined}>
        <div className="qchips">{counts.map(([k, label, n]) => <button key={k} type="button" className="qchip" aria-pressed={state === k} onClick={() => setState(k)}>{label} <b>{n}</b></button>)}</div>
        <div className="toolbar" style={{ margin: "12px 0" }}>
          <Field label="Limit group" float="fixed"><Segmented label="Limit group" value={group} onChange={(v) => setGroup(v as "all" | ExclusionGroup)} options={[["all", "All"], ...GROUPS]} /></Field>
          <SearchBox value={q} onChange={setQ} placeholder="Search code, name, category" />
        </div>
        {error && <p className="note t-red">{error} <Button size="xs" onClick={load}>Try again</Button></p>}
        {!rows ? <Empty title={error ? "The codes could not be loaded" : "Loading…"} />
          : !shown.length ? <Empty title={all.length ? "No codes match" : "No excluded codes yet"} /> : (
            <div className="tw"><table className="dt">
              <thead><tr><th>Code</th><th>Name</th><th>Limit group</th><th>Category</th><th>Account</th><th>State</th><th>Added on</th><th>Added by</th>{edit && <th></th>}</tr></thead>
              <tbody>{pg.rows.map((x) => (
                <tr key={x.id}>
                  <td><b>{x.code}</b></td><td>{x.name}</td><td>{GROUPS.find(([g]) => g === x.group)![1]}</td><td>{x.category}</td><td>{c.names.account(x.accountId)}</td>
                  <td><Chip tone={x.deactivated ? "muted" : "brand"} sm>{x.deactivated ? "Deactivated" : "Active"}</Chip></td>
                  <td className="nw">{x.addedOn ? fmtDay(isoToDay(x.addedOn)) : "—"}</td><td>{person(x.addedBy)}</td>
                  {edit && <td><div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}><Button size="sm" onClick={() => open(x)}>Edit</Button><Button size="sm" onClick={() => toggle(x)}>{x.deactivated ? "Activate" : "Deactivate"}</Button></div></td>}
                </tr>
              ))}</tbody>
            </table></div>
          )}
        <Pagination pager={pg} />
      </Card>
      {draft && (
        <Modal title={draft.id ? "Edit exclusion code" : "Add exclusion code"} onClose={() => setDraft(null)} foot={<><Button kind="primary" disabled={saving} onClick={() => save(draft)}>{saving ? "Saving…" : draft.id ? "Save" : "Add code"}</Button></>}>
          {problem && <p className="note t-red" role="alert">{problem}</p>}
          <div className="fg">
            <TextInput wide label="Service or product code" value={draft.code} onChange={(v) => setDraft({ ...draft, code: v })} />
            <TextInput wide label="Name" value={draft.name} onChange={(v) => setDraft({ ...draft, name: v })} />
            <Select label="Limit group" value={draft.group} onChange={(v) => setDraft({ ...draft, group: v as ExclusionGroup, category: CATEGORIES[v as ExclusionGroup].includes(draft.category) ? draft.category : "" })} options={GROUPS} />
            <Select label="Category" value={draft.category} onChange={(v) => setDraft({ ...draft, category: v })} options={[["", "Choose a category"], ...CATEGORIES[draft.group].map((x) => [x, x] as [string, string])]} />
            <Select label="Account" value={draft.accountId} onChange={(v) => setDraft({ ...draft, accountId: v })} options={accountOptions} />
          </div>
        </Modal>
      )}
      {list && (
        <Modal title="Import Excel" sub="The first row holds the headings: Service code, Service name, Limit group (OPD & ER or INP & ICU). Category is optional." onClose={() => { if (!saving) setList(null); }}
          foot={<Button kind="primary" disabled={saving || !plan?.add.length} onClick={importFile}>{saving ? `Saving ${list.done} of ${plan?.add.length ?? 0}…` : plan?.add.length ? `Add ${plan.add.length} codes` : "Add codes"}</Button>}>
          {(problem || unreadable) && <p className="note t-red" role="alert">{problem || unreadable}</p>}
          <div className="fg">
            <Select label="Account" value={list.accountId} disabled={saving} onChange={(v) => setList({ ...list, accountId: v })} options={accountOptions} />
          </div>
          <input type="file" aria-label="Excel file" accept=".xlsx,.csv" disabled={saving} onChange={(e) => pick(e.target.files?.[0])} style={{ margin: "14px 0" }} />
          {plan && !saving && <p className="note">{plan.add.length} new codes. {plan.there > 0 && `${plan.there} already in the table or repeated, left as they are. `}{plan.wrong.length > 0 && `${plan.wrong.length} rows are skipped. ${plan.wrong.slice(0, 3).join(" ")}`}</p>}
          {saving && <p className="note">Keep this window open until it finishes.</p>}
        </Modal>
      )}
    </>
  );
}
