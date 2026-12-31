/**
 * Dropdown, date picker and time picker in the app's own theme.
 *
 * They replace the browser's built-in <select> list and <input type="date|time"> pop-ups, which cannot be styled. The closed
 * control keeps the look of every other input (`.select`, `.input`); the open list and the calendar are drawn by the app
 * (src/styles/app.css, "Themed dropdown and date picker") and placed by `usePopover`, which keeps them inside the window,
 * above a dialog and out of its scroll area (they render in a portal on <body> with fixed position).
 *
 * Keyboard (as in a native control): Arrow keys, Home/End, Enter or Space, Escape (closes the list, not the dialog behind it),
 * typing the first letters of an option. Screen readers get a combobox with a listbox, or a button that opens a dialog.
 * This file imports nothing from primitives.tsx (which imports it), so the two never depend on each other at start-up.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { fmtISO } from "../../domain/calendar";
import { Icon } from "../icons";

export type Opt = string | [string, string] | [string, string, boolean];
const norm = (o: Opt) => { const a = Array.isArray(o) ? o : [o, o]; return { value: a[0], label: a[1], disabled: !!a[2] }; };

/** How a field shows its label: floating (inside the box until it has a value or focus), "fixed" (always on the top border) or "search" (floating, after the magnifier). */
export type FloatMode = boolean | "fixed" | "search";
/** Class names of a field wrapper; the floating label itself is drawn by CSS (`.field.float` in app.css). */
export function fieldClass(o: { wide?: boolean; float?: FloatMode; filled?: boolean; disabled?: boolean; invalid?: boolean }): string {
  const { wide, float, filled, disabled, invalid } = o;
  return "field" + (wide ? " wide" : "") + (float ? " float" + (float === "fixed" ? " fl-fixed" : float === "search" ? " fl-search" : "") + (filled ? " filled" : "") + (disabled ? " off" : "") : "") + (invalid ? " bad" : "");
}
/**
 * `error` on an input: a message (shown in red under the input, in place of its hint) or just `true` (the input is red, no message).
 * Falsy means the input is fine.
 */
export type Problem = ReactNode;
export const problemText = (e: Problem): ReactNode => (e && e !== true ? e : null);
/** Whether `value` is one of the options (so a dropdown shows text, and its label floats). */
export const isChosen = (options: Opt[], value: string) => options.some((o) => norm(o).value === value);

/** Label, control and hint (or the error message), the same shell as `Field` in primitives.tsx. */
function Shell({ label, hint, error, wide, children, float = true, filled, disabled, invalid }: { label: ReactNode; hint?: ReactNode; error?: Problem; wide?: boolean; children: ReactNode; float?: FloatMode; filled?: boolean; disabled?: boolean; invalid?: boolean }) {
  const msg = problemText(error);
  return <div className={fieldClass({ wide, float, filled, disabled, invalid: invalid || !!error })}><label>{label}</label>{children}{msg ? <span className="hint err" role="alert">{msg}</span> : hint && <span className="hint">{hint}</span>}</div>;
}

interface Pos { left: number; top?: number; bottom?: number; width: number; maxHeight: number }

/**
 * Where a pop-up goes, always inside the window: under its control, above it when that is the side with room, and, for a pop-up
 * that cannot scroll (the calendar), slid up over the control when neither side has room. A scrollable list takes the side with
 * more room and scrolls inside it. It follows scroll and resize while open.
 */
function usePopover(open: boolean, anchor: RefObject<HTMLElement>, popup: RefObject<HTMLElement>, want: number, fixedWidth?: number, scrollable = true): Pos | null {
  const [pos, setPos] = useState<Pos | null>(null);
  const update = useCallback(() => {
    const el = anchor.current;
    if (!el) return;
    const r = el.getBoundingClientRect(), vh = window.innerHeight, vw = window.innerWidth, gap = 4, gapUp = 14, margin = 8; // Above: clear of the label that sits on the top edge of the control.
    const below = vh - r.bottom - margin - gap, above = r.top - margin - gapUp;
    const width = fixedWidth ?? r.width;
    const left = Math.max(margin, Math.min(r.left, vw - width - margin));
    if (below >= want) return setPos({ left, top: r.bottom + gap, width, maxHeight: want });
    if (above >= want) return setPos({ left, bottom: vh - r.top + gapUp, width, maxHeight: want });
    if (!scrollable) return setPos({ left, top: Math.max(margin, Math.min(r.bottom + gap, vh - want - margin)), width, maxHeight: want });
    const up = above > below, room = Math.max(120, up ? above : below);
    setPos(up ? { left, bottom: vh - r.top + gapUp, width, maxHeight: room } : { left, top: r.bottom + gap, width, maxHeight: room });
  }, [anchor, want, fixedWidth, scrollable]);
  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    update();
    // Scrolling the list itself must not move it; any other scroll (page, dialog) does.
    const onScroll = (e: Event) => { if (popup.current && e.target instanceof Node && popup.current.contains(e.target)) return; update(); };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", update);
    return () => { window.removeEventListener("scroll", onScroll, true); window.removeEventListener("resize", update); };
  }, [open, update, popup]);
  return pos;
}

