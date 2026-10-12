interface Props {
  page: number;
  totalPages: number;
  pageSize: number;
  pageSizes: number[];
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}

/** «  ‹  2 3 [4] 5 6  ›  » más el selector de tamaño de página. */
export function Pagination({ page, totalPages, pageSize, pageSizes, onPage, onPageSize }: Props) {
  const goTo = (p: number) => onPage(Math.max(0, Math.min(totalPages - 1, p)));
  const numbers: number[] = [];
  for (let i = Math.max(0, page - 2); i <= Math.min(totalPages - 1, page + 2); i++) numbers.push(i);
  const atStart = page === 0;
  const atEnd = page >= totalPages - 1;

  return (
    <div className="pagination-bar">
      <div className="pagination">
        <button onClick={() => goTo(0)} disabled={atStart}>
          «
        </button>
        <button onClick={() => goTo(page - 1)} disabled={atStart}>
          ‹
        </button>
        {numbers.map((p) => (
          <button key={p} className={p === page ? "active" : ""} onClick={() => goTo(p)}>
            {p + 1}
          </button>
        ))}
        <button onClick={() => goTo(page + 1)} disabled={atEnd}>
          ›
        </button>
        <button onClick={() => goTo(totalPages - 1)} disabled={atEnd}>
          »
        </button>
      </div>
      <select value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))}>
        {pageSizes.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </div>
  );
}
