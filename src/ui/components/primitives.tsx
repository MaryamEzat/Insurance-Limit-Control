import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ALERT_LABEL, ALERT_SEVERITY, isExpected, SAFETY, STATUS_LABEL } from "../../domain/constants";
import { int } from "../../domain/format";
import { SCREENS, type ScreenId } from "../../domain/permissions";
import { GROUP_META } from "../../navigation";
import { useApp } from "../../state/AppStore";
import type { AlertType, LimitStatus } from "../../domain/types";
import { Icon, type IconName } from "../icons";
import { DateInput, Dropdown, TimeInput, fieldClass, isChosen, problemText, type FloatMode, type Opt, type Problem } from "./pickers";

type Tone = "ok" | "warn" | "bad" | "info" | "muted" | "brand";
export const TONE_OF: Record<LimitStatus, Tone> = { green: "ok", amber: "warn", red: "bad", nodata: "muted" };
export const COLOR_OF: Record<LimitStatus, string> = { green: "var(--status-green)", amber: "var(--status-amber)", red: "var(--status-red)", nodata: "var(--status-nodata)" };
const GLYPH: Record<LimitStatus, IconName> = { green: "checkCircle", amber: "alert", red: "alert", nodata: "clock" };

export function Chip({ tone = "muted", children, icon, sm, expected, title }: { tone?: Tone; children: ReactNode; icon?: IconName; sm?: boolean; expected?: boolean; title?: string }) {
  return <span className={`chip ${tone}${sm ? " sm" : ""}${expected ? " expected" : ""}`} title={title}>{icon && <Icon name={icon} size={13} />}{children}</span>;
}
export function StatusChip({ s, pre, label, sm, title }: { s: LimitStatus; pre?: string; label?: string; sm?: boolean; title?: string }) {
  return <Chip tone={TONE_OF[s]} icon={GLYPH[s]} sm={sm} title={title}>{pre ? pre + " " : ""}{label || STATUS_LABEL[s]}</Chip>;
}
/** The four alert types look different: forecast types use a dashed outline. */
export function AlertTypeChip({ t, sm }: { t: AlertType; sm?: boolean }) {
  return <Chip tone={TONE_OF[ALERT_SEVERITY[t]]} icon={isExpected(t) ? "trend" : "alert"} expected={isExpected(t)} sm={sm}>{ALERT_LABEL[t]}</Chip>;
}
export function LevelChip({ s, nights }: { s: LimitStatus; nights: boolean }) {
  const label = { green: "Within limit", amber: "Warning", red: "Above limit", nodata: nights ? "Few nights" : "Few patients" }[s];
  return <StatusChip s={s} label={label} sm />;
}

