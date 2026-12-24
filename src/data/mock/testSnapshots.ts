/**
 * Test copy of the Charge Per Unique Patient snapshots, built from the demo patient-level data.
 * It lets the snapshot path run outside the Power Apps host (npm run dev, e2e) and gives a cross-check:
 * on every snapshot day the snapshot figures must equal the figures counted from the patient-level lines.
 *
 * Like the real SQL source (24 Dec): OPD & ER counted per unique patient, INP and ICU counted per patient-night (the
 * summary's Patient Nights column), no business unit (all hospitals together), one snapshot per day. The details carry the
 * exact count of the whole doctor and the whole specialty, and Charge Per Patient has one row per patient and department.
 * To exercise the edge cases it also has
 *   - no snapshot on day 7 (a day the Dataflow did not run), and
 *   - an older, wrong copy of day 3 that a later load replaced (the later copy must win).
 */
import { iso, isoToDay } from "../../domain/calendar";
import { buildReadModel, type ResolvedLine } from "../../domain/engine/readModel";
import type { DotcareFeed, LimitGroup, NightStay, PatientSnapshotRow, Setup, SnapshotDetailRow, SnapshotSummaryRow } from "../../domain/types";
import type { ChargeSnapshotRepository } from "../repositories";

export const TEST_SNAPSHOT_GAP_DAY = 7;
export const TEST_SNAPSHOT_STALE_DAY = 3;

const loadedOn = (day: number, hour = 10) => `${iso(day + 1)}T${String(hour).padStart(2, "0")}:00:00Z`;
const medicalDepartment = (l: ResolvedLine) => (l.vt === "R" ? "ER" : "Outpatient");

/** The charge lines (and nights, for INP and ICU) of one contractor and limit group, all business units together. */
interface Block { contractor: string; group: LimitGroup; /** The source's department value of the summary row (INP, ICU). */ code: string; dept: (l: ResolvedLine) => string; lines: ResolvedLine[]; nights: NightStay[] }

