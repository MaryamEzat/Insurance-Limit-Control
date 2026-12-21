import { useLayoutEffect, useRef, useState } from "react";
import { fmtDay, shortDay } from "../../domain/calendar";
import { avg, compact, int, sar } from "../../domain/format";
import type { DayRow } from "../../domain/engine/limits";
import { COLOR_OF } from "./primitives";

/** Chart colours are CSS variables (src/styles/app.css), so the charts follow light and dark mode. */
const C = { primary: "var(--chart-primary)", grid: "var(--chart-grid)", axis: "var(--chart-axis)", ink: "var(--chart-ink)", rush: "var(--chart-rush)", limit: "var(--chart-ink)", forecast: "var(--chart-forecast)", ceiling: "var(--chart-ceiling)" };

function useWidth(min = 220) {
  const ref = useRef<HTMLDivElement>(null), [w, setW] = useState(800);
  useLayoutEffect(() => {
    const f = () => ref.current && setW(Math.max(min, ref.current.clientWidth));
    f();
    const o = new ResizeObserver(f);
    if (ref.current) o.observe(ref.current);
    return () => o.disconnect();
  }, []);
  return [ref, w] as const;
}
function ticksFor(lo: number, hi: number, n = 4) {
  const raw = (hi - lo) / n || 1, mag = Math.pow(10, Math.floor(Math.log10(raw))), st = [1, 2, 5, 10].map((m) => m * mag).find((v) => v >= raw) || raw;
  const t: number[] = [];
  for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) t.push(v);
  return t;
}


/** Cumulative average against the limit in force each day (LIM-F-12). */
export function TrendChart({ rows, limits, unitLabel }: { rows: DayRow[]; limits: (number | null)[]; unitLabel: string }) {
  const [box, w] = useWidth(), [h, setH] = useState<number | null>(null);
  const pts = rows.filter((r) => r.cum != null), H = 250, L = 58, R = 96, T = 14, B = 30, last = Math.max(7, rows.length);
  if (!pts.length) return <div ref={box} className="empty">No data yet for this rule.</div>;
  const vals = pts.map((r) => r.cum as number).concat(limits.filter((v): v is number => v != null));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max((hi - lo) * 0.2, hi * 0.02);
  lo = Math.max(0, lo - pad); hi += pad;
  const ticks = ticksFor(lo, hi);
  const X = (d: number) => L + ((d - 1) / (last - 1)) * (w - L - R), Y = (v: number) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const end = pts[pts.length - 1], lim = limits[rows.length - 1];
  const limPath: string[] = [];
  limits.forEach((v, i) => { if (v != null) limPath.push((limPath.length && limits[i - 1] != null ? "L" : "M") + X(i + 1) + " " + Y(v)); });
  if (lim != null) limPath.push("L" + (w - R) + " " + Y(lim));
  const move = (e: React.MouseEvent) => { const b = box.current!.getBoundingClientRect(), d = Math.round(((e.clientX - b.left - L) / (w - L - R)) * (last - 1)) + 1; setH(Math.min(rows.length, Math.max(1, d))); };
  const hr = h ? rows[h - 1] : null;
  return (
    <div className="chart" ref={box} onMouseMove={move} onMouseLeave={() => setH(null)}>
      <svg width={w} height={H} role="img" aria-label={`Cumulative ${unitLabel} against the limit. Latest ${avg(end.cum)}, limit ${avg(lim)}.`}>
        {ticks.map((t) => <g key={t}><line x1={L} x2={w - R} y1={Y(t)} y2={Y(t)} stroke={C.grid} /><text x={L - 8} y={Y(t) + 4} textAnchor="end" fontSize="12" fill={C.axis}>{compact(t)}</text></g>)}
        {Array.from({ length: last }, (_, i) => i + 1).filter((d) => last <= 10 || d === 1 || d % 5 === 0).map((d) => <text key={d} x={X(d)} y={H - 8} textAnchor="middle" fontSize="12" fill={C.axis}>{shortDay(d)}</text>)}
        <path d={limPath.join("")} fill="none" stroke={C.limit} strokeWidth="1.5" strokeDasharray="5 4" />
        <path d={pts.map((r, i) => (i ? "L" : "M") + X(r.day) + " " + Y(r.cum as number)).join("")} fill="none" stroke={C.primary} strokeWidth="2.2" strokeLinejoin="round" />
        {hr && <line x1={X(h!)} x2={X(h!)} y1={T} y2={H - B} stroke="var(--chart-cursor)" />}
        {hr && hr.cum != null && <circle cx={X(h!)} cy={Y(hr.cum)} r="5" fill={C.primary} stroke="var(--chart-ring)" strokeWidth="2" />}
        <circle cx={X(end.day)} cy={Y(end.cum as number)} r="4.5" fill={C.primary} stroke="var(--chart-ring)" strokeWidth="2" />
        <text x={Math.min(X(end.day) + 10, w - R + 8)} y={Y(end.cum as number) - 8} fontSize="12.5" fontWeight="700" fill={C.ink}>{avg(end.cum)}</text>
        {lim != null && <text x={w - R + 8} y={Y(lim) + 14} fontSize="12.5" fill={C.axis}>Limit {int(lim)}</text>}
      </svg>
      {hr && <div className="ctip" style={{ left: X(h!) > w / 2 ? undefined : X(h!) + 12, right: X(h!) > w / 2 ? w - X(h!) + 12 : undefined, top: 18 }}><b>{fmtDay(h!)}</b>Cumulative average {avg(hr.cum)}<br />Limit {avg(limits[h! - 1])}</div>}
      <p className="note">Solid line: cumulative {unitLabel} (SAR). Dashed line: limit in force. The axis does not start at zero.</p>
    </div>
  );
}

