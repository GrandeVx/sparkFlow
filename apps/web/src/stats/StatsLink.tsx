import { Timer } from 'lucide-react';
import { Link } from 'wouter';

// The way to the run times, from the Models and Status pages.
export function StatsLink() {
  return (
    <Link href="/stats" className="inline-flex items-center gap-1.5 text-[13px] text-fg-muted hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none">
      <Timer className="size-3.5" strokeWidth={1.75} />
      Run times
    </Link>
  );
}