/* ---------------------------------------------------------------- Dropdown */

/** A list longer than this gets a search box (the same limit as `MultiSelect`). */
const SEARCH_FROM = 8;

/**
 * `invalid` draws the box in red; `onBlur` is called when the person leaves the box or has chosen an option (forms use it to start showing the box's message).
 * A list of more than 8 options, or any list when `search` is set (accounts: the list grows as insurance companies are added), opens with a search box (type part of a name; Arrow keys and Enter choose; Escape closes). Typing a letter on the
 * closed box opens the list with that letter already in the search box. Shorter lists have no search box and keep the type-to-jump keyboard.
 */
export function Dropdown({ value, onChange, options, disabled, label, ariaLabel, style, invalid, onBlur, search, searchLabel = "Search", onSearch, emptyText }: { value: string; onChange: (v: string) => void; options: Opt[]; disabled?: boolean; label?: string; ariaLabel?: string; style?: CSSProperties; invalid?: boolean; onBlur?: () => void; search?: boolean; searchLabel?: string;
  /** Called with the text of the search box as it changes (a lookup fills `options` from it). `emptyText` replaces "Nothing matches your search." */
  onSearch?: (text: string) => void; emptyText?: string }) {
  const all = options.map(norm), searchable = search ?? all.length > SEARCH_FROM;
  const [open, setOpen] = useState(false), [active, setActive] = useState(-1), [q, setQ] = useState("");
  const needle = searchable ? q.trim().toLowerCase() : "";
  const items = needle ? all.filter((o) => o.label.toLowerCase().includes(needle)) : all;
  const trigger = useRef<HTMLButtonElement>(null), list = useRef<HTMLUListElement>(null), pop = useRef<HTMLDivElement>(null), find = useRef<HTMLInputElement>(null), typed = useRef({ text: "", at: 0 });
  const uid = useId();
  // The height follows the whole list, not the matches, so the list does not jump while typing.
  const pos = usePopover(open, trigger, searchable ? pop : list, searchable ? Math.min(360, all.length * 36 + 14 + 52) : Math.min(280, items.length * 36 + 14));
  const selected = items.findIndex((o) => o.value === value);
  const shownText = all.find((o) => o.value === value)?.label;
  const name = label || ariaLabel;

  const openList = (seed = "") => {
    if (disabled) return;
    setQ(seed);
    onSearch?.(seed);
    const from = seed ? all.filter((o) => o.label.toLowerCase().includes(seed.toLowerCase())) : all;
    const at = from.findIndex((o) => o.value === value);
    setActive(!seed && at >= 0 && !from[at].disabled ? at : from.findIndex((o) => !o.disabled));
    setOpen(true);
  };
  const closeList = (back = false) => { setOpen(false); setQ(""); if (back) trigger.current?.focus(); };
  const choose = (i: number) => {
    const o = items[i];
    if (!o || o.disabled) return;
    closeList(searchable);
    if (o.value !== value) onChange(o.value);
    onBlur?.();
  };
  // With a search box the keyboard focus lives in it; the box opens focused, the letter that opened it kept.
  useEffect(() => {
    if (!(open && pos && searchable)) return;
    const f = find.current;
    if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
  }, [open, pos !== null]);
  // A new search starts on its first match.
  useEffect(() => { if (open && searchable) setActive(items.findIndex((o) => !o.disabled)); }, [q]);
  /** The next enabled option from `from` in direction `dir`; `from` itself when there is none. */
  const step = (from: number, dir: 1 | -1) => {
    for (let i = from + dir; i >= 0 && i < items.length; i += dir) if (!items[i].disabled) return i;
    return from;
  };

  // Keep the highlighted option visible while moving with the keyboard.
  useEffect(() => {
    const l = list.current, el = l?.children[active] as HTMLElement | undefined;
    if (!open || !l || !el) return;
    if (el.offsetTop < l.scrollTop) l.scrollTop = el.offsetTop;
    else if (el.offsetTop + el.offsetHeight > l.scrollTop + l.clientHeight) l.scrollTop = el.offsetTop + el.offsetHeight - l.clientHeight;
  }, [open, active, pos !== null]);

  const onKeyDown = (e: ReactKeyboardEvent) => {
    const k = e.key, inFind = e.target === find.current;
    if (k === "Escape") { if (open) { e.preventDefault(); e.stopPropagation(); closeList(searchable); } return; }
    if (k === "Tab") { if (open && searchable && inFind) { e.preventDefault(); closeList(true); onBlur?.(); } return; }
    if (k === "ArrowDown" || k === "ArrowUp") { e.preventDefault(); if (!open) openList(); else setActive((a) => step(a, k === "ArrowDown" ? 1 : -1)); return; }
    if ((k === "Home" || k === "End") && open && !inFind) { e.preventDefault(); setActive(k === "Home" ? step(-1, 1) : step(items.length, -1)); return; }
    if (searchable) {
      if (k === "Enter" || (k === " " && !inFind)) { e.preventDefault(); if (open) choose(active); else openList(); return; }
      // A letter typed on the closed box opens the list with that letter in the search box.
      if (!inFind && k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); openList(k); }
      return;
    }
    const typing = typed.current.text !== "" && Date.now() - typed.current.at < 600;
    if ((k === "Enter" || k === " ") && !(k === " " && open && typing)) { e.preventDefault(); if (open) choose(active); else openList(); return; }
    if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now(), t = typed.current;
      t.text = now - t.at > 600 ? k : t.text + k;
      t.at = now;
      const q = t.text.toLowerCase(), from = open ? active : selected, start = q.length === 1 ? from + 1 : Math.max(from, 0);
      for (let n = 0; n < items.length; n++) {
        const i = (start + n + items.length) % items.length;
        if (!items[i].disabled && items[i].label.toLowerCase().startsWith(q)) { if (!open) setOpen(true); setActive(i); break; }
      }
    }
  };

  const widest = Math.min(26, Math.max(4, ...all.map((o) => o.label.length)));
  const rows = items.map((o, i) => (
    <li key={o.value} id={`${uid}-${i}`} role="option" aria-selected={i === selected} aria-disabled={o.disabled || undefined} data-value={o.value}
      className={"dd-opt" + (i === active ? " active" : "") + (i === selected ? " sel" : "") + (o.disabled ? " off" : "")}
      onMouseMove={() => { if (!o.disabled && i !== active) setActive(i); }} onClick={() => choose(i)}>
      <span>{o.label}</span>{i === selected && <Icon name="check" size={15} />}
    </li>
  ));
  const place = pos && { left: pos.left, top: pos.top, bottom: pos.bottom, minWidth: pos.width, maxHeight: pos.maxHeight };
  const activeId = open && active >= 0 && items[active] ? `${uid}-${active}` : undefined;
  return (
    <>
      <button ref={trigger} type="button" role="combobox" className={"select dd" + (open ? " open" : "") + (invalid ? " err" : "")} aria-label={name} aria-invalid={invalid || undefined} aria-haspopup="listbox" aria-expanded={open}
        aria-controls={open ? uid : undefined} aria-activedescendant={searchable ? undefined : activeId} data-value={value} disabled={disabled}
        onClick={() => (open ? closeList() : openList())} onKeyDown={onKeyDown}
        onBlur={(e) => { if (searchable && pop.current?.contains(e.relatedTarget as Node | null)) return; closeList(); onBlur?.(); }} style={{ minWidth: `calc(${widest}ch + 44px)`, ...style }}>
        <span className="dd-text">{shownText ?? "\u00a0"}</span>
      </button>
      {open && pos && createPortal(
        searchable ? (
          <div ref={pop} className="ms-pop" style={place!}
            onMouseDown={(e) => { if (e.target !== find.current) e.preventDefault(); }}
            onBlur={(e) => { const to = e.relatedTarget as Node | null; if (!to || (!pop.current?.contains(to) && to !== trigger.current)) { closeList(); onBlur?.(); } }}>
            <input ref={find} className="input ms-find" aria-label={searchLabel} placeholder={searchLabel + "…"} autoComplete="off" value={q} onChange={(e) => { setQ(e.target.value); onSearch?.(e.target.value); }} onKeyDown={onKeyDown} aria-controls={uid} aria-activedescendant={activeId} />
            <ul ref={list} id={uid} role="listbox" aria-label={name} className="ms-list">
              {rows}
              {!items.length && <li className="ms-empty" role="presentation">{emptyText ?? "Nothing matches your search."}</li>}
            </ul>
          </div>
        ) : (
          <ul ref={list} id={uid} role="listbox" aria-label={name} className="dd-list" style={place!} onMouseDown={(e) => e.preventDefault()}>{rows}</ul>
        ), document.body)}
    </>
  );
}

