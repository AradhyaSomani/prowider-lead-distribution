import type { ReactNode } from 'react';

type Row = { key: string | number; cells: ReactNode[]; className?: string };

/** A plain table. On a phone each row becomes a block, with the column name beside each value. */
export function DataTable({ head, rows, empty }: { head: string[]; rows: Row[]; empty: string }) {
  if (rows.length === 0) return <p className="empty">{empty}</p>;
  return (
    <table>
      <thead><tr>{head.map((name) => <th key={name} scope="col">{name}</th>)}</tr></thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} className={row.className}>
            {row.cells.map((cell, i) => <td key={head[i]} data-label={head[i]}>{cell}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
