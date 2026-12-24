import { fmtDay, iso } from "../../../domain/calendar";
import { avgWord, GROUP_LABEL, unitWord } from "../../../domain/constants";
import { filterLines, totals } from "../../../domain/engine/drill";
import { detailTotals, snapshotPatientsOn } from "../../../domain/engine/snapshots";
import { avg, int, sar } from "../../../domain/format";
import { useData } from "../../../state/AppStore";
import { Button, Card, Empty, Kpi, StatusChip, TONE_OF } from "../../components/primitives";

/** Key figures shown on every monitoring screen for the selected rule. */
export function KeyStrip() {
  const c = useData();
  const m = c.m!, g = c.sel.group, over = (m.headroom || 0) < 0;
  const snap = c.source === "snapshot";
  const er = g === "OPD_ER" && !snap ? totals(filterLines(c.x, { vt: "R" }, c.asof), 0).C : 0;
  const all = totals(filterLines(c.x, {}, c.asof), 0), both = g === "OPD_ER" ? all.bothOpdEr : 0;
  // INP and ICU count patient-nights, so the patients are counted separately: from the stays, or on snapshots from the summary's unique patients.
  const people = g === "OPD_ER" ? m.N : snap ? snapshotPatientsOn(c.x, c.asof) ?? 0 : new Set(filterLines(c.x, {}, c.asof).map((l) => l.patientId)).size;
  // Snapshots: the OPD / ER split of the charge comes from the details of the same DataDate.
  const split = snap && c.detail.date === iso(c.asof) && c.detail.lines.length ? detailTotals(c.detail.lines).byVt : null;
  const patientsSub = snap ? "OPD + ER, counted once" : `Each patient counted once · ${int(both)} seen in both OPD and ER`;
  const chargeSub = g !== "OPD_ER" ? `Charges attributed to ${GROUP_LABEL[g]} units` : snap ? (split ? `OPD ${int(split.E)} + ER ${int(split.R)}` : "From the SQL summary") : `OPD ${int(m.C - er)} + ER ${int(er)}`;
  return (
    <div className="kpis">
      <Kpi label={avgWord(g)} value={avg(m.avg)} tone={TONE_OF[m.status] === "muted" ? "muted" : TONE_OF[m.status] as "ok"} icon="gauge" sub={`Limit ${avg(c.rule!.limit)}`} extra={<StatusChip s={m.status} sm />} />
      <Kpi label={unitWord(g)} value={int(m.N)} icon={g === "OPD_ER" ? "users" : "bed"} sub={g === "OPD_ER" ? patientsSub : undefined} />
      {g !== "OPD_ER" && <Kpi label="Patients" value={int(people)} icon="users" sub={`${people ? (m.N / people).toFixed(2) : "—"} nights per patient`} />}
      <Kpi label="Charge" value={sar(m.C)} icon="coins" sub={chargeSub} />
      <Kpi label="Limit total" value={sar(m.ceiling)} icon="target" sub={`${int(m.N)} × ${avg(c.rule!.limit)}`} />
      <Kpi label={over ? "Loss to date" : "Room left"} value={sar(over ? m.loss : m.headroom)} tone={over ? "bad" : "ok"} icon={over ? "alert" : "checkCircle"} sub={over ? "Not claimable" : undefined} />
    </div>
  );
}

export function NoRule() {
  const c = useData();
  return (
    <Card>
      <Empty title="No limit configured" icon="settings">
        {c.names.account(c.sel.accountId)} · {c.names.bu(c.sel.buId)} · {GROUP_LABEL[c.sel.group]} has no limit rule in force on {fmtDay(c.asof)}.
        {c.perms.editSetup && <div style={{ marginTop: 10 }}><Button onClick={() => c.go("rules")}>Open Limit rules</Button></div>}
      </Empty>
    </Card>
  );
}

/** A limit group the current data has no source for (INP and ICU on the SQL snapshots). */
export function NoSource() {
  const c = useData();
  const g = c.sel.group, word = GROUP_LABEL[g];
  const seen = c.snap?.deptSeen || [];
  const mine = seen.filter((d) => d.group === g), rows = mine.reduce((a, d) => a + d.rows, 0);
  const list = (xs: typeof seen) => xs.slice(0, 8).map((d) => `${d.department || "(empty)"} (${int(d.rows)})`).join(", ") + (xs.length > 8 ? ", …" : "");
  // Say which of the two causes it is, from what the month's rows actually contain.
  const why = !seen.length
    ? "This month has no summary rows yet."
    : rows
      ? `${int(rows)} row${rows === 1 ? "" : "s"} of Charge Per Unique Patient (${list(mine)}) map to ${word}, but the Patient Nights column is empty or 0 on all of them.`
      : `No Department value in this month's rows maps to ${word}. The values found are: ${list(seen)}. Map the ${word} department in Department groups, or check the spelling in the table.`;
  return (
    <Card>
      <Empty title="No data source yet" icon="database">
        {word} is counted per patient-night, so a row is used only when its Patient Nights is above 0. {why}
      </Empty>
    </Card>
  );
}

export function NotEnough() {
  return <Card><Empty title="Not enough data">No charge has been billed for this limit yet.</Empty></Card>;
}