/* ------------------------------------------------------------- MultiSelect */

export interface MultiOpt {
  value: string; label: string;
  /** A small tag after the name (an app role, a business unit). */
  note?: string;
  /** Drawn greyed; it can still be ticked. */
  muted?: boolean;
}

/**
 * A dropdown for choosing several options (the people of a subscription). The closed box says what is chosen (the names, or "3 people
 * selected"); the list stays open while options are ticked and has a search box when it is long. Same keyboard as `Dropdown`:
 * Arrow keys move, Enter or Space ticks, Escape closes only the list, Tab closes it. `onBlur` is called when the list closes.
 */
export function MultiSelect({ label, value, onChange, options, noun = "selected", searchLabel = "Find", hint, error, onBlur, disabled, wide, chooseAll }: {
  label: string; value: string[]; onChange: (v: string[]) => void; options: MultiOpt[];
  /** What the chosen options are called when there are more than two ("3 people selected"). */
  noun?: string; searchLabel?: string; hint?: ReactNode; error?: Problem; onBlur?: () => void; disabled?: boolean; wide?: boolean;
  /** Offers "All" as the first row: it ticks or unticks every option shown (those of the search, when there is one). */
  chooseAll?: boolean;
}) {
  const [open, setOpen] = useState(false), [q, setQ] = useState(""), [active, setActive] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null), find = useRef<HTMLInputElement>(null), list = useRef<HTMLUListElement>(null);
  const uid = useId();
  const searchable = options.length > 8;
  const pos = usePopover(open, trigger, pop, Math.min(380, options.length * 36 + (searchable ? 56 : 0) + 56));
  const needle = q.trim().toLowerCase();
  const shown = needle ? options.filter((o) => `${o.label} ${o.note || ""}`.toLowerCase().includes(needle)) : options;
  const chosen = new Set(value);
  const ALL = "__all__", every = shown.length > 0 && shown.every((o) => chosen.has(o.value));
  const items: MultiOpt[] = chooseAll && shown.length ? [{ value: ALL, label: needle ? "All results" : "All" }, ...shown] : shown;
  const names = value.map((id) => options.find((o) => o.value === id)?.label || id);
  const text = names.length <= 2 ? names.join(", ") : `${names.length} ${noun} selected`;
  const at = Math.max(0, Math.min(active, items.length - 1));

  const toggle = (v: string) => {
    if (v !== ALL) return onChange(chosen.has(v) ? value.filter((x) => x !== v) : [...value, v]);
    const here = new Set(shown.map((o) => o.value));
    onChange(every ? value.filter((x) => !here.has(x)) : [...value, ...shown.filter((o) => !chosen.has(o.value)).map((o) => o.value)]);
  };
  const show = () => { if (disabled) return; setQ(""); setActive(Math.max(0, options.findIndex((o) => chosen.has(o.value)))); setOpen(true); };
  const close = (back: boolean) => { setOpen(false); setQ(""); if (back) trigger.current?.focus(); onBlur?.(); };
  useEffect(() => setActive(0), [q]);
  // With a search box the keyboard focus lives in it; the box opens focused.
  useEffect(() => { if (open && pos && searchable) find.current?.focus(); }, [open, pos !== null]);
  // Keep the highlighted option visible while moving with the keyboard.
  useEffect(() => {
    const l = list.current, el = l?.children[at] as HTMLElement | undefined;
    if (!open || !l || !el) return;
    if (el.offsetTop < l.scrollTop) l.scrollTop = el.offsetTop;
    else if (el.offsetTop + el.offsetHeight > l.scrollTop + l.clientHeight) l.scrollTop = el.offsetTop + el.offsetHeight - l.clientHeight;
  }, [open, at, pos !== null]);

  const onKey = (e: ReactKeyboardEvent) => {
    const k = e.key, inFind = e.target === find.current;
    if (k === "Escape") { if (open) { e.preventDefault(); e.stopPropagation(); close(true); } return; }
    if (k === "Tab") { if (open) { if (inFind) { e.preventDefault(); close(true); } else close(false); } return; }
    if (k === "ArrowDown" || k === "ArrowUp") { e.preventDefault(); if (!open) show(); else setActive(Math.max(0, Math.min(items.length - 1, at + (k === "ArrowDown" ? 1 : -1)))); return; }
    if ((k === "Home" || k === "End") && open && !inFind) { e.preventDefault(); setActive(k === "Home" ? 0 : items.length - 1); return; }
    if (k === "Enter" || (k === " " && !inFind)) { e.preventDefault(); if (!open) show(); else if (items[at]) toggle(items[at].value); }
  };

  return (
    <Shell label={label} wide={wide} hint={hint} error={error} filled={value.length > 0} disabled={disabled}>
      <button ref={trigger} type="button" role="combobox" className={"select dd" + (open ? " open" : "") + (error ? " err" : "")} aria-label={label} aria-invalid={error ? true : undefined} aria-haspopup="listbox" aria-expanded={open}
        aria-controls={open ? uid : undefined} data-value={value.join(",")} disabled={disabled} onClick={() => (open ? close(false) : show())} onKeyDown={onKey}
        onBlur={(e) => { if (!pop.current?.contains(e.relatedTarget as Node | null)) { setOpen(false); onBlur?.(); } }}>
        <span className="dd-text" title={names.join(", ")}>{text || "\u00a0"}</span>
      </button>
      {open && pos && createPortal(
        <div ref={pop} className="ms-pop" style={{ left: pos.left, top: pos.top, bottom: pos.bottom, minWidth: pos.width, maxHeight: pos.maxHeight }}
          onMouseDown={(e) => { if (e.target !== find.current) e.preventDefault(); }}
          onBlur={(e) => { const to = e.relatedTarget as Node | null; if (!to || (!pop.current?.contains(to) && to !== trigger.current)) { setOpen(false); onBlur?.(); } }}>
          {searchable && <input ref={find} className="input ms-find" aria-label={searchLabel} placeholder={searchLabel + "…"} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} aria-controls={uid} aria-activedescendant={items[at] ? `${uid}-${at}` : undefined} />}
          <ul ref={list} id={uid} role="listbox" aria-multiselectable="true" aria-label={label} className="ms-list" aria-activedescendant={!searchable && items[at] ? `${uid}-${at}` : undefined}>
            {items.map((o, i) => {
              const on = o.value === ALL ? every : chosen.has(o.value);
              return (
                <li key={o.value} id={`${uid}-${i}`} role="option" aria-selected={on} data-value={o.value} className={"dd-opt ms-opt" + (i === at ? " active" : "") + (on ? " sel" : "") + (o.muted ? " muted" : "")}
                  onMouseMove={() => { if (i !== at) setActive(i); }} onClick={() => toggle(o.value)}>
                  <span className="ck" aria-hidden="true">{on && <Icon name="check" size={13} />}</span>
                  <span className="who" style={o.value === ALL ? { fontWeight: 700 } : undefined}>{o.label}{o.note && <span className="note">{o.note}</span>}</span>
                </li>
              );
            })}
            {!shown.length && <li className="ms-empty" role="presentation">Nothing matches your search.</li>}
          </ul>
          <div className="ms-foot"><span aria-live="polite">{value.length ? `${value.length} selected` : "None selected"}</span>
            <span>{value.length > 0 && <button type="button" className="link" onClick={() => onChange([])}>Clear</button>}<button type="button" className="link" onClick={() => close(true)}>Done</button></span></div>
        </div>, document.body)}
    </Shell>
  );
}