export function Button({ kind, size, icon, children, ...rest }: { kind?: "primary" | "danger" | "ghost"; size?: "sm" | "xs"; icon?: IconName; children?: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={["btn", kind, size].filter(Boolean).join(" ")} {...rest}>{icon && <Icon name={icon} size={size ? 15 : 17} />}{children}</button>;
}

/**
 * Label, control and hint. `float` draws the label inside the box until the box has a value or focus (`filled` says it has one),
 * then on its top border; "fixed" keeps it on the border (segmented controls, buttons); "search" leaves room for the magnifier.
 */
export function Field({ label, hint, error, wide, children, htmlFor, float, filled, disabled, invalid }: { label: ReactNode; hint?: ReactNode; error?: Problem; wide?: boolean; children: ReactNode; htmlFor?: string; float?: FloatMode; filled?: boolean; disabled?: boolean; invalid?: boolean }) {
  const msg = problemText(error);
  return <div className={fieldClass({ wide, float, filled, disabled, invalid: invalid || !!error })}><label htmlFor={htmlFor}>{label}</label>{children}{msg ? <span className="hint err" role="alert">{msg}</span> : hint && <span className="hint">{hint}</span>}</div>;
}
/** A dropdown in the app's theme (src/ui/components/pickers.tsx), not the browser's own list. */
export function Select({ label, value, onChange, options, disabled, wide, hint, error, onBlur, style, ariaLabel, search, searchLabel, onSearch, emptyText }: { label?: string; value: string; onChange: (v: string) => void; options: Opt[]; disabled?: boolean; wide?: boolean; hint?: string; error?: Problem; onBlur?: () => void; style?: React.CSSProperties; ariaLabel?: string; search?: boolean; searchLabel?: string; onSearch?: (text: string) => void; emptyText?: string }) {
  const sel = <Dropdown label={label} ariaLabel={ariaLabel} value={value} disabled={disabled} onChange={onChange} options={options} style={style} invalid={!!error} onBlur={onBlur} search={search} searchLabel={searchLabel} onSearch={onSearch} emptyText={emptyText} />;
  return label ? <Field label={label} wide={wide} hint={hint} error={error} float filled={isChosen(options, value)} disabled={disabled}>{sel}</Field> : sel;
}
/** `error` is a message (red input, the message under it) or true (red input only); `onBlur` is called when the person leaves the input. */
export function TextInput({ label, value, onChange, disabled, wide, type = "text", hint, placeholder, error, onBlur }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean; wide?: boolean; type?: string; hint?: ReactNode; placeholder?: string; error?: Problem; onBlur?: () => void }) {
  // Dates and times use the app's own pickers, never the browser's.
  if (type === "date") return <DateInput label={label} value={value} onChange={onChange} disabled={disabled} wide={wide} hint={hint} error={error} onBlur={onBlur} />;
  if (type === "time") return <TimeInput label={label} value={value} onChange={onChange} disabled={disabled} wide={wide} hint={hint} error={error} onBlur={onBlur} />;
  return <Field label={label} wide={wide} hint={hint} error={error} float filled={value !== ""} disabled={disabled}><input className={"input" + (error ? " err" : "")} type={type} aria-label={label} aria-invalid={error ? true : undefined} value={value} disabled={disabled} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} /></Field>;
}
export function NumberInput({ label, value, onChange, hint, error, onBlur, min, max, step, wide }: { label: string; value: number | ""; onChange: (v: number | "") => void; hint?: ReactNode; error?: Problem; onBlur?: () => void; min?: number; max?: number; step?: number; wide?: boolean }) {
  return <Field label={label} hint={hint} error={error} wide={wide} float filled={value !== ""}><input className={"input" + (error ? " err" : "")} type="number" aria-label={label} aria-invalid={error ? true : undefined} value={value} min={min} max={max} step={step} onChange={(e) => onChange(e.target.value === "" ? "" : +e.target.value)} onBlur={onBlur} /></Field>;
}
export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: [T, string][]; label: string }) {
  return <div className="seg" role="group" aria-label={label}>{options.map(([k, l]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}>{l}</button>)}</div>;
}
export function Tabs<T extends string>({ items, value, onChange }: { items: [T, string, number?, boolean?][]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {items.map(([k, l, n, hot]) => <button key={k} type="button" role="tab" aria-selected={k === value} onClick={() => onChange(k)}>{l}{n != null && <span className={"cnt" + (hot ? " bad" : "")}>{n}</span>}</button>)}
    </div>
  );
}
export function QuickChips<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, string, number?][] }) {
  return <div className="qchips">{items.map(([k, l, n]) => <button key={k} type="button" className="qchip" aria-pressed={value === k} onClick={() => onChange(k)}>{l}{n != null && <span className="c">{n}</span>}</button>)}</div>;
}
/** A search box with its own floating label (the placeholder shows once the box has focus). */
export function SearchBox({ value, onChange, placeholder, label = "Search" }: { value: string; onChange: (v: string) => void; placeholder: string; label?: string }) {
  return (
    <Field label={label} float="search" filled={value !== ""}>
      <label className="search"><Icon name="search" size={17} /><input aria-label={placeholder} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />{value && <button type="button" className="link" aria-label="Clear search" onClick={() => onChange("")}><Icon name="x" size={14} /></button>}</label>
    </Field>
  );
}

