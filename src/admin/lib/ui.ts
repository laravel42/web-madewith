// Class recipes of the shadcn admin kit's components (shadcnblocks admin 2.5.0,
// src/components/ui/*.tsx), copied from their cva() calls so Astro markup and the
// page scripts can use them without React. admin-kit.css builds the panel's own class
// names from the same recipes.

/** Join class names, skipping empty ones (the kit uses clsx + tailwind-merge). */
export const cn = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

const BUTTON = {
  base: "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium no-underline transition-colors focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  variant: {
    default: "bg-primary text-primary-foreground shadow-sm hover:bg-primary/90",
    destructive: "bg-destructive text-destructive-foreground shadow-xs hover:bg-destructive/90",
    outline: "border border-input bg-background shadow-xs hover:bg-accent hover:text-accent-foreground",
    secondary: "bg-secondary text-secondary-foreground shadow-xs hover:bg-secondary/80",
    ghost: "hover:bg-accent hover:text-accent-foreground",
    link: "text-primary underline-offset-4 hover:underline",
  },
  size: {
    default: "h-9 px-4 py-2",
    sm: "h-8 rounded-md px-3 text-xs",
    lg: "h-10 rounded-md px-8",
    icon: "h-9 w-9",
    "icon-sm": "size-8",
  },
} as const;
export type ButtonVariant = keyof typeof BUTTON.variant;
export type ButtonSize = keyof typeof BUTTON.size;

export function buttonVariants({ variant = "default", size = "default", className = "" }: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) {
  return cn(BUTTON.base, BUTTON.variant[variant], BUTTON.size[size], className);
}

const BADGE = {
  base: "inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-colors",
  variant: {
    default: "border-transparent bg-primary text-primary-foreground shadow-sm",
    secondary: "border-transparent bg-secondary text-secondary-foreground",
    destructive: "border-transparent bg-destructive/10 text-destructive",
    outline: "text-foreground",
    success: "border-transparent bg-success/10 text-success",
    warning: "border-transparent bg-warning/15 text-warning-foreground",
  },
} as const;
export type BadgeVariant = keyof typeof BADGE.variant;

export function badgeVariants({ variant = "default", className = "" }: { variant?: BadgeVariant; className?: string } = {}) {
  return cn(BADGE.base, BADGE.variant[variant], className);
}

export const cardClass = "bg-card text-card-foreground rounded-xl border shadow-xs";
export const inputClass = "border-input placeholder:text-muted-foreground focus-visible:ring-ring flex h-9 w-full rounded-md border bg-transparent px-3 py-1 text-sm shadow-xs transition-colors focus-visible:ring-1 focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50";

/** Sidebar menu button (ui/sidebar.tsx sidebarMenuButtonVariants, default variant and size). */
export const sidebarMenuButton = "peer/menu-button flex w-full items-center gap-2 overflow-hidden rounded-md p-2 text-left text-sm no-underline text-sidebar-foreground outline-hidden ring-sidebar-ring transition-[width,height,padding] hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 active:bg-sidebar-accent active:text-sidebar-accent-foreground aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-medium aria-[current=page]:text-sidebar-accent-foreground h-8 [&>span:last-child]:truncate [&>svg]:size-4 [&>svg]:shrink-0";
/** Sidebar group label (ui/sidebar.tsx SidebarGroupLabel). */
export const sidebarGroupLabel = "text-sidebar-foreground/70 flex h-8 shrink-0 items-center rounded-md px-2 text-xs font-medium";
/** Sidebar menu badge (ui/sidebar.tsx SidebarMenuBadge), placed inside a relative <li>. */
export const sidebarMenuBadge = "text-sidebar-foreground pointer-events-none absolute top-1.5 right-1 flex h-5 min-w-5 items-center justify-center rounded-md px-1 text-xs font-medium tabular-nums select-none";
