"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Bell, ChevronDown, ClipboardCheck, FileText, FolderKanban, HelpCircle, Landmark, LayoutDashboard, Settings, Store, Truck, Users, type LucideIcon } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ModuleIcon } from "./icons";
import { Badge } from "@/components/ui/badge";
import { useNavCounts } from "./nav-counts";
import { cn } from "@/lib/utils";
import { FAMILIES, familyOfModule, type FamilyKey } from "@/core/tenant/module-nav";
import type { NavModule } from "@/core/tenant/navigation";

export interface SidebarProps {
  modules: NavModule[];
  canSeeSettings: boolean;
  unreadCount: number;
  /** Page « Validations » : null = masquée (pas de droit ou aucun module concerné actif). */
  validations?: { pending: number } | null;
  onNavigate?: () => void;
}

const moduleKeyOf = (pathname: string) => /^\/app\/([^/]+)/.exec(pathname)?.[1];

/** Famille ouverte : celle du module affiché ; sur le tableau de bord et les pages transverses, la première disponible. */
function activeFamily(pathname: string, modules: NavModule[]): FamilyKey | undefined {
  const fromPath = familyOfModule(moduleKeyOf(pathname) ?? "");
  if (fromPath && modules.some((m) => m.family === fromPath)) return fromPath;
  return FAMILIES.find((f) => modules.some((m) => m.family === f.key))?.key;
}

const itemClass = (active: boolean) => cn(
  "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors duration-150",
  active ? "bg-muted font-semibold text-brand" : "text-foreground/80 hover:bg-muted hover:text-foreground",
);

function PlainLink({ href, icon, children, active, onNavigate, trailing }: {
  href: string; icon: React.ReactNode; children: React.ReactNode; active: boolean; onNavigate?: () => void; trailing?: React.ReactNode;
}) {
  return (
    <Link href={href} onClick={onNavigate} aria-current={active ? "page" : undefined} className={itemClass(active)}>
      <span className={cn("shrink-0", active ? "text-brand" : "text-muted-foreground")}>{icon}</span>
      <span className="truncate">{children}</span>
      {trailing && <span className="ml-auto">{trailing}</span>}
    </Link>
  );
}

/** Noms courts des modules dans le menu (le nom complet reste en infobulle et dans les titres de page). */
const SHORT_NAMES: Record<string, string> = {
  sales: "Ventes", purchases: "Achats", inventory: "Stock", hr: "Personnel", projects: "Projets",
  documents: "Documents", reports: "Rapports", fleet: "Flotte", construction: "Chantiers",
};
const shortName = (m: NavModule) => SHORT_NAMES[m.key] ?? m.name;

type SubItem = NavModule["items"][number];
const subLinkClass = (active: boolean, indent: string) => cn("block rounded-md py-2 pr-3 text-sm transition-colors", indent, active ? "font-semibold text-brand" : "text-foreground/75 hover:bg-muted hover:text-foreground");

function SubLink({ item: i, activeHref, onNavigate, indent = "pl-10" }: { item: SubItem; activeHref?: string; onNavigate?: () => void; indent?: string }) {
  return <Link href={i.href} onClick={onNavigate} aria-current={activeHref === i.href ? "page" : undefined} className={subLinkClass(activeHref === i.href, indent)}>{i.label}</Link>;
}

/** Regroupe les entrées consécutives portant la même rubrique ; les entrées sans rubrique restent à plat. */
function sections(items: SubItem[]): { label: string | null; items: SubItem[] }[] {
  const out: { label: string | null; items: SubItem[] }[] = [];
  for (const i of items) {
    const label = i.group ?? null;
    const last = out[out.length - 1];
    if (last && last.label === label) last.items.push(i);
    else out.push({ label, items: [i] });
  }
  return out;
}

/** Rubrique repliable d'un sous-menu : ouverte d'office quand elle contient la page courante. */
function SubGroup({ label, items, activeHref, onNavigate }: { label: string; items: SubItem[]; activeHref?: string; onNavigate?: () => void }) {
  const hasActive = items.some((i) => i.href === activeHref);
  const [openByUser, setOpenByUser] = useState<boolean | null>(null);
  const open = openByUser ?? hasActive;
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => setOpenByUser(!open)} className={cn("flex w-full items-center gap-1.5 rounded-md py-2 pl-9 pr-3 text-left text-sm transition-colors hover:bg-muted", hasActive ? "font-medium text-foreground" : "text-foreground/75")}>
        <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-200", open ? "rotate-0" : "-rotate-90")} aria-hidden="true" />{label}
      </button>
      <ul className={cn("ml-[2.6rem] border-l", open ? "block" : "hidden")}>{items.map((i) => <li key={i.href}><SubLink item={i} activeHref={activeHref} onNavigate={onNavigate} indent="pl-3" /></li>)}</ul>
    </li>
  );
}