/* ------------------------------------------------------------------- Dates */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const p2 = (n: number) => String(n).padStart(2, "0");
const toISO = (y: number, m: number, d: number) => `${y}-${p2(m + 1)}-${p2(d)}`;
const parse = (s: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); return m ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null; };
const fromUTC = (d: Date) => toISO(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
const shiftDays = (s: string, n: number) => { const p = parse(s)!; return fromUTC(new Date(Date.UTC(p.y, p.m, p.d + n))); };
const shiftMonths = (s: string, n: number) => {
  const p = parse(s)!, first = new Date(Date.UTC(p.y, p.m + n, 1)), dim = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return toISO(first.getUTCFullYear(), first.getUTCMonth(), Math.min(p.d, dim));
};
/** 0 for Monday … 6 for Sunday. */
const weekday = (s: string) => { const p = parse(s)!; return (new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay() + 6) % 7; };
const localToday = () => { const n = new Date(); return toISO(n.getFullYear(), n.getMonth(), n.getDate()); };
const ordered = (a: string, b: string): [string, string] => (a <= b ? [a, b] : [b, a]);

/** How a day is marked: the only day, the first or last day of a range, or a day inside a range. */
type Mark = "" | "sel" | "start" | "end" | "in";

/**
 * The calendar both date controls open: one month, month arrows, keyboard, a footer the caller fills. The caller decides what a
 * click means (`onPick`) and how days are marked (`mark`); `out` days are greyed out and cannot be chosen.
 */
function CalendarPopup({ popRef, triggerRef, pos, label, focus, setFocus, now, out, mark, note, legend, onPick, onHover, onClose, foot }: {
  popRef: RefObject<HTMLDivElement>; triggerRef: RefObject<HTMLElement>; pos: Pos; label: string; focus: string; setFocus: (d: string) => void; now: string;
  out: (d: string) => boolean; mark: (d: string) => Mark; onPick: (d: string) => void; onHover?: (d: string | null) => void; onClose: (back: boolean) => void; foot: ReactNode;
  /** A note on a day (a dot under it, the text as its tooltip), and what the dots mean. */
  note?: (d: string) => string | undefined; legend?: ReactNode;
}) {
  // The keyboard focus follows the chosen day: when the calendar opens, and after every arrow key or month change.
  useEffect(() => { popRef.current?.querySelector<HTMLElement>(`[data-iso="${focus}"]`)?.focus(); }, [focus]);
  const fp = parse(focus)!, first = toISO(fp.y, fp.m, 1), startDay = shiftDays(first, -weekday(first));
  const weeks = Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, d) => shiftDays(startDay, w * 7 + d)));
  const onGrid = (e: ReactKeyboardEvent) => {
    const k = e.key, moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (k in moves) { e.preventDefault(); onHover?.(null); setFocus(shiftDays(focus, moves[k])); }
    else if (k === "Home") { e.preventDefault(); onHover?.(null); setFocus(shiftDays(focus, -weekday(focus))); }
    else if (k === "End") { e.preventDefault(); onHover?.(null); setFocus(shiftDays(focus, 6 - weekday(focus))); }
    else if (k === "PageUp" || k === "PageDown") { e.preventDefault(); setFocus(shiftMonths(focus, (k === "PageUp" ? -1 : 1) * (e.shiftKey ? 12 : 1))); }
    else if (k === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(true); }
    else if (k === "Tab") { e.preventDefault(); onClose(true); }
  };
  return createPortal(
    <div ref={popRef} className="dp-pop" role="dialog" aria-label={`Choose ${label.toLowerCase()}`} style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width }}
      onMouseDown={(e) => { if (!(e.target as HTMLElement).closest("button")) e.preventDefault(); }}
      onBlur={(e) => { const to = e.relatedTarget as Node | null; if (!to || (!popRef.current?.contains(to) && to !== triggerRef.current)) onClose(false); }}>
      <div className="dp-head">
        <button type="button" className="dp-nav" aria-label="Previous month" onClick={() => setFocus(shiftMonths(focus, -1))}><Icon name="chevronLeft" size={16} /></button>
        <b aria-live="polite">{MONTHS[fp.m]} {fp.y}</b>
        <button type="button" className="dp-nav" aria-label="Next month" onClick={() => setFocus(shiftMonths(focus, 1))}><Icon name="chevronRight" size={16} /></button>
      </div>
      <table className="dp-grid" role="grid" aria-label={`${MONTHS[fp.m]} ${fp.y}`} onKeyDown={onGrid} onMouseLeave={() => onHover?.(null)}>
        <thead><tr>{WEEK.map((d) => <th key={d} scope="col">{d}</th>)}</tr></thead>
        <tbody>{weeks.map((w) => (
          <tr key={w[0]}>{w.map((d) => {
            const day = parse(d)!, here = day.m === fp.m, off = out(d), m = mark(d), filled = m === "sel" || m === "start" || m === "end", nt = note?.(d);
            return (
              <td key={d} role="gridcell" aria-selected={filled || m === "in"} className={m === "in" || m === "start" || m === "end" ? "rg " + m : undefined}>
                <button type="button" data-iso={d} tabIndex={d === focus ? 0 : -1} aria-disabled={off || undefined} aria-label={fmtISO(d) + (nt ? ", " + nt : "")} title={nt} onMouseEnter={() => onHover?.(d)}
                  className={"dp-day" + (here ? "" : " out") + (d === now ? " today" : "") + (filled ? " sel" : "") + (off ? " off" : "") + (nt ? " noted" : "")} onClick={() => onPick(d)}>{day.d}</button>
              </td>
            );
          })}</tr>
        ))}</tbody>
      </table>
      {legend && <div className="dp-legend">{legend}</div>}
      <div className="dp-foot">{foot}</div>
    </div>, document.body);
}

