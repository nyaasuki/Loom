import { keepPreviousData, type QueryKey, useQuery, type UseQueryOptions } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Glyph } from "@/dots/glyph.tsx";
import { loadingMarks, useTurning } from "@/dots/use-field.ts";
import { cn } from "@/lib/cn.ts";
import { PAGE_SIZE } from "@/lib/data";
import { count } from "@/lib/format";
import { Button, Notice } from "./basics";

export type Column<T> = {
  title: string;
  cell: (row: T) => ReactNode;
  numeric?: boolean;
  /** Left out on phones, where a row becomes a small card. */
  wide?: boolean;
};

export function Loading() {
  const mark = useTurning(true, loadingMarks, 130, "pulse");
  return (
    <p role="status" className="text-muted-foreground flex items-center gap-3 py-10">
      <Glyph mark={mark} className="turning text-brand" />
      正在加载
    </p>
  );
}

/** A pseudo-element would count as a cell of the row, so the dots are its background. */
const wash =
  "hover:bg-[radial-gradient(color-mix(in_srgb,var(--brand)_22%,transparent)_1.2px,transparent_1.6px)] hover:bg-[length:10px_10px]";

export function Table<T>({
  rows,
  columns,
  rowKey,
  empty,
}: {
  rows: readonly T[] | undefined;
  columns: readonly Column<T>[];
  rowKey: (row: T) => string | number;
  empty: ReactNode;
}) {
  if (!rows) return <Loading />;
  if (rows.length === 0) return <div className="text-muted-foreground border-t py-10">{empty}</div>;
  return (
    <div className="-mx-5 overflow-x-auto px-5">
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="text-muted-foreground text-sm">
            {columns.map((column) => (
              <th
                key={column.title}
                scope="col"
                className={cn(
                  "py-2 pr-6 font-normal whitespace-nowrap last:pr-0",
                  column.numeric && "text-right",
                  column.wide && "max-md:hidden",
                )}
              >
                {column.title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={rowKey(row)} className={cn("rise border-t", wash)} style={{ "--i": Math.min(index, 12) }}>
              {columns.map((column) => (
                <td
                  key={column.title}
                  className={cn(
                    "h-16 py-2 pr-6 last:pr-0",
                    column.numeric && "text-right whitespace-nowrap",
                    column.wide && "max-md:hidden",
                  )}
                >
                  {column.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pages({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pages <= 1) return null;
  return (
    <nav aria-label="分页" className="mt-4 flex items-center justify-between gap-3">
      <span className="text-muted-foreground">
        第 {page} 页，共 {pages} 页，{count(total)} 条
      </span>
      <span className="flex gap-2">
        <Button disabled={page <= 1} onClick={() => onPage(page - 1)}>
          上一页
        </Button>
        <Button disabled={page >= pages} onClick={() => onPage(page + 1)}>
          下一页
        </Button>
      </span>
    </nav>
  );
}

export function PagedTable<D, T>({
  query,
  page,
  onPage,
  rows,
  total,
  ...table
}: {
  query: UseQueryOptions<D, Error, D, any> & { queryKey: QueryKey };
  page: number;
  onPage: (page: number) => void;
  rows: (data: D) => readonly T[];
  total: (data: D) => number;
  columns: readonly Column<T>[];
  rowKey: (row: T) => string | number;
  empty: ReactNode;
}) {
  const { data, error, isPlaceholderData } = useQuery({ ...query, placeholderData: keepPreviousData });
  if (error) return <LoadError error={error} />;
  return (
    <div className={cn("transition-opacity", isPlaceholderData && "opacity-60")}>
      <Table rows={data && rows(data)} {...table} />
      <Pages page={page} total={data ? total(data) : 0} onPage={onPage} />
    </div>
  );
}

export function LoadError({ error }: { error: Error }) {
  return <Notice tone="bad">加载失败：{error.message}。刷新页面重试；如果一直失败，请查看代理日志。</Notice>;
}
