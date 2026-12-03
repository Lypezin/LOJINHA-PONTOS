import { Crown } from "lucide-react";

export function EliteStatusBadge({ isElite }: { isElite: boolean }) {
  return (
    <span
      className={isElite
        ? "inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-extrabold leading-4 text-amber-800"
        : "inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-bold leading-4 text-slate-500"}
      title={isElite ? "Está na lista Elite ativa" : "Não está na lista Elite ativa"}
    >
      {isElite ? <Crown className="size-3.5" aria-hidden="true" /> : null}
      {isElite ? "Elite" : "Não Elite"}
    </span>
  );
}