const flat = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/\s*\(test\)/g, "").replace(/\s+/g, " ").trim();
/** Where the page sits: its menu group, the parent page when there is one, then the page itself (the last crumb, not a link). */
function useCrumbs(title: string, eyebrow?: string) {
  const c = useApp();
  const meta = SCREENS[c.screen], group = GROUP_META[meta.group].label;
  const open = (id: ScreenId) => () => { c.go(id, true); };
  const first = c.navigation.find((i) => i.group === meta.group);
  const out: { label: string; go?: () => void }[] = [{ label: group, go: first && first.id !== c.screen ? open(first.id) : undefined }];
  if (eyebrow && flat(eyebrow) !== flat(group) && flat(eyebrow) !== flat(meta.title)) {
    const parent = c.navigation.find((i) => flat(i.title) === flat(eyebrow));
    out.push({ label: eyebrow, go: parent && parent.id !== c.screen ? open(parent.id) : undefined });
  }
  if (flat(title) === flat(meta.title)) out.push({ label: meta.title });
  else out.push({ label: meta.title, go: open(c.screen) }, { label: title });
  return out;
}
/** The breadcrumb trail of the current page. `lead` is an extra first crumb (a `<li>`), such as the app name in the header. */
export function Crumbs({ title, eyebrow, lead }: { title: string; eyebrow?: string; lead?: ReactNode }) {
  const crumbs = useCrumbs(title, eyebrow);
  return (
    <nav className="crumbs" aria-label="Breadcrumb"><ol>
      {lead}
      {crumbs.map((k, i) => {
        const last = i === crumbs.length - 1;
        return <li key={i}>{k.go && !last ? <button type="button" onClick={k.go}>{k.label}</button> : <span aria-current={last ? "page" : undefined}>{k.label}</span>}</li>;
      })}
    </ol></nav>
  );
}
/** The page's title and parent page are shown in the app header (see `Shell`); each `PageHead` hands them over through this. */
export type HeadInfo = { title: string; eyebrow?: string } | null;
export const HeadContext = createContext<((h: HeadInfo) => void) | null>(null);
/**
 * Page heading. The title and the breadcrumb trail live in the app header; this is what sits under it: a Back button whenever the
 * page was opened from another view (Back steps through history, so the previous view comes back with its filters, selection and
 * scroll position), a short description and the page's actions. `eyebrow` names a parent page that is not the menu group (a crumb).
 */
export function PageHead({ title, sub, children, eyebrow }: { title: string; sub?: ReactNode; children?: ReactNode; eyebrow?: string }) {
  const c = useApp(), setHead = useContext(HeadContext);
  useLayoutEffect(() => { setHead?.({ title, eyebrow }); return () => setHead?.(null); }, [title, eyebrow]);
  // Without the app header around it (no provider) the title stays here.
  const own = !setHead;
  // Inside the app header, Back sits beside the title there (see `Shell`).
  if (!own && !sub && !children) return null;
  return (
    <header className="page-head">
      {own && c.backLabel && <button type="button" className="btn icon-only" aria-label={`Back to ${c.backLabel}`} title={`Back to ${c.backLabel}`} onClick={c.back}><Icon name="chevronLeft" size={20} /></button>}
      <div className="ph-copy">{own && <h1>{title}</h1>}{sub && <p>{sub}</p>}</div>
      {children && <div className="acts">{children}</div>}
    </header>
  );
}
export function Card({ title, sub, icon, actions, children, flush, className, id }: { title?: ReactNode; sub?: ReactNode; icon?: IconName; actions?: ReactNode; children?: ReactNode; flush?: boolean; className?: string; id?: string }) {
  return (
    <section className={["card", flush && "flush", className].filter(Boolean).join(" ")} id={id}>
      {title && <div className="card-head">{icon && <span className="ic"><Icon name={icon} size={18} /></span>}<div className="tt"><h2>{title}</h2>{sub && <p>{sub}</p>}</div>{actions && <div className="ca">{actions}</div>}</div>}
      {children}
    </section>
  );
}
export function Kpi({ label, value, sub, icon = "gauge", tone = "brand", extra }: { label: string; value: ReactNode; sub?: ReactNode; icon?: IconName; tone?: Tone; extra?: ReactNode }) {
  const cls = tone === "brand" ? "" : "tone-" + tone;
  return <article className={"kpi " + cls}><span className="kic"><Icon name={icon} size={19} /></span><div className="kb"><small>{label}</small><div className="kv">{value}{extra}</div>{sub && <span className="ks">{sub}</span>}</div></article>;
}
export const Safety = ({ text = SAFETY }: { text?: string }) => <div className="safety"><Icon name="shield" size={17} /><div><b>Clinical safety: </b>{text}</div></div>;
export function Empty({ title, children, icon = "info" }: { title: string; children?: ReactNode; icon?: IconName }) {
  return <div className="empty"><span className="eic"><Icon name={icon} size={22} /></span><b>{title}</b>{children && <div className="note">{children}</div>}</div>;
}
export const Errors = ({ list }: { list: string[] }) => (list.length ? <div className="errors" role="alert">{list.map((e) => <p key={e}>{e}</p>)}</div> : null);
export const Check = ({ ok, children }: { ok: boolean; children: ReactNode }) => <div><span className={ok ? "ok-t" : "bad-t"}>{ok ? "✓ Reconciled" : "✕ Does not reconcile"}</span> · {children}</div>;

