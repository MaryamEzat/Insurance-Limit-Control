import { GROUP_ORDER, SCREENS, type Perms, type ScreenId } from "./domain/permissions";
import type { IconName } from "./ui/icons";

export const SCREEN_ICON: Record<ScreenId, IconName> = {
  overview: "grid", status: "gauge", drill: "layers", alerts: "bell", actions: "target", dashboard: "trend",
  rules: "gauge", subscriptions: "bell", settings: "settings", activity: "doc", mapping: "link",
  patients: "users", drivers: "pie", portfolio: "briefcase", close: "lock",
  flow: "flow", scenarios: "scale", plan: "target", opportunities: "users", execution: "send", learning: "bulb", advisor: "info", integrations: "database",
};

/** Sidebar group headings and icons (Talent Acquisition side navigation: a group row with indented children). */
export const GROUP_META: Record<(typeof GROUP_ORDER)[number], { label: string; icon: IconName }> = {
  Monitor: { label: "Monitor", icon: "gauge" },
  Settings: { label: "Settings", icon: "settings" },
  "Later phases": { label: "Later phases (test)", icon: "layers" },
};

export interface NavigationItem {
  id: ScreenId;
  title: string;
  group: (typeof GROUP_ORDER)[number];
  icon: IconName;
  href: string;
  /** Count next to the item: open alerts (red) or unmapped Dotcare codes (grey). Hidden at 0. */
  badge?: { count: number; tone: "danger" | "count" };
}

/** One sidebar row: a single screen, or a group of screens shown as indented children. */
export type NavigationEntry =
  | { kind: "item"; item: NavigationItem }
  | { kind: "group"; id: (typeof GROUP_ORDER)[number]; label: string; icon: IconName; children: NavigationItem[] };

export const screenHref = (id: ScreenId) => `#/${id}`;

/** Screen id from a location hash, or null when the hash does not name a screen. */
export function screenFromHash(hash: string): ScreenId | null {
  const id = hash.replace(/^#\/?/, "").split(/[/?]/)[0];
  return Object.prototype.hasOwnProperty.call(SCREENS, id) ? (id as ScreenId) : null;
}

/** The screens the current role may open, in menu order, with their badges. */
export function navigationItems(perms: Perms, counts: { openAlerts: number; unmappedCodes: number }): NavigationItem[] {
  return GROUP_ORDER.flatMap((group) =>
    perms.screens
      .filter((s) => SCREENS[s].group === group && SCREENS[s].menu !== false)
      .map((id) => ({
        id, title: SCREENS[id].title, group, icon: SCREEN_ICON[id], href: screenHref(id),
        badge: id === "alerts" && counts.openAlerts > 0 ? { count: counts.openAlerts, tone: "danger" as const }
          : id === "settings" && counts.unmappedCodes > 0 ? { count: counts.unmappedCodes, tone: "count" as const } : undefined,
      })),
  );
}

/**
 * Sidebar structure. A group with more than one screen becomes an expandable group row; a group the
 * role can open only one screen of is shown as a plain row, so small roles get a flat, short menu.
 */
export function navigationTree(items: NavigationItem[]): NavigationEntry[] {
  return GROUP_ORDER.flatMap((group): NavigationEntry[] => {
    const children = items.filter((i) => i.group === group);
    if (!children.length) return [];
    if (children.length === 1) return [{ kind: "item", item: children[0] }];
    return [{ kind: "group", id: group, label: GROUP_META[group].label, icon: GROUP_META[group].icon, children }];
  });
}
