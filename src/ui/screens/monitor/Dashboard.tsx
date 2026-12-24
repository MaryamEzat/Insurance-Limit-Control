import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { POWER_BI, powerBiEmbedUrl, powerBiOpenUrl } from "../../../config/powerBi";
import { Icon } from "../../icons";
import { Card, Empty, PageHead } from "../../components/primitives";

const ZOOM_KEY = "ilc.dashboard.zoom";
const MIN_ZOOM = 0.4, MAX_ZOOM = 1.2;
/** Width Power BI keeps free beside the report page for its vertical scrollbar, in report pixels. */
const SCROLLBAR = 12;
type ZoomSetting = "fit" | number;
const readZoom = (): ZoomSetting => {
  try {
    const s = localStorage.getItem(ZOOM_KEY), z = Number(s);
    return s && z >= MIN_ZOOM && z <= MAX_ZOOM ? z : "fit";
  } catch { return "fit"; }
};

/**
 * Monitor › Dashboard: the Power BI report inside the app, so nobody has to open its link.
 * The frame can stay empty for two reasons outside this code (see src/config/powerBi.ts): the Power Platform content
 * security policy does not allow app.powerbi.com yet, or the viewer has no access to the report. The first one is
 * reported by the browser and explained here; the second one Power BI explains inside the frame itself.
 *
 * Zoom: Power BI shows the page at the size it was designed for, and a plain frame cannot ask it to "fit to page".
 * So the frame is made larger than its box by 1 / zoom and scaled down by `zoom`. "Fit" picks the zoom at which the
 * report page is exactly as wide as the box (no white margin at the sides); − and + set one by hand.
 */
export function Dashboard() {
  const embed = powerBiEmbedUrl(), open = powerBiOpenUrl();
  const [state, setState] = useState<"loading" | "ready" | "blocked">("loading");
  const [setting, setSetting] = useState<ZoomSetting>(readZoom);
  const [boxW, setBoxW] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const showBox = !!embed && state !== "blocked";
  useEffect(() => {
    const onBlock = (e: SecurityPolicyViolationEvent) => {
      if (/frame|child/.test(e.effectiveDirective) && e.blockedURI.includes("powerbi.com")) setState("blocked");
    };
    document.addEventListener("securitypolicyviolation", onBlock);
    return () => document.removeEventListener("securitypolicyviolation", onBlock);
  }, []);
  // The box's width, so "Fit" follows the window.
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    setBoxW(el.clientWidth);
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [showBox]);
  const fit = boxW ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, boxW / (POWER_BI.canvasWidth + SCROLLBAR))) : 0.8;
  const zoom = setting === "fit" ? fit : setting;
  const save = (s: ZoomSetting) => {
    setSetting(s);
    try { localStorage.setItem(ZOOM_KEY, String(s)); } catch { /* the zoom is only a convenience */ }
  };
  const by = (d: number) => save(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round((zoom + d) * 10) / 10)));
  const pct = Math.round(zoom * 100) + "%";
  return (
    <>
      <PageHead title="Dashboard" sub="The Power BI report, shown here so you do not need to open it separately.">
        {showBox && (
          <div className="zoom" role="group" aria-label="Zoom the report">
            <button type="button" className="btn icon-only" aria-label="Zoom out" title="Zoom out" disabled={zoom <= MIN_ZOOM + 0.001} onClick={() => by(-0.1)}>−</button>
            <output className="zoom-val" aria-live="polite">{pct}</output>
            <button type="button" className="btn icon-only" aria-label="Zoom in" title="Zoom in" disabled={zoom >= MAX_ZOOM - 0.001} onClick={() => by(0.1)}>+</button>
            <button type="button" className="btn" aria-pressed={setting === "fit"} title="Scale the report to the width of the page" onClick={() => save("fit")}>Fit</button>
          </div>
        )}
        {open && <a className="btn" href={open} target="_blank" rel="noopener noreferrer"><Icon name="arrowRight" size={17} />Open in Power BI</a>}
      </PageHead>
      <Card flush className="pbi">
        {!embed ? <Empty title="No report set up" icon="info">The Power BI report is not set in the app yet.</Empty>
          : state === "blocked" ? (
            <Empty title="Power BI is blocked by the app's security settings" icon="lock">
              A Power Platform administrator has to allow <b>https://app.powerbi.com</b> under <b>Frame-Src</b> in the environment's content security policy.
              Until then, open the report in Power BI.
            </Empty>
          ) : (
            <div className="pbi-box" ref={boxRef} style={{ "--z": zoom } as CSSProperties}>
              {state === "loading" && <div className="pbi-wait" role="status"><div><div className="spinner" /><p>Loading the report…</p></div></div>}
              <iframe className="pbi-frame" title="Power BI report" src={embed} allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
                onLoad={() => setState((s) => (s === "blocked" ? s : "ready"))} />
            </div>
          )}
      </Card>
    </>
  );
}
