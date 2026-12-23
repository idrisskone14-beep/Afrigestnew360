"use client"

import * as React from "react"
import { cn } from "@/lib/utils"

const StackContext = React.createContext(false)

/**
 * Les tableaux placés dans ce conteneur s'affichent en cartes sur téléphone : une carte par ligne,
 * chaque valeur précédée du titre de sa colonne (repris de l'en-tête). Utilisé par les listes (ListScope).
 */
function TableStack({ children }: { children: React.ReactNode }) {
  return <StackContext.Provider value={true}>{children}</StackContext.Provider>
}

/** Recopie le titre de chaque colonne sur ses cellules (data-label), lu par le CSS du mode cartes. */
function labelCells(table: HTMLTableElement) {
  const head = table.tHead?.rows[0]
  if (!head) return
  const titles: string[] = []
  for (const th of Array.from(head.cells)) {
    const text = (th.textContent ?? "").replace(/\s+/g, " ").trim()
    for (let i = 0; i < th.colSpan; i++) titles.push(text)
  }
  for (const body of Array.from(table.tBodies)) {
    for (const tr of Array.from(body.rows)) {
      let col = 0
      let titled = false
      for (const td of Array.from(tr.cells)) {
        const box = Boolean(td.querySelector("[role=checkbox]"))
        if (box) td.dataset.stackBox = ""
        else if (!titled && !td.classList.contains("hidden")) { td.dataset.stackTitle = ""; titled = true }
        if (!td.dataset.label) td.dataset.label = titles[col] ?? ""
        col += td.colSpan
      }
    }
  }
}

function Table({ className, ...props }: React.ComponentProps<"table">) {
  const stack = React.useContext(StackContext)
  const ref = React.useRef<HTMLTableElement>(null)
  React.useEffect(() => {
    const table = ref.current
    if (!stack || !table) return
    labelCells(table)
    const observer = new MutationObserver(() => labelCells(table))
    observer.observe(table, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [stack])
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto"
    >
      <table
        ref={ref}
        data-slot="table"
        data-stack={stack ? "" : undefined}
        className={cn("w-full caption-bottom text-sm", className)}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("bg-muted/40 [&_tr]:border-b", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b transition-colors duration-150 hover:bg-accent/60 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        className
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-11 px-3 text-left align-middle text-xs font-semibold tracking-wide whitespace-nowrap text-muted-foreground uppercase [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "px-3 py-3 align-middle [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableStack,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
