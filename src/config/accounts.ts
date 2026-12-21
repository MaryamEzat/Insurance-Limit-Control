/**
 * The accounts the app loads from Dataverse.
 *
 * The custom Account table (cr301_account) is shared with other apps and holds about 11,900 accounts, so the app does not
 * load them all. It loads only the accounts whose name is in this list (one Account row each, name written exactly as in
 * Dataverse, letter case included: "bupa" does not load a second row called "BUPA").
 * To bring another insurance company in, add its name here, or just pick it in Add rule (Settings › Limit rules): that form searches the
 * whole Account table, and an account with a rule or a subscription is loaded automatically from then on.
 */
export const LIVE_ACCOUNT_NAMES: readonly string[] = ["bupa"];