/** `contractors`: only these contractor names (account names) are written; all when omitted. */
export function createTestSnapshots(feed: DotcareFeed, setup: Setup, contractors?: string[]): ChargeSnapshotRepository {
  let cache: { summary: SnapshotSummaryRow[]; blocks: Block[]; doctorKey: Map<string, string>; serviceId: Map<string, string>; days: Set<number> } | null = null;
  const build = () => {
    if (cache) return cache;
    const model = buildReadModel(feed, setup);
    const name = new Map(setup.accounts.map((a) => [a.id, a.name] as const));
    const blocks = new Map<string, Block>();
    model.idx.forEach((x) => {
      const contractor = name.get(x.accountId) || x.accountId;
      if (contractors && !contractors.includes(contractor)) return;
      const code = setup.departmentMappings.find((m) => m.limitGroup === x.group)?.dotcareCode || x.group;
      const k = contractor + "|" + x.group;
      const b = blocks.get(k) || { contractor, group: x.group, code, dept: x.group === "OPD_ER" ? medicalDepartment : () => code, lines: [], nights: [] };
      b.lines.push(...x.lines.filter((l) => !l.plan));
      b.nights.push(...x.nights);
      blocks.set(k, b);
    });
    // Like the real source, the ICU limit is written as two departments, ICU and CCU. A whole specialty (so each doctor) and a whole
    // patient go to one of them, so the exact doctor / specialty counts and the patient-nights stay exact in each part.
    const hash = (s: string) => [...s].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
    [...blocks.entries()].forEach(([k, b]) => {
      if (b.group !== "ICU") return;
      blocks.delete(k);
      const ccu = (l: ResolvedLine) => hash(l.specialty || "") % 3 === 0;
      blocks.set(k + "|ICU", { ...b, code: "ICU", dept: () => "ICU", lines: b.lines.filter((l) => !ccu(l)), nights: b.nights.filter((n) => hash(n.patientId) % 3 !== 0) });
      blocks.set(k + "|CCU", { ...b, code: "CCU", dept: () => "CCU", lines: b.lines.filter(ccu), nights: b.nights.filter((n) => hash(n.patientId) % 3 === 0) });
    });
    const all = [...blocks.values()].flatMap((b) => b.lines);
    const doctorKey = new Map([...new Set(all.map((l) => l.doctor).filter(Boolean))].sort().map((d, i) => [d, String(10001 + i)] as const));
    const serviceId = new Map([...new Set(all.map((l) => l.service).filter(Boolean))].sort().map((s, i) => [s, String(501 + i)] as const));
    const days = new Set<number>();
    for (let d = 1; d <= feed.maxDay; d++) if (d !== TEST_SNAPSHOT_GAP_DAY) days.add(d);
    const summary: SnapshotSummaryRow[] = [];
    blocks.forEach((b) => {
      const sorted = b.lines.slice().sort((a, c) => a.day - c.day), stays = b.nights.slice().sort((a, c) => a.day - c.day);
      const night = b.group !== "OPD_ER", seen = new Set<string>(), nightSeen = new Set<string>();
      let i = 0, j = 0, charge = 0;
      for (let d = 1; d <= feed.maxDay; d++) {
        while (i < sorted.length && sorted[i].day <= d) {
          const l = sorted[i++];
          charge += l.amount;
          if (!night && l.status === "active") seen.add(l.patientId);
        }
        while (night && j < stays.length && stays[j].day <= d) { const n = stays[j++]; nightSeen.add(n.patientId + "@" + n.day); seen.add(n.patientId); }
        if (!days.has(d)) continue;
        const row = { dataDate: iso(d), contractor: b.contractor, department: night ? b.code : "OPD & ER", charge, uniquePatients: seen.size, patientNights: night ? nightSeen.size : 0 };
        summary.push({ ...row, id: `SNAP-${b.contractor}-${b.group}-${b.code}-${d}`, createdOn: loadedOn(d) });
        if (d === TEST_SNAPSHOT_STALE_DAY) summary.push({ ...row, id: `SNAP-${b.contractor}-${b.group}-${b.code}-${d}-old`, charge: Math.round(charge / 2), uniquePatients: Math.round(seen.size / 2), patientNights: Math.round(row.patientNights / 2), createdOn: loadedOn(d, 8) });
      }
    });
    cache = { summary, blocks: [...blocks.values()], doctorKey, serviceId, days };
    return cache;
  };
  return {
    kind: "test",
    loadSummary: async (from, to) => structuredClone(build().summary.filter((s) => s.dataDate >= from && s.dataDate <= to)),
    async loadDetails(dataDate) {
      const b = build(), day = isoToDay(dataDate);
      if (!b.days.has(day)) return [];
      const out: SnapshotDetailRow[] = [];
      b.blocks.forEach((blk) => {
        const night = blk.group !== "OPD_ER";
        const ls = blk.lines.filter((l) => l.day <= day && l.status === "active");
        // The exact count of a whole doctor and a whole specialty: distinct patients, and distinct patient-nights for INP and ICU.
        const distinct = (key: (l: ResolvedLine) => string, unit: (l: ResolvedLine) => string) => {
          const m = new Map<string, Set<string>>();
          ls.forEach((l) => { const k = key(l); m.set(k, (m.get(k) || new Set()).add(unit(l))); });
          return m;
        };
        const docPat = distinct((l) => l.doctor, (l) => l.patientId), specPat = distinct((l) => l.specialty, (l) => l.patientId);
        const docNight = distinct((l) => l.doctor, (l) => l.u), specNight = distinct((l) => l.specialty, (l) => l.u);
        const g = new Map<string, { l: ResolvedLine; patients: Set<string>; charge: number }>();
        blk.lines.forEach((l) => {
          if (l.day > day) return;
          const k = [blk.dept(l), l.specialty, l.doctor, l.service].join("|");
          const r = g.get(k) || { l, patients: new Set<string>(), charge: 0 };
          r.charge += l.amount;
          if (l.status === "active") r.patients.add(l.patientId);
          g.set(k, r);
        });
        g.forEach((r, k) => out.push({
          id: `DET-${blk.contractor}-${blk.group}-${day}-${k}`, dataDate, contractor: blk.contractor, medicalDepartment: blk.dept(r.l), specialty: r.l.specialty,
          doctorKey: b.doctorKey.get(r.l.doctor) || "", doctorName: r.l.doctor, serviceId: b.serviceId.get(r.l.service) || "", serviceName: r.l.service,
          charge: r.charge, uniquePatients: r.patients.size,
          doctorPatients: docPat.get(r.l.doctor)?.size ?? 0, specialtyPatients: specPat.get(r.l.specialty)?.size ?? 0,
          ...(night ? { doctorNights: docNight.get(r.l.doctor)?.size ?? 0, specialtyNights: specNight.get(r.l.specialty)?.size ?? 0 } : {}),
          createdOn: loadedOn(day),
        }));
      });
      return out;
    },
    async loadPatients(dataDate) {
      const b = build(), day = isoToDay(dataDate);
      if (!b.days.has(day)) return [];
      const out: PatientSnapshotRow[] = [];
      b.blocks.forEach((blk) => {
        const night = blk.group !== "OPD_ER";
        const by = new Map<string, { patient: string; dept: string; visits: Set<string>; units: Set<string>; charge: number }>();
        blk.lines.forEach((l) => {
          if (l.day > day || l.status !== "active") return;
          const dept = blk.dept(l), k = l.patientId + "|" + dept;
          const r = by.get(k) || { patient: l.patientId, dept, visits: new Set<string>(), units: new Set<string>(), charge: 0 };
          r.visits.add(l.visitId);
          r.units.add(l.u);
          r.charge += l.amount;
          by.set(k, r);
        });
        by.forEach((r, k) => out.push({
          id: `PAT-${blk.contractor}-${day}-${k}`, dataDate, patientCode: r.patient, patientId: r.patient.replace(/\D/g, ""), department: r.dept,
          visits: r.visits.size, nights: night ? r.units.size : 0, charge: r.charge, createdOn: loadedOn(day),
          accountName: blk.contractor,
        }));
      });
      return out;
    },
  };
}

/** For data sets without snapshots. */
export const noSnapshots: ChargeSnapshotRepository = { kind: "test", loadSummary: async () => [], loadDetails: async () => [], loadPatients: async () => [] };
