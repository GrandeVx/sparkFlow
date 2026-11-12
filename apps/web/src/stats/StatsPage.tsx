import { PageTitle } from '../shell/Shell';
import { StatsSection } from './StatsSection';

// How long runs take on this Spark, per model.
export function StatsPage() {
  return (
    <>
      <PageTitle>Run times</PageTitle>
      <p className="-mt-5 mb-8 text-[13px] text-fg-subtle">
        From the runs made in this app; failed and cancelled runs are left out. Reference rows are measurements made by hand, shown where no run here did the same work.
      </p>
      <StatsSection />
    </>
  );
}
