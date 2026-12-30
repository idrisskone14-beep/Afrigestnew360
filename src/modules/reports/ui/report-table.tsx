import { Fragment } from "react";
import { displayCell, type ExportTable } from "@/core/export/table";
import { cn } from "@/lib/utils";

/** Tableau de rapport (mêmes valeurs et mêmes formats que les exports) ; défilement horizontal sur mobile, impression propre. */
export function ReportTable({ table, rowAction, totalsLabel = "Total", group, lead, actionsHeader }: {
  table: ExportTable;
  /** Contenu d'une première colonne d'actions (hors exports), ligne par ligne : toujours visible, même si le tableau défile. */
  rowAction?: (row: ExportTable["rows"][number]) => React.ReactNode;
  /**
   * Regroupement à l'écran des lignes consécutives d'un même document (ex. lignes d'une facture) : les colonnes communes
   * ne sont écrites qu'une fois et un filet sépare les documents. Les exports gardent toutes les valeurs, ligne par ligne.
   */
  group?: { key: string; columns: string[] };
  /** Colonne d'écran (hors exports) insérée après la première colonne, ex. l'état de paiement d'une facture. */
  lead?: { label: string; render: (row: ExportTable["rows"][number]) => React.ReactNode };
  /** En-tête de la colonne d'actions (ex. case « tout sélectionner »). */
  actionsHeader?: React.ReactNode;
  /** Libellé de la ligne de total (« Total général » quand le tableau est découpé en pages). */
  totalsLabel?: string;
}) {
  const span = table.columns.length + (rowAction ? 1 : 0) + (lead ? 1 : 0);
  const shared = new Set(group?.columns ?? []);
  const sameGroup = (i: number) => Boolean(group) && i > 0 && table.rows[i]![group!.key] === table.rows[i - 1]![group!.key];
  // les textes longs (désignation, client) gardent une largeur lisible au lieu de se couper mot par mot
  const wide = (c: ExportTable["columns"][number]) => !c.type && !c.nowrap && (c.width ?? 0) >= 18 ? ((c.width ?? 0) >= 30 ? "min-w-[16rem]" : "min-w-[11rem]") : undefined;
  const right = (t?: string) => t === "money" || t === "number" || t === "percent";
  // montants, quantités et dates restent sur une ligne (le tableau défile horizontalement s'il est large)
  const nowrap = (t?: string) => right(t) || t === "date";
  return (
    <div className="overflow-x-auto rounded-xl border bg-card print:overflow-visible print:border-0">
      <table className="w-full text-sm">
        <caption className="sr-only">{table.title}</caption>
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr>
            {rowAction && <th scope="col" className="w-24 px-2 py-2 print:hidden">{actionsHeader ?? <span className="sr-only">Actions</span>}</th>}
            {table.columns.map((c, ci) => (
              <Fragment key={c.key}>
                <th scope="col" className={cn("whitespace-nowrap px-3 py-2 font-medium", right(c.type) ? "text-right" : "text-left")}>{c.label}</th>
                {ci === 0 && lead && <th scope="col" className="whitespace-nowrap px-3 py-2 text-left font-medium print:hidden">{lead.label}</th>}
              </Fragment>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.length === 0 && <tr><td colSpan={span} className="px-3 py-8 text-center text-muted-foreground">Aucune donnée pour ces filtres.</td></tr>}
          {table.rows.map((r, i) => (
            <tr key={i} className={cn(sameGroup(i) ? "border-t border-dashed border-border/60" : "border-t")}>
              {rowAction && <td className="px-2 py-0.5 align-top print:hidden">{rowAction(r)}</td>}
              {table.columns.map((c, ci) => (
                <Fragment key={c.key}>
                  <td className={cn("px-3 py-1.5 align-top", right(c.type) ? "tabular text-right" : "text-left", (nowrap(c.type) || c.nowrap) && "whitespace-nowrap", wide(c), c.key === table.columns[0]!.key && "whitespace-pre font-medium")}>{sameGroup(i) && shared.has(c.key) ? "" : displayCell(r[c.key], c, table.currency)}</td>
                  {ci === 0 && lead && <td className="px-3 py-1.5 align-top print:hidden">{sameGroup(i) ? null : lead.render(r)}</td>}
                </Fragment>
              ))}
            </tr>
          ))}
        </tbody>
        {table.totals && (
          <tfoot>
            <tr className="border-t-2 bg-muted/30 font-semibold">
              {rowAction && <td className="print:hidden" />}
              {table.columns.map((c, i) => (
                <Fragment key={c.key}>
                  <td className={cn("px-3 py-2", right(c.type) ? "tabular text-right" : "text-left", nowrap(c.type) && "whitespace-nowrap")}>{i === 0 && table.totals![c.key] === undefined ? totalsLabel : displayCell(table.totals![c.key], c, table.currency)}</td>
                  {i === 0 && lead && <td className="print:hidden" />}
                </Fragment>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
