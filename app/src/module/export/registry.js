// Export registry — a table block tells the export what it is showing right now (filtered rows, columns, active filters).
// Read at click time, so a render never waits on the export. Nothing here changes how a table filters.
import { useEffect, useRef } from 'react';

const tables = new Map();
let seq = 0;

/** Called by TableBlock on every render with the FILTERED rows (all of them, not the visible page). */
export function useExportTable(snap) {
  const id = useRef(null); if (id.current === null) id.current = ++seq;
  useEffect(() => { tables.set(id.current, snap); return () => { tables.delete(id.current); }; });
}
export const exportTables = () => [...tables.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
