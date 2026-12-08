import { cn } from "@/lib/utils";

/** Badge « LIVE » rouge avec point animé. */
export function LiveBadge({ className, label = "LIVE" }: { className?: string; label?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full bg-[#EF4444] px-2.5 py-0.5 text-[11px] font-bold tracking-wider text-[#fff]",
        className,
      )}
    >
      <span aria-hidden className="live-dot size-1.5 rounded-full bg-[#fff]" />
      {label}
    </span>
  );
}