/** A date (yyyy-mm-dd, or "" for none) chosen on a calendar drawn by the app. `min`/`max` grey out days outside them; `clearable` allows an empty date. */
export function DateInput({ label, value, onChange, disabled, wide, hint, error, onBlur, min, max, clearable, today, emptyText, dayNote, noteLegend }: {
  label: string; value: string; onChange: (v: string) => void; disabled?: boolean; wide?: boolean; hint?: ReactNode; error?: Problem; onBlur?: () => void;
  min?: string; max?: string; clearable?: boolean; today?: string;
  /** A note on a day: it gets a dot in the calendar and the text as its tooltip. `noteLegend` says what the dots mean. */
  dayNote?: (d: string) => string | undefined; noteLegend?: ReactNode;
  /** What an empty date means, shown in the box (for example "All days"); the label then stays on the border. */
  emptyText?: string;
}) {
  const now = today || localToday();
  const [open, setOpen] = useState(false), [focus, setFocus] = useState(now);
  const trigger = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null);
  const pos = usePopover(open, trigger, pop, 350, 292, false);
  const out = (d: string) => (!!min && d < min) || (!!max && d > max);

  const show = () => {
    if (disabled) return;
    setFocus(parse(value) ? value : out(now) ? (min && now < min ? min : max || now) : now);
    setOpen(true);
  };
  const close = (back: boolean) => { setOpen(false); if (back) trigger.current?.focus(); onBlur?.(); };
  const pick = (d: string) => { if (out(d)) return; onChange(d); close(true); };

  return (
    <Shell label={label} wide={wide} hint={hint} error={error} filled={!!value || !!emptyText} disabled={disabled}>
      <button ref={trigger} type="button" className={"input dp" + (error ? " err" : "")} aria-label={label} aria-invalid={error ? true : undefined} aria-haspopup="dialog" aria-expanded={open} data-value={value} disabled={disabled}
        onBlur={() => { if (!open) onBlur?.(); }} onClick={() => (open ? close(false) : show())} onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); show(); } if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); close(false); } }}>
        <span className={value || emptyText ? "" : "ph"}>{value ? fmtISO(value) : emptyText || "Select a date"}</span><Icon name="calendar" size={17} />
      </button>
      {open && pos && <CalendarPopup popRef={pop} triggerRef={trigger} pos={pos} label={label} focus={focus} setFocus={setFocus} now={now} out={out} mark={(d) => (d === value ? "sel" : "")} note={dayNote} legend={dayNote && noteLegend} onPick={pick} onClose={close}
        foot={<><button type="button" className="link" disabled={out(now)} onClick={() => pick(now)}>Today</button>{clearable && value ? <button type="button" className="link" onClick={() => { onChange(""); close(true); }}>Clear</button> : <span />}</>} />}
    </Shell>
  );
}

