import { useEffect } from "react";

/**
 * On phones every data table is shown as one card per row (see "Tables as cards" in app.css), so nothing scrolls sideways.
 * A card needs the column name of each cell, and the table markup only has it in the header: it is copied onto the cells
 * here as data-label. data-wide marks a cell that takes the whole card width (long text, buttons, inputs).
 * A table can stay a table on phones with data-stack="off".
 */
const clean = (th: Element) => {
  const c = th.cloneNode(true) as HTMLElement;
  c.querySelectorAll("small, .fc-d, .sub, svg, button").forEach((n) => n.remove());
  return (c.textContent || "").replace(/\s+/g, " ").trim();
};

/** One label per column. A header with a group row above it (drill-down split) reads "Group · Column". */
function labelsOf(t: HTMLTableElement): string[] {
  if (!t.tHead) return [];
  const parts: string[][] = [];
  let occupied: number[] = []; // rows still taken by a rowspan cell, per column
  for (const row of Array.from(t.tHead.rows)) {
    const next: number[] = occupied.map((v) => Math.max(0, v - 1));
    let col = 0;
    for (const cell of Array.from(row.cells)) {
      while ((occupied[col] || 0) > 0) col++;
      const span = cell.colSpan || 1, text = clean(cell);
      for (let k = 0; k < span; k++) {
        (parts[col + k] ||= []);
        if (text) parts[col + k].push(text);
        if (cell.rowSpan > 1) next[col + k] = cell.rowSpan - 1;
      }
      col += span;
    }
    occupied = next;
  }
  return parts.map((p) => Array.from(new Set(p)).join(" · "));
}

function decorate(t: HTMLTableElement) {
  if (t.dataset.stack === "off") return;
  const labels = labelsOf(t);
  // A table of a name and three figures (Today, Last 7 days, Since 1 Dec) shows the three side by side.
  if (t.getAttribute("data-cols") !== String(labels.length)) t.setAttribute("data-cols", String(labels.length));
  const sections = [...Array.from(t.tBodies), t.tFoot].filter(Boolean) as HTMLTableSectionElement[];
  for (const section of sections) {
    for (const row of Array.from(section.rows)) {
      let col = 0;
      const single = row.cells.length < 2; // a note or a section row: no label
      for (const cell of Array.from(row.cells)) {
        const span = cell.colSpan || 1;
        const text = (cell.textContent || "").trim();
        // A cell that is only buttons (Acknowledge, Create action) needs no column name; two of them sit side by side.
        const buttons = Array.from(cell.querySelectorAll("button.btn, a.btn"));
        const actions = !single && span === 1 && buttons.length > 0 && buttons.map((b) => (b.textContent || "").replace(/\s+/g, "")).join("") === text.replace(/\s+/g, "");
        const label = single || span > 1 || actions ? "" : labels[col] || "";
        if (cell.hasAttribute("data-actions") !== actions) cell.toggleAttribute("data-actions", actions);
        if ((cell.getAttribute("data-label") || "") !== label) { if (label) cell.setAttribute("data-label", label); else cell.removeAttribute("data-label"); }
        // Form fields and drop-down boxes need room; a small toggle or chip does not.
        const wide = !actions && (!label || span > 1 || !!cell.querySelector("input, select, textarea, .input, button.btn") || text.length > 34);
        // Nothing to show ("—"): the card leaves it out.
        const none = !single && !actions && col > 0 && /^[—–-]?$/.test(text) && !cell.querySelector("button, input, select, textarea, svg, img");
        if (cell.hasAttribute("data-none") !== none) cell.toggleAttribute("data-none", none);
        if (cell.hasAttribute("data-wide") !== wide) cell.toggleAttribute("data-wide", wide);
        col += span;
      }
    }
  }
}

export function useStackedTables() {
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const phone = window.matchMedia("(max-width: 640px)");
    let frame = 0;
    const run = () => { frame = 0; if (phone.matches) document.querySelectorAll<HTMLTableElement>("table.dt").forEach(decorate); };
    const queue = () => { if (!frame) frame = requestAnimationFrame(run); };
    // Only child changes are watched: the attributes set here do not start another round.
    const watch = new MutationObserver(queue);
    watch.observe(document.getElementById("root") || document.body, { childList: true, subtree: true });
    phone.addEventListener("change", queue);
    queue();
    return () => { watch.disconnect(); phone.removeEventListener("change", queue); if (frame) cancelAnimationFrame(frame); };
  }, []);
}