/** Module à sous-menu : groupe repliable, ouvert d'office quand on s'y trouve. */
function ModuleGroup({ module: m, pathname, onNavigate }: { module: NavModule; pathname: string; onNavigate?: () => void }) {
  const inModule = pathname === m.href || pathname.startsWith(`${m.href}/`);
  const [openByUser, setOpenByUser] = useState<boolean | null>(null);
  const open = openByUser ?? inModule;
  const panelId = `nav-${m.key}`;
  const activeHref = [...m.items].sort((a, b) => b.href.length - a.href.length).find((i) => (i.exact ? pathname === i.href : pathname === i.href || pathname.startsWith(`${i.href}/`)))?.href;

  return (
    <div className={cn("rounded-lg", open && "bg-muted/60")}>
      <button
        type="button" aria-expanded={open} aria-controls={panelId} title={m.name}
        onClick={() => setOpenByUser(!open)}
        className={cn("flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-muted", inModule ? "font-semibold text-foreground" : "text-foreground/80")}
      >
        <ModuleIcon name={m.icon} className={cn("size-4 shrink-0", inModule ? "text-brand" : "text-muted-foreground")} />
        <span className="truncate">{shortName(m)}</span>
        <ChevronDown className={cn("ml-auto size-4 shrink-0 text-muted-foreground transition-transform duration-200", open ? "rotate-0" : "-rotate-90")} aria-hidden="true" />
      </button>
      <div id={panelId} className={cn("grid transition-[grid-template-rows] duration-200 ease-out", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
        <ul className="min-h-0 overflow-hidden" inert={!open}>
          {sections(m.items).map((s) => s.label
            ? <SubGroup key={s.label} label={s.label} items={s.items} activeHref={activeHref} onNavigate={onNavigate} />
            : s.items.map((i) => <li key={i.href}><SubLink item={i} activeHref={activeHref} onNavigate={onNavigate} /></li>))}
        </ul>
      </div>
    </div>
  );
}

/** Icône SVG (Lucide) de chaque famille du rail. */
const FAMILY_ICONS: Record<FamilyKey, LucideIcon> = { gestion: Store, finance: Landmark, rh: Users, projets: FolderKanban, transport: Truck, documents: FileText };

/**
 * Une entrée du rail : icône SVG et libellé court, nom complet en infobulle (survol et clavier). La couleur de la famille n'habille que
 * l'icône (et, pour l'entrée ouverte, un fond teinté et une barre au bord gauche) : le rail reste sobre et lisible en mode clair comme sombre.
 */
function RailItem({ href, label, short, icon: Icon, color, active }: { href: string; label: string; short: string; icon: LucideIcon; color: string; active: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          href={href} aria-label={label} aria-current={active ? "page" : undefined}
          style={{ "--fam": color } as React.CSSProperties}
          className="group relative flex w-16 flex-col items-center gap-1 rounded-lg py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span aria-hidden="true" className={cn("absolute -left-1 top-2.5 h-6 w-1 rounded-r-full bg-[var(--fam)] transition-opacity dark:bg-[color-mix(in_srgb,var(--fam)_60%,white)]", active ? "opacity-100" : "opacity-0")} />
          <span className={cn(
            "grid size-9 place-items-center rounded-lg transition-colors",
            "text-[var(--fam)] dark:text-[color-mix(in_srgb,var(--fam)_55%,white)]",
            active ? "bg-[color-mix(in_srgb,var(--fam)_14%,transparent)] dark:bg-[color-mix(in_srgb,var(--fam)_30%,transparent)]" : "group-hover:bg-muted",
          )}>
            <Icon className="size-5" strokeWidth={active ? 2.25 : 1.75} aria-hidden="true" />
          </span>
          <span className={cn("max-w-full truncate px-0.5 text-[11px] leading-tight", active ? "font-semibold text-foreground" : "text-muted-foreground group-hover:text-foreground")}>{short}</span>
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={6}>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Rail (à gauche) : tableau de bord, une entrée par famille de modules, paramètres. */
export function Rail({ modules, canSeeSettings }: Pick<SidebarProps, "modules" | "canSeeSettings">) {
  const pathname = usePathname();
  const current = activeFamily(pathname, modules);
  const onDashboard = pathname === "/app/dashboard";
  const neutral = "var(--brand)";
  return (
    <nav aria-label="Familles de modules" className="flex h-full flex-col items-center gap-1 overflow-y-auto py-3">
      <RailItem href="/app/dashboard" label="Tableau de bord" short="Accueil" icon={LayoutDashboard} color={neutral} active={onDashboard} />
      <span className="my-1 h-px w-8 shrink-0 bg-border" aria-hidden="true" />
      {FAMILIES.map((f) => {
        const first = modules.find((m) => m.family === f.key);
        if (!first) return null;
        return <RailItem key={f.key} href={first.items[0]?.href ?? first.href} label={f.label} short={f.short} icon={FAMILY_ICONS[f.key]} color={f.color} active={!onDashboard && current === f.key} />;
      })}
      {canSeeSettings && (
        <div className="mt-auto pt-2">
          <RailItem href="/app/parametres" label="Paramètres" short="Réglages" icon={Settings} color={neutral} active={pathname.startsWith("/app/parametres")} />
        </div>
      )}
    </nav>
  );
}

/** Menu latéral : le tableau de bord, les modules de la famille ouverte (ou tous, sur mobile) et les liens transverses. */
export function SidebarContent({ modules, canSeeSettings, validations, onNavigate, showAll = false }: SidebarProps & { showAll?: boolean }) {
  const counts = useNavCounts(); // compteurs chargés après l'affichage (voir nav-counts.tsx)
  const unreadCount = counts.unread;
  const pathname = usePathname();
  const is = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const family = activeFamily(pathname, modules);
  const groups = showAll
    ? FAMILIES.map((f) => ({ family: f, modules: modules.filter((m) => m.family === f.key) })).filter((g) => g.modules.length > 0)
    : [{ family: FAMILIES.find((f) => f.key === family), modules: modules.filter((m) => m.family === family) }];

  const renderModule = (m: NavModule) => m.items.length > 1
    ? <ModuleGroup key={m.key} module={m} pathname={pathname} onNavigate={onNavigate} />
    : <PlainLink key={m.key} href={m.items[0]?.href ?? m.href} icon={<ModuleIcon name={m.icon} className="size-4" />} active={is(m.href)} onNavigate={onNavigate}>{shortName(m)}</PlainLink>;

  return (
    <div className="flex h-full flex-col bg-card text-foreground">
      <nav aria-label="Navigation principale" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        <PlainLink href="/app/dashboard" icon={<LayoutDashboard className="size-4" />} active={is("/app/dashboard")} onNavigate={onNavigate}>Tableau de bord</PlainLink>
        {groups.map((g) => (
          <div key={g.family?.key ?? "none"} className="space-y-1 pt-2">
            {showAll && g.family && <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{g.family.label}</p>}
            {g.modules.map(renderModule)}
          </div>
        ))}
      </nav>

      <div className="space-y-0.5 border-t p-3">
        {validations && (
          <PlainLink
            href="/app/validations" icon={<ClipboardCheck className="size-4" />} active={is("/app/validations")} onNavigate={onNavigate}
            trailing={counts.pending > 0 ? <Badge className="h-5 min-w-5 justify-center bg-brand-2 px-1.5 text-[11px] text-brand-2-foreground">{counts.pending > 99 ? "99+" : counts.pending}</Badge> : null}
          >
            Validations
          </PlainLink>
        )}
        <PlainLink
          href="/app/notifications" icon={<Bell className="size-4" />} active={is("/app/notifications")} onNavigate={onNavigate}
          trailing={unreadCount > 0 ? <Badge className="h-5 min-w-5 justify-center bg-brand px-1.5 text-[11px] text-brand-foreground">{unreadCount > 99 ? "99+" : unreadCount}</Badge> : null}
        >
          Notifications
        </PlainLink>
        {canSeeSettings && <PlainLink href="/app/parametres" icon={<Settings className="size-4" />} active={is("/app/parametres")} onNavigate={onNavigate}>Paramètres</PlainLink>}
        <PlainLink href="/app/aide" icon={<HelpCircle className="size-4" />} active={is("/app/aide")} onNavigate={onNavigate}>Aide</PlainLink>
      </div>
    </div>
  );
}
