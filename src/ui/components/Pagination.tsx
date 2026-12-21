import { useEffect, useState } from "react";
import { Icon } from "../icons";
import { Select } from "./primitives";

/**
 * Pagination for the long lists (Alerts, Actions, Activity log): « ‹ 1 2 3 … 9 › » and how many rows a page holds.
 * The page size is remembered in this browser; a new filter or search goes back to page 1.
 */
export const PAGE_SIZES = [10, 25, 50, 100];
const KEY = "ilc.pageSize";
const storedSize = () => {
  try { const n = Number(localStorage.getItem(KEY)); return PAGE_SIZES.includes(n) ? n : PAGE_SIZES[0]; } catch { return PAGE_SIZES[0]; }
};

export interface Pager { total: number; page: number; size: number; pages: number; setPage: (p: number) => void; setSize: (n: number) => void }

/** The rows of the current page, and the state the pager shows. `resetKey` changes whenever the filter or search does. */
export function usePagination<T>(rows: T[], resetKey: string): Pager & { rows: T[] } {
  const [size, setSizeState] = useState(storedSize);
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  useEffect(() => { setPage(1); }, [resetKey]);
  const current = Math.min(page, pages); // rows can disappear while a page is open (an alert acknowledged in "Open")
  const setSize = (n: number) => { setSizeState(n); setPage(1); try { localStorage.setItem(KEY, String(n)); } catch { /* the size is just not remembered */ } };
  return { rows: rows.slice((current - 1) * size, current * size), total: rows.length, page: current, size, pages, setPage, setSize };
}

/** 1 … 4 5 6 … 9: the first and last page and `around` either side of the current one (two on a screen, one on a phone). */
function numbers(page: number, pages: number, around: number, fillSingle: boolean): (number | "…")[] {
  const want = new Set<number>([1, pages]);
  for (let i = page - around; i <= page + around; i++) if (i >= 1 && i <= pages) want.add(i);
  const out: (number | "…")[] = [];
  let prev = 0;
  for (const n of [...want].sort((a, b) => a - b)) {
    // One missing page shows as its number, unless the row is short of room (a phone).
    if (n - prev === 2 && fillSingle) out.push(prev + 1); else if (n - prev >= 2) out.push("…");
    out.push(n);
    prev = n;
  }
  return out;
}

/** True on a phone-sized screen, so the pager can show fewer page numbers. */
function usePhone() {
  const query = "(max-width: 640px)";
  const [phone, setPhone] = useState(() => typeof window.matchMedia === "function" && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const m = window.matchMedia(query), on = () => setPhone(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return phone;
}

export function Pagination({ pager }: { pager: Pager }) {
  const { total, page, size, pages, setPage, setSize } = pager;
  const phone = usePhone();
  if (total <= PAGE_SIZES[0]) return null; // everything fits on one page even at the smallest size
  const from = (page - 1) * size + 1, to = Math.min(page * size, total);
  const go = (p: number, label: string, icon: "chevronsLeft" | "chevronLeft" | "chevronRight" | "chevronsRight", off: boolean) => (
    <button type="button" className={"pg-btn" + (icon.startsWith("chevrons") ? " pg-edge" : "")} aria-label={label} disabled={off} onClick={() => setPage(p)}><Icon name={icon} size={16} strokeWidth={1.8} /></button>
  );
  return (
    <nav className="pager" aria-label="Pagination">
      <span className="pager-info" role="status">{from.toLocaleString("en-GB")}–{to.toLocaleString("en-GB")} of {total.toLocaleString("en-GB")}</span>
      <div className="pager-controls">
        <div className="pager-nav">
          {go(1, "First page", "chevronsLeft", page === 1)}
          {go(page - 1, "Previous page", "chevronLeft", page === 1)}
          {numbers(page, pages, phone ? 1 : 2, !phone).map((n, i) => n === "…"
            ? <span key={"gap" + i} className="pg-gap" aria-hidden="true">…</span>
            : <button key={n} type="button" className={"pg-btn pg-num" + (n === page ? " on" : "")}
                aria-label={"Page " + n} aria-current={n === page ? "page" : undefined} onClick={() => setPage(n)}>{n}</button>)}
          {go(page + 1, "Next page", "chevronRight", page === pages)}
          {go(pages, "Last page", "chevronsRight", page === pages)}
        </div>
        <div className="pager-size">
          <Select ariaLabel="Rows per page" value={String(size)} onChange={(v) => setSize(Number(v))} options={PAGE_SIZES.map((n) => [String(n), String(n)] as [string, string])} />
        </div>
      </div>
    </nav>
  );
}