/** Charge or count per day, rush days marked (LIM-F-13). */
export function DayBars({ rows, mode, unitLabel, onDay }: { rows: DayRow[]; mode: "n" | "charge"; unitLabel: string; onDay?: (d: number) => void }) {
  const [box, w] = useWidth(), [h, setH] = useState<number | null>(null), L = 62, R = 8, T = 22, B = 28, H = 230;
  const get = (r: DayRow) => (!r.known ? 0 : mode === "n" ? r.n : Math.max(0, r.charge));
  const hi = Math.max(1, ...rows.map(get)) * 1.05, ticks = ticksFor(0, hi);
  const n = Math.max(7, rows.length), slot = (w - L - R) / n, bw = Math.min(34, slot * 0.68), Y = (v: number) => T + ((hi - v) / hi) * (H - T - B);
  const hr = h ? rows[h - 1] : null;
  return (
    <div className="chart" ref={box} onMouseLeave={() => setH(null)}>
      <svg width={w} height={H} role="img" aria-label={`${mode === "n" ? unitLabel : "Charge"} per day. The same figures are in the daily table.`}>
        {ticks.map((t) => <g key={t}><line x1={L} x2={w - R} y1={Y(t)} y2={Y(t)} stroke={C.grid} /><text x={L - 8} y={Y(t) + 4} textAnchor="end" fontSize="12" fill={C.axis}>{compact(t)}</text></g>)}
        {rows.map((r, i) => {
          const x = L + slot * i + (slot - bw) / 2, y = Y(get(r));
          return (
            <g key={r.day} onMouseEnter={() => setH(r.day)} onClick={() => onDay?.(r.day)} style={{ cursor: onDay ? "pointer" : "default" }}>
              <rect x={L + slot * i} y={T} width={slot} height={H - T} fill={h === r.day ? "var(--chart-hover)" : "transparent"} />
              {get(r) > 0 && <rect x={x} y={y} width={bw} height={Math.max(1, H - B - y)} rx="4" fill={r.rush ? C.rush : C.primary} />}
              {r.rush && <text x={x + bw / 2} y={y - 6} textAnchor="middle" fontSize="11.5" fontWeight="700" fill="var(--chart-rush-ink)">Busy day</text>}
              {(n <= 10 || r.day === 1 || r.day % 5 === 0) && <text x={x + bw / 2} y={H - 8} textAnchor="middle" fontSize="12" fill={C.axis}>{shortDay(r.day)}</text>}
            </g>
          );
        })}
      </svg>
      {hr && <div className="ctip" style={{ left: h! > n / 2 ? undefined : L + slot * h!, right: h! > n / 2 ? w - L - slot * (h! - 1) : undefined, top: 20 }}><b>{fmtDay(h!)}</b>{!hr.known ? <>No daily figure: needs a snapshot on this day and the day before.</> : <>{unitLabel}: {int(hr.n)}<br />Charge: {sar(hr.charge)}<br />Average that day: {avg(hr.avg)}</>}{hr.rush && <><br />Busy day: {Math.round((hr.ratio || 0) * 100)}% of usual volume</>}</div>}
    </div>
  );
}

