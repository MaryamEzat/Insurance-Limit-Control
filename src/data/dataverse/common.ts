/**
 * Helpers shared by the Dataverse repositories (setup and operations).
 * Everything goes through the generated services in src/generated/services; the only direct client call is the
 * current-user lookup, which the generated services do not offer.
 */
import { getContext } from "@microsoft/power-apps/app";
import { getClient } from "@microsoft/power-apps/data";
import { dataSourcesInfo } from "../../../.power/schemas/appschemas/dataSourcesInfo";
import type { IGetAllOptions } from "../../generated/models/CommonModels";
import { normalizeDataDate } from "../../domain/engine/snapshots";

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isGuid = (v: string | null | undefined): v is string => !!v && GUID.test(v);

interface Result<T> { success: boolean; data?: T; skipToken?: string; error?: { message?: string } }

/** The data of a result, or an Error that says what failed and why. */
export function must<T>(what: string, r: Result<T>): T {
  if (!r.success) throw new Error(`${what}: ${friendly(r.error?.message)}`);
  return r.data as T;
}

/** Dataverse's own messages, shortened and with the common cases in plain words. */
export function friendly(message: string | undefined): string {
  const m = (message || "unknown error").replace(/\s+/g, " ").trim();
  if (/duplicate|alternate key|0x80060892|already exists/i.test(m)) return "a record with the same key already exists (" + m.slice(0, 160) + ")";
  if (/privilege|permission|access is denied|0x80040220/i.test(m)) return "you do not have permission for this table (" + m.slice(0, 160) + ")";
  return m.length > 300 ? m.slice(0, 300) + "…" : m;
}

/** A failure of the connection or a busy server, which can work a moment later (not a refused or wrong query). */
const PASSING = /not sent|no response|internet connection|network|failed to fetch|timed? ?out|timeout|too many requests|throttl|service unavailable|bad gateway|gateway time|b(429|502|503|504)b/i;
const WAITS = [1000, 3000, 6000], ANSWER_WITHIN = 90000;
/** A read that is tried again (up to 3 more times) when the connection drops or no answer comes. For reads only: a write could be saved twice. */
export async function retryRead<R extends { success: boolean; error?: { message?: string } }>(get: () => Promise<R>): Promise<R> {
  for (let i = 0; ; i++) {
    let timer: ReturnType<typeof setTimeout> | undefined, failed: unknown;
    try {
      const r = await Promise.race([get(), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("The server did not answer (timeout). Check your internet connection.")), ANSWER_WITHIN); })]);
      if (r.success || i >= WAITS.length || !PASSING.test(r.error?.message || "")) return r;
    } catch (e) { failed = e; } finally { clearTimeout(timer); }
    if (failed !== undefined && (i >= WAITS.length || !PASSING.test(failed instanceof Error ? failed.message : String(failed)))) throw failed;
    await new Promise((go) => setTimeout(go, WAITS[i]));
  }
}

/** Read every page of a query (Dataverse returns at most 5,000 rows per page). */
export async function readAll<T>(what: string, get: (o: IGetAllOptions) => Promise<Result<T[]>>, options: IGetAllOptions, maxPages = 40): Promise<T[]> {
  const out: T[] = [];
  let skipToken: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const at = skipToken, r = await retryRead(() => get({ ...options, maxPageSize: 5000, ...(at ? { skipToken: at } : {}) }));
    out.push(...(must(what, r) || []));
    skipToken = r.skipToken;
    if (!skipToken) return out;
  }
  throw new Error(`${what}: too many pages. Narrow the query.`);
}

/**
 * A lookup written with @odata.bind: "/<entity set>(<id>)". The key of the property is the generated one, for example
 * "ilc_Account@odata.bind" (the navigation property keeps its schema-name case).
 */
export const bind = (entitySet: string, id: string) => `/${entitySet}(${id})`;

/**
 * The columns of a record to write: only the keys of the generated Base type are accepted (a misspelt column fails the
 * build), numbers stand for choice values (named in choices.ts), and null clears a column.
 */