/** "1 – 18 Dec 2026", "30 Nov 2026 – 4 Jan 2027" or "18 Dec 2026". */
function rangeText(a: string, b: string): string {
  const x = parse(a), y = parse(b);
  if (!x || !y) return "Select dates";
  if (a === b) return fmtISO(a);
  return x.y === y.y && x.m === y.m ? `${x.d} – ${fmtISO(b)}` : `${fmtISO(a)} – ${fmtISO(b)}`;
}

/**
 * A range of dates (from and to, yyyy-mm-dd) chosen on one calendar: click the first day, then the last (the days before the first
 * are greyed out while choosing the last, so the range cannot run backwards; the days between are shaded). `presets` are shortcuts under the calendar ("Whole month", "Last 7 days"). `min`/`max` limit the days.
 */
export function DateRangeInput({ label, from, to, onChange, disabled, wide, hint, min, max, today, presets = [] }: {
  label: string; from: string; to: string; onChange: (from: string, to: string) => void; disabled?: boolean; wide?: boolean; hint?: ReactNode;
  min?: string; max?: string; today?: string; presets?: { label: string; from: string; to: string }[];
}) {
  const now = today || localToday();
  const [open, setOpen] = useState(false), [focus, setFocus] = useState(from || now), [anchor, setAnchor] = useState<string | null>(null), [hover, setHover] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null);
  const pos = usePopover(open, trigger, pop, 392, 292, false);
  // Once the first day is chosen, the days before it are greyed out: the last day cannot come before the first.
  const out = (d: string) => (!!min && d < min) || (!!max && d > max) || (!!anchor && d < anchor);

  const show = () => { if (disabled) return; setAnchor(null); setHover(null); setFocus(parse(from) ? from : now); setOpen(true); };
  const close = (back: boolean) => { setOpen(false); setAnchor(null); if (back) trigger.current?.focus(); };
  const pick = (d: string) => {
    if (out(d)) return;
    if (!anchor) { setAnchor(d); setFocus(d); return; }
    const [a, b] = ordered(anchor, d);
    onChange(a, b);
    close(true);
  };
  // While the first day is chosen, the range follows the pointer (or the keyboard focus); otherwise it is the saved range.
  const [lo, hi] = anchor ? ordered(anchor, hover ?? focus) : [from, to];
  const mark = (d: string): Mark => (lo === hi ? (d === lo ? "sel" : "") : d === lo ? "start" : d === hi ? "end" : d > lo && d < hi ? "in" : "");

  return (
    <Shell label={label} wide={wide} hint={hint} filled={!!parse(from) && !!parse(to)} disabled={disabled}>
      <button ref={trigger} type="button" className="input dp" aria-label={label} aria-haspopup="dialog" aria-expanded={open} data-value={`${from}..${to}`} disabled={disabled} style={{ minWidth: 214 }}
        onClick={() => (open ? close(false) : show())} onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); show(); } if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); close(false); } }}>
        <span className={parse(from) && parse(to) ? "" : "ph"}>{rangeText(from, to)}</span><Icon name="calendar" size={17} />
      </button>
      {open && pos && <CalendarPopup popRef={pop} triggerRef={trigger} pos={pos} label={label} focus={focus} setFocus={setFocus} now={now} out={out} mark={mark} onPick={pick} onHover={(d) => setHover(d && !out(d) ? d : null)} onClose={close}
        foot={<>
          <span className="dp-hint" role="status">{anchor ? "Now pick the last day. It can't be before the first day." : "Pick the first day, then the last day."}</span>
          {presets.length > 0 && <div className="dp-presets">{presets.map((p) => <button key={p.label} type="button" className="link" onClick={() => { onChange(p.from, p.to); close(true); }}>{p.label}</button>)}</div>}
        </>} />}
    </Shell>
  );
}

