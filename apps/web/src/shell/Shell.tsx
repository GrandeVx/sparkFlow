import { useEffect, useRef, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { Sidebar } from './Sidebar';

// Every page but the canvas: the sidebar, and the page scrolling beside it, from its top on each new page.
export function Shell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    main.current?.scrollTo(0, 0);
  }, [location]);
  return (
    <div className="flex h-full">
      <Sidebar />
      <main ref={main} className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1080px] px-12 pt-14 pb-20">{children}</div>
      </main>
    </div>
  );
}

// A page's title, as large as the references'.
export function PageTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-8 flex items-end justify-between gap-6">
      <h1 className="text-[30px] font-normal tracking-[-0.015em] text-fg">{children}</h1>
      {aside}
    </div>
  );
}
