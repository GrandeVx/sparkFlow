import { Boxes, Cpu, House, LayoutGrid, LoaderCircle, Activity, MapPin, TriangleAlert, UserRound, type LucideIcon } from 'lucide-react';
import { Link, useRoute } from 'wouter';
import { glance } from '../status/StatusChip';
import { useLive } from '../status/live';

function NavLink({ href, icon: Icon, children }: { href: string; icon: LucideIcon; children: string }) {
  const [active] = useRoute(href);
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={`flex h-10 items-center gap-3 rounded-lg px-3 text-[15px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none ${
        active ? 'bg-node text-fg' : 'text-fg-muted hover:bg-node hover:text-fg'
      }`}
    >
      <Icon className="size-[18px]" strokeWidth={1.6} />
      {children}
    </Link>
  );
}

// The Spark in two lines at the foot of the sidebar, from the same live telemetry as the canvas's chip.
function SparkSummary() {
  const telemetry = useLive((state) => state.telemetry);
  const connected = useLive((state) => state.connected);
  const view = telemetry && glance(telemetry);
  const Icon = view?.warn ? TriangleAlert : Cpu;
  return (
    <Link
      href="/status"
      className="flex flex-col gap-1 rounded-xl border border-line bg-node px-3 py-2.5 text-[13px] hover:bg-raised focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
    >
      <span className={`flex items-center gap-2 font-medium ${view?.warn ? 'text-warning' : 'text-fg'}`}>
        <Icon className="size-4" strokeWidth={1.75} />
        Spark
        <span className={`ml-auto size-1.5 rounded-full ${connected ? 'bg-fg-muted' : 'bg-fg-subtle/50'}`} aria-hidden />
        <span className="text-xs font-normal text-fg-subtle">{connected ? 'Live' : 'Offline'}</span>
      </span>
      <span className="truncate text-fg-muted tabular-nums">
        {view ? view.parts.join(' · ') : connected ? 'Waiting for a reading…' : 'Connecting to the Spark…'}
      </span>
      {view?.busy && (
        <span className="flex items-center gap-1.5 truncate text-xs text-fg">
          <LoaderCircle className="size-3 shrink-0 animate-spin" strokeWidth={2} />
          {view.busy}
        </span>
      )}
    </Link>
  );
}

export function Sidebar() {
  return (
    <nav aria-label="Main" className="flex w-64 shrink-0 flex-col border-r border-line px-4 pt-7 pb-4">
      <Link href="/" className="mb-7 px-3 text-[19px] font-semibold tracking-[-0.02em] text-fg">
        Spark Flow
      </Link>
      <div className="flex flex-col gap-0.5">
        <NavLink href="/" icon={House}>
          Home
        </NavLink>
        <NavLink href="/flows" icon={LayoutGrid}>
          Flows
        </NavLink>
      </div>
      <span className="mt-7 mb-1.5 px-3 text-[13px] font-medium text-fg-subtle">Library</span>
      <div className="flex flex-col gap-0.5">
        <NavLink href="/characters" icon={UserRound}>
          Characters
        </NavLink>
        <NavLink href="/places" icon={MapPin}>
          Places
        </NavLink>
      </div>
      <span className="mt-7 mb-1.5 px-3 text-[13px] font-medium text-fg-subtle">Machine</span>
      <div className="flex flex-col gap-0.5">
        <NavLink href="/models" icon={Boxes}>
          Models
        </NavLink>
        <NavLink href="/status" icon={Activity}>
          Status
        </NavLink>
      </div>
      <div className="mt-auto">
        <SparkSummary />
      </div>
    </nav>
  );
}