/* -------------------------------------------------------------------- Time */

/** A time of day (HH:MM, or "" for none) chosen from two lists: hour and minute (every `step` minutes). */
export function TimeInput({ label, value, onChange, disabled, wide, hint, error, onBlur, step = 5 }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean; wide?: boolean; hint?: ReactNode; error?: Problem; onBlur?: () => void; step?: number }) {
  const m = /^(\d{2}):(\d{2})/.exec(value), hh = m ? m[1] : "", mm = m ? m[2] : "";
  const hours = Array.from({ length: 24 }, (_, i) => p2(i));
  const minutes = Array.from({ length: Math.ceil(60 / step) }, (_, i) => p2(i * step));
  if (mm && !minutes.includes(mm)) minutes.push(mm), minutes.sort();
  const none: [string, string] = ["", "--"];
  return (
    <Shell label={label} wide={wide} hint={hint} error={error} float="fixed" disabled={disabled}>
      <div className="tp" role="group" aria-label={label}>
        <Dropdown ariaLabel={`${label}, hour`} value={hh} disabled={disabled} invalid={!!error} onBlur={onBlur} options={[none, ...hours]} onChange={(h) => onChange(h ? `${h}:${mm || "00"}` : "")} />
        <span aria-hidden="true">:</span>
        <Dropdown ariaLabel={`${label}, minute`} value={mm} disabled={disabled} invalid={!!error} onBlur={onBlur} options={[none, ...minutes]} onChange={(n) => onChange(n ? `${hh || "08"}:${n}` : "")} />
      </div>
    </Shell>
  );
}