export type Input<B> = { [K in keyof B]?: (NonNullable<B[K]> extends number ? number : NonNullable<B[K]>) | null };
/** A record as the generated service wants it. The Base types list system columns (owner, state) that the server fills in, so the input is partial and is cast once, here. */
export const asBase = <B>(r: Input<B>): B => r as unknown as B;

export const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : 0);
export const numOrNull = (v: unknown): number | null => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
export const text = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : String(v));
export const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
/** yyyy-mm-dd of a date or date-time column, whether it is stored as a date or as midnight shifted by a time zone. */
export const dateOnly = (v: unknown): string | null => normalizeDataDate(typeof v === "string" ? v : null);

/**
 * The id the app shows for a row. Dataverse rows are addressed by GUID; people see the row's own name when it is an
 * auto-number style ("AS-0001", "Rule 3") and a short form of the GUID otherwise. The same GUID always gets the same id.
 */
export class IdMap {
  private readonly byShown = new Map<string, string>();
  private readonly byGuid = new Map<string, string>();
  constructor(private readonly prefix: string) {}
  show(guid: string, name?: string | null): string {
    const have = this.byGuid.get(guid);
    if (have) return have;
    const n = (name || "").trim();
    let shown = /^[A-Za-z]{1,6}[-_ ]?\d+$/.test(n) ? n : `${this.prefix}${guid.slice(0, 8).toUpperCase()}`;
    if (this.byShown.has(shown) && this.byShown.get(shown) !== guid) shown = `${shown} (${guid.slice(0, 4)})`;
    this.byShown.set(shown, guid);
    this.byGuid.set(guid, shown);
    return shown;
  }
  /** The id shown for a row that was read, if any. */
  known(guid: string): string | undefined { return this.byGuid.get(guid); }
  guid(id: string | null | undefined): string | undefined {
    if (!id) return undefined;
    return this.byShown.get(id) ?? (isGuid(id) ? id : undefined);
  }
  /** Keep the id a row was given before it was saved (for example "AC-004") as its id from now on. */
  adopt(guid: string, shown: string) {
    if (this.byGuid.has(guid) || this.byShown.has(shown)) return;
    this.byShown.set(shown, guid);
    this.byGuid.set(guid, shown);
  }
}

/** Local date (yyyy-mm-dd) and clock time (HH:MM) of a real time stamp such as Created on (not of a date column). */
export function stampOf(isoTime: unknown): { date: string; time: string } | null {
  if (typeof isoTime !== "string") return null;
  const d = new Date(isoTime);
  if (Number.isNaN(d.getTime())) return null;
  const p2 = (n: number) => String(n).padStart(2, "0");
  return { date: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`, time: `${p2(d.getHours())}:${p2(d.getMinutes())}` };
}

export interface SystemUser { id: string; name: string }
let me: Promise<SystemUser> | null = null;
/**
 * The signed-in user's systemuser id and name (for Acknowledged by, Changed by, Assigned to). Read once per session.
 * The Power Apps host gives the systemuser id; if it only gives the Entra object id, the systemuser is found by it.
 */
export function currentSystemUser(): Promise<SystemUser> {
  if (!me) {
    me = (async () => {
      const ctx = await getContext();
      const name = ctx.user.fullName || ctx.user.userPrincipalName || "Signed-in user";
      const id = (ctx.user.systemUserId || "").trim(), oid = (ctx.user.objectId || "").trim();
      if (isGuid(id)) return { id, name };
      if (!isGuid(oid)) throw new Error("The Power Apps host did not give the signed-in user's id.");
      const r = await retryRead(() => getClient(dataSourcesInfo).retrieveMultipleRecordsAsync<{ systemuserid: string; fullname?: string }>("systemusers", { filter: `azureactivedirectoryobjectid eq ${oid}`, select: ["systemuserid", "fullname"] }));
      const row = must("Signed-in user", r)?.[0];
      if (!row) throw new Error("Your user was not found in this Dataverse environment.");
      return { id: row.systemuserid, name: row.fullname || name };
    })();
    me.catch(() => { me = null; });
  }
  return me;
}
