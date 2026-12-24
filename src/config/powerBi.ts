/**
 * The Power BI report shown on Monitor › Dashboard.
 * No credentials belong here: the report asks each viewer to sign in with their own work account, and Power BI decides who may see it.
 *
 * To use another report, change `reportId` (and `workspaceId`, `pageName`, `bookmarkGuid`, `canvasWidth`), or copy the address from
 * Power BI service › File › Embed report › Website or portal.
 *
 * Two things outside the code must be true, or the frame stays empty:
 *  1. The Power Platform admin allows https://app.powerbi.com under Frame-Src
 *     (Power Platform admin center › Environment › Settings › Privacy + Security › Content security policy › App tab,
 *     or `Set-CodeAppContentSecurityPolicy`). Code apps block frames to other sites by default.
 *  2. The report sits in a workspace the viewers can open (not "My workspace") and each viewer has a Power BI Pro or
 *     Premium Per User license, unless the workspace is on Premium or Fabric capacity.
 */
export interface PowerBiConfig {
  reportId: string;
  /** "me" is a personal workspace nobody else can open; use the workspace (group) id once the report is shared. */
  workspaceId: string;
  tenantId: string;
  /** The report page to open first; leave empty for the report's own first page. */
  pageName: string;
  /** A saved view of the report; leave empty for none. Power BI ignores it if it does not apply to the embed address. */
  bookmarkGuid: string;
  /**
   * Width of the report page in pixels, so the Dashboard can scale it to the width of the screen with no white margin.
   * Power BI Desktop › Format page › Canvas settings › Type "Custom" › Width. A little wrong is harmless: the page is then
   * slightly too wide (a thin scrollbar) or too narrow (a thin white margin).
   */
  canvasWidth: number;
  /** Hide Power BI's own Filters strip and page tabs, which take room inside the frame (the report's slicers stay). */
  hideFilterPane: boolean;
  hidePageTabs: boolean;
}

export const POWER_BI: PowerBiConfig = {
  reportId: "528ac457-38df-4a43-a0dc-aa3455711635",
  workspaceId: "me",
  tenantId: "c515f6b1-812f-4d6c-9542-d914e95b3df1",
  pageName: "4af7e4070236ee250542",
  bookmarkGuid: "c9a3f439-fbc8-4e0b-807a-553894335c51",
  // Measured on the screen: the report page is about 1786 px wide at 100%.
  canvasWidth: 1786,
  hideFilterPane: true,
  hidePageTabs: true,
};

const enc = encodeURIComponent;

/** Address for the frame inside the app. `autoAuth` signs the viewer in with the account Power BI already knows. */
export function powerBiEmbedUrl(p: PowerBiConfig = POWER_BI): string {
  if (!p.reportId) return "";
  const q = [`reportId=${enc(p.reportId)}`, "autoAuth=true", p.tenantId && `ctid=${enc(p.tenantId)}`, p.workspaceId && p.workspaceId !== "me" && `groupId=${enc(p.workspaceId)}`,
    p.pageName && `pageName=${enc(p.pageName)}`, p.bookmarkGuid && `bookmarkGuid=${enc(p.bookmarkGuid)}`,
    p.hideFilterPane && "filterPaneEnabled=false", p.hidePageTabs && "navContentPaneEnabled=false"].filter(Boolean);
  return `https://app.powerbi.com/reportEmbed?${q.join("&")}`;
}

/** The normal Power BI page of the same report, for "Open in Power BI" (a new tab). */
export function powerBiOpenUrl(p: PowerBiConfig = POWER_BI): string {
  if (!p.reportId) return "";
  const q = [p.tenantId && `ctid=${enc(p.tenantId)}`, "experience=power-bi", p.bookmarkGuid && `bookmarkGuid=${enc(p.bookmarkGuid)}`].filter(Boolean);
  return `https://app.powerbi.com/groups/${enc(p.workspaceId || "me")}/reports/${enc(p.reportId)}${p.pageName ? "/" + enc(p.pageName) : ""}?${q.join("&")}`;
}