/** Horizontal bars against a limit marker. */
export function LimitBars({ rows, limit }: { rows: { label: string; sub: string; v: number | null; goal?: boolean }[]; limit: number }) {
  const max = Math.max(limit, ...rows.map((r) => r.v || 0)) * 1.06;
  return (
    <div className="bars">
      {rows.map((r) => (
        <div className="brow" key={r.label}>
          <div><b>{r.label}</b><small>{r.sub}</small></div>
          <div className="track">{!(r.goal && (r.v == null || r.v <= 0)) && <i className={r.goal ? "goal" : ""} style={{ width: (Math.max(0, r.v || 0) / max) * 100 + "%", background: r.goal ? undefined : (r.v || 0) > limit ? COLOR_OF.red : C.primary }} />}<em style={{ left: (limit / max) * 100 + "%" }} /></div>
          <div className="bv">{r.v == null ? "—" : r.goal && r.v < 0 ? "Not possible" : avg(r.v)}</div>
        </div>
      ))}
      <div className="brow ax"><span /><div className="track"><span style={{ left: (limit / max) * 100 + "%" }}>Limit {int(limit)}</span></div><span /></div>
    </div>
  );
}

/** Diverging bars: contribution above (+) or below (−) what the limit allows. */
export function PushBars({ rows, onPick }: { rows: { v: string; label: string; contribution: number }[]; onPick?: (v: string) => void }) {
  const mx = Math.max(1, ...rows.map((r) => Math.abs(r.contribution)));
  return (
    <div className="bars" style={{ gap: 8 }}>
      {rows.map((r) => (
        <div className="brow" key={r.v} style={{ gridTemplateColumns: "minmax(0,150px) minmax(60px,1fr) 84px" }}>
          <div>{onPick ? <button className="link" onClick={() => onPick(r.v)}>{r.label}</button> : <b>{r.label}</b>}</div>
          <div className="track mid"><i style={{ [r.contribution < 0 ? "right" : "left"]: "50%", width: (Math.abs(r.contribution) / mx) * 50 + "%", background: r.contribution > 0 ? COLOR_OF.red : C.primary }} /></div>
          <div className="bv">{(Math.round(r.contribution) > 0 ? "+" : "") + int(r.contribution)}</div>
        </div>
      ))}
      <div className="brow ax" style={{ gridTemplateColumns: "minmax(0,150px) minmax(60px,1fr) 84px" }}><span /><div className="ends"><span>Pulls the average down</span><span>Pushes it up</span></div><span /></div>
    </div>
  );
}

/** Monthly charge against the limit total with the forecast dashed (Synapse V7 trend). */
type CPoint = { c: number; cap: number; ok?: boolean };
/**
 * Cumulative charge against the limit total. Points with ok === false (no snapshot that day) are not drawn.
 * `forecast2`: a second forecast, dotted; `labels` names the two forecasts in the legend.
 */
export function CeilingChart({ actual, forecast, forecast2, labels, day }: { actual: CPoint[]; forecast: CPoint[]; forecast2?: CPoint[]; labels?: [string, string]; day: number }) {
  const [box, w] = useWidth(), H = 240, L = 56, R = 16, T = 12, B = 28;
  const seen = actual.filter((p) => p.ok !== false);
  const all = seen.concat(forecast, forecast2 || []), max = Math.max(1, ...all.flatMap((p) => [p.c, p.cap])) * 1.08, n = actual.length + Math.max(forecast.length, forecast2?.length || 0);
  const X = (i: number) => L + (i / Math.max(1, n - 1)) * (w - L - R), Y = (v: number) => T + ((max - v) / max) * (H - T - B);
  const path = (pts: CPoint[], k: "c" | "cap", off: number) => { let pen = false; return pts.map((p, i) => { if (p.ok === false) { pen = false; return ""; } const s = (pen ? "L" : "M") + X(i + off) + "," + Y(p[k]); pen = true; return s; }).join(" "); };
  const fc = [actual[actual.length - 1]].concat(forecast), fc2 = forecast2 ? [actual[actual.length - 1]].concat(forecast2) : [];
  const dots = actual.map((p, i) => ({ p, i })).filter(({ p }, i) => p.ok !== false && (actual[i - 1]?.ok === false || i === 0) && (actual[i + 1]?.ok === false || i === actual.length - 1));
  return (
    <div className="chart" ref={box}>
      <svg width={w} height={H} role="img" aria-label="Cumulative charge against the limit total, forecast dashed">
        {ticksFor(0, max).map((t) => <g key={t}><line x1={L} x2={w - R} y1={Y(t)} y2={Y(t)} stroke={C.grid} /><text x={L - 8} y={Y(t) + 4} textAnchor="end" fontSize="11.5" fill={C.axis}>{compact(t)}</text></g>)}
        {[1, 7, 14, 21, n].filter((d) => d <= n).map((d) => <text key={d} x={X(d - 1)} y={H - 8} textAnchor="middle" fontSize="11.5" fill={C.axis}>{shortDay(d)}</text>)}
        <path d={path(actual, "cap", 0)} fill="none" stroke={C.ceiling} strokeWidth="2.4" />
        <path d={path(actual, "c", 0)} fill="none" stroke={C.primary} strokeWidth="2.4" />
        {dots.map(({ p, i }) => <g key={i}><circle cx={X(i)} cy={Y(p.cap)} r="3.5" fill={C.ceiling} /><circle cx={X(i)} cy={Y(p.c)} r="3.5" fill={C.primary} /></g>)}
        {forecast.length > 0 && <><path d={path(fc, "cap", actual.length - 1)} fill="none" stroke={C.ceiling} strokeWidth="2" strokeDasharray="6 5" /><path d={path(fc, "c", actual.length - 1)} fill="none" stroke={C.primary} strokeWidth="2" strokeDasharray="6 5" /></>}
        {fc2.length > 1 && <><path d={path(fc2, "cap", actual.length - 1)} fill="none" stroke={C.ceiling} strokeWidth="1.6" strokeDasharray="1.5 4" strokeLinecap="round" opacity=".8" /><path d={path(fc2, "c", actual.length - 1)} fill="none" stroke={C.primary} strokeWidth="1.6" strokeDasharray="1.5 4" strokeLinecap="round" opacity=".8" /></>}
        <line x1={X(day - 1)} x2={X(day - 1)} y1={T} y2={H - B} stroke="var(--chart-vline)" strokeDasharray="3 4" />
      </svg>
      <div className="legend"><span><i style={{ background: C.primary }} />Charge</span><span><i style={{ background: C.ceiling }} />Limit total (count × limit)</span>{labels ? <><span>Dashed: {labels[0]}</span>{fc2.length > 1 && <span>Dotted: {labels[1]}</span>}</> : <span>Dashed: forecast</span>}</div>
    </div>
  );
}

