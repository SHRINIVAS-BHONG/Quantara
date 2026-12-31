import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { useApi, type FundCard, type FundPage } from "./api";

/** A search box whose results can be picked with the mouse or the arrow keys. */
export function FundFinder({ label, placeholder, onPick }: { label: string; placeholder: string; onPick: (fund: FundCard) => void }) {
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const listId = useId();
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 150);
    return () => clearTimeout(timer);
  }, [text]);
  const open = text.trim().length >= 2 && query.length >= 2;
  const found = useApi<FundPage>(open ? `/api/funds?limit=8&search=${encodeURIComponent(query)}` : null);
  const items = open ? (found.data?.items ?? []) : [];

  const pick = (fund: FundCard | undefined) => {
    if (!fund) return;
    onPick(fund);
    setText("");
    setQuery("");
    setAt(0);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") setAt((i) => Math.min(i + 1, items.length - 1));
    else if (e.key === "ArrowUp") setAt((i) => Math.max(i - 1, 0));
    else if (e.key === "Enter") pick(items[at]);
    else if (e.key === "Escape") setText("");
    else return;
    e.preventDefault();
  };

  return (
    <div className="finder" onBlur={() => setText("")}>
      <input
        type="search"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={items[at] && `${listId}-${at}`}
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setAt(0);
        }}
        onKeyDown={keys}
      />
      {open && (
        // Pressing a result must not take focus from the box, or the list would close before the click.
        <ul id={listId} role="listbox" aria-label="Matching funds" onPointerDown={(e) => e.preventDefault()}>
          {items.map((fund, i) => (
            <li key={fund.fund_id} id={`${listId}-${i}`} role="option" aria-selected={i === at}
              onPointerEnter={() => setAt(i)} onClick={() => pick(fund)}>
              <span>{fund.name}</span>
              <span className="dim small">{fund.category}</span>
            </li>
          ))}
          {!items.length && (
            <li role="option" aria-selected={false} className="dim">
              {found.error ?? (found.loading ? "Searching…" : "No open equity fund has all of those words in its name.")}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
