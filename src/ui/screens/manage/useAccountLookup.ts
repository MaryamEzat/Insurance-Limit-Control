import { useEffect, useRef, useState } from "react";
import type { Account } from "../../../domain/types";
import { useData } from "../../../state/AppStore";

const byId = (a: Account[], b: Account[]) => a.concat(b.filter((x) => !a.some((y) => y.id === x.id)));

/**
 * The account list of a form that can pick ANY account, like a Dataverse lookup. The app loads only the accounts that have a rule or a
 * subscription (the Account table has about 11,900 rows), so the rest are found by typing in the dropdown's search box: two letters or more
 * ask the Account table, after a short pause. What was found stays in the list for the life of the form, so the chosen account keeps its name.
 * Without a live Account table (demo data) `remote` is false and the list is just the loaded accounts.
 */
export function useAccountLookup() {
  const c = useData(), repo = c.data.repos.setup, remote = !!repo.searchAccounts;
  const [found, setFound] = useState<Account[]>([]), [typed, setTyped] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(), turn = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);

  const onSearch = (text: string) => {
    setTyped(text);
    clearTimeout(timer.current);
    const mine = ++turn.current;
    if (!remote || text.trim().length < 2) { setBusy(false); setError(""); return; }
    setBusy(true);
    timer.current = setTimeout(async () => {
      try {
        const rows = await repo.searchAccounts!(text);
        if (mine === turn.current) { setFound((prev) => byId(prev, rows)); setError(""); }
      } catch (e) {
        if (mine === turn.current) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (mine === turn.current) setBusy(false);
      }
    }, 300);
  };

  const accounts = byId(c.data.setup.accounts, found);
  const emptyText = error ? `Could not search the Account table: ${error}`
    : busy ? "Searching all accounts…"
    : remote && typed.trim().length < 2 ? "Type at least 2 letters to search all accounts."
    : "No account matches.";
  return { accounts, remote, onSearch, emptyText, nameOf: (id: string) => accounts.find((a) => a.id === id)?.name ?? c.names.account(id) };
}