export function HBar({ v, max, color = C.primary }: { v: number; max: number; color?: string }) {
  return <div className="hbar"><i style={{ width: Math.max(0, Math.min(100, (v / Math.max(1, max)) * 100)) + "%", background: color }} /></div>;
}

/**
 * Part-to-whole as ranked horizontal bars (one hue, largest first): more than 6 parts are compared
 * more exactly on one baseline than as donut slices. Each row is labelled with amount and share.
 * A long list shows its `top` rows and one line for all the others (so the shares still add up), with a link to show every row.
 */
export function RankedShareBars({ rows, total, unit = "SAR", onPick, top = 8 }: { rows: { label: string; value: number; sub?: string }[]; total: number; unit?: string; onPick?: (label: string) => void; top?: number }) {
  const [h, setH] = useState<string | null>(null), [all, setAll] = useState(false);
  const ranked = rows.slice().sort((a, b) => b.value - a.value);
  const shown = all ? ranked : ranked.slice(0, top), rest = ranked.slice(shown.length);
  const restValue = rest.reduce((s, r) => s + Math.max(0, r.value), 0);
  const max = Math.max(1, ...ranked.map((r) => r.value));
  const share = (v: number) => (total > 0 ? ((v / total) * 100).toFixed(1) : "0.0") + "%";
  const cols = "minmax(0,130px) minmax(40px,1fr) 118px";
  return (
    <>
      <div className="bars" style={{ gap: 8 }} role="list" aria-label="Share by category">
        {shown.map((r) => (
          <div key={r.label} role="listitem" className="brow" style={{ gridTemplateColumns: cols, background: h === r.label ? "var(--chart-hover)" : undefined, borderRadius: 6 }}
            onMouseEnter={() => setH(r.label)} onMouseLeave={() => setH(null)} title={`${r.label}: ${unit} ${int(r.value)} · ${share(r.value)} of the total${r.sub ? " · " + r.sub : ""}`}>
            <div>{onPick ? <button className="link" onClick={() => onPick(r.label)}>{r.label}</button> : <b>{r.label}</b>}{r.sub && <small>{r.sub}</small>}</div>
            <div className="track"><i style={{ width: (Math.max(0, r.value) / max) * 100 + "%", background: C.primary, borderRadius: "0 4px 4px 0" }} /></div>
            <div className="bv">{compact(r.value)} <span className="t-muted" style={{ fontWeight: 500 }}>· {share(r.value)}</span></div>
          </div>
        ))}
        {rest.length > 0 && (
          <div role="listitem" className="brow" style={{ gridTemplateColumns: cols }} title={`${rest.length} more: ${unit} ${int(restValue)} · ${share(restValue)} of the total`}>
            <div><b className="t-muted">{rest.length} more</b><small>all the others</small></div>
            <div className="track" aria-hidden="true" />
            <div className="bv">{compact(restValue)} <span className="t-muted" style={{ fontWeight: 500 }}>· {share(restValue)}</span></div>
          </div>
        )}
      </div>
      {ranked.length > top && <div style={{ marginTop: 10 }}><button type="button" className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? `Show the top ${top}` : `Show all ${ranked.length}`}</button></div>}
    </>
  );
}