/** Dialog in the Talent Acquisition style. `icon` is kept for callers but not drawn: the dialog shows a brand edge instead. */
export function Modal({ title, sub, onClose, children, foot, wide, status, danger }: { title: string; sub?: ReactNode; icon?: IconName; onClose: () => void; children: ReactNode; foot?: ReactNode; wide?: boolean; status?: string; danger?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const q = () => [...(ref.current?.querySelectorAll<HTMLElement>("button,select,input,textarea") || [])].filter((e) => !(e as HTMLButtonElement).disabled);
    const first = q().find((e) => !e.classList.contains("x-close"));
    (first || ref.current)?.focus();
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab") {
        const l = q();
        if (!l.length) return;
        if (e.shiftKey && document.activeElement === l[0]) { e.preventDefault(); l[l.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === l[l.length - 1]) { e.preventDefault(); l[0].focus(); }
      }
    };
    document.addEventListener("keydown", k);
    return () => { document.removeEventListener("keydown", k); prev?.focus?.(); };
  }, []);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={"modal" + (wide ? " wide" : "") + (danger ? " danger" : "")} role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        <div className="modal-head"><div><h2>{title}</h2>{sub && <p>{sub}</p>}</div><button type="button" className="btn ghost x x-close" aria-label="Close" onClick={onClose}><Icon name="x" size={18} /></button></div>
        <div className="modal-body">{children}</div>
        {/* Pressing a footer button must not take focus from the field being edited: leaving the field shows its message, which moves the button before the click lands. */}
        <div className="modal-foot" onMouseDown={(e) => { if ((e.target as HTMLElement).closest("button")) e.preventDefault(); }}>{status && <span className="status"><i />{status}</span>}<button type="button" className="btn ghost" onClick={onClose}>Cancel</button>{foot}</div>
      </div>
    </div>
  );
}

/**
 * A round icon button with a tooltip (row actions in a table). The words are in the tooltip and the accessible name; on a phone,
 * where a card has room and nothing to hover, they show beside the icon (app.css).
 */
export function IconAction({ icon, label, tip, children, disabled, onClick }: { icon: IconName; label: string; tip: ReactNode; children: ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <Tip text={tip}>
      <button type="button" className="icon-act" aria-label={label} disabled={disabled} onClick={onClick}><Icon name={icon} size={16} strokeWidth={1.6} /><span className="ia-text">{children}</span></button>
    </Tip>
  );
}

export function Paged<T>({ rows, size = 50, children }: { rows: T[]; size?: number; children: (vis: T[]) => ReactNode }) {
  const [n, setN] = useState(size);
  useEffect(() => setN(size), [rows.length, size]);
  return <>{children(rows.slice(0, n))}{rows.length > n && <div className="toolbar" style={{ marginTop: 10, marginBottom: 0 }}><Button size="sm" onClick={() => setN(n + size)}>Show {Math.min(size, rows.length - n)} more</Button><span className="note">{int(n)} of {int(rows.length)} rows</span></div>}</>;
}

/** Small helper for "x of y" figures that must never show NaN. */
export const ratio = (a: number, b: number) => (b > 0 ? a / b : null);

/**
 * A tooltip in the app's style, shown on hover or keyboard focus of its child. It is drawn on the page body (fixed
 * position), so a card or table edge never cuts it; it opens below the child, or above when there is no room.
 */
export function Tip({ text, children, className }: { text: ReactNode; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null), [at, setAt] = useState<{ x: number; y: number; up: boolean } | null>(null);
  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const up = r.bottom + 160 > window.innerHeight;
    setAt({ x: Math.min(Math.max(r.left + r.width / 2, 170), window.innerWidth - 170), y: up ? r.top - 8 : r.bottom + 8, up });
  };
  const hide = () => setAt(null);
  return (
    <span ref={ref} className={"tip-host" + (className ? " " + className : "")} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
      {children}
      {at && createPortal(<span className={"tip" + (at.up ? " up" : "")} role="tooltip" style={{ left: at.x, top: at.y }}>{text}</span>, document.body)}
    </span>
  );
}
/** A small (i): the explanation shows on hover or keyboard focus instead of taking a line of the screen. */
export function HintIcon({ text }: { text: string }) {
  return <Tip text={text}><span className="hint-icon" tabIndex={0} role="img" aria-label={text}><Icon name="info" size={17} /></span></Tip>;
}
