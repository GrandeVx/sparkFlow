import { Link } from 'wouter';
import { PageTitle } from './Shell';

const action = 'rounded-md px-3 py-1.5 text-sm font-medium focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none';

// An address the app has no page for.
export function NotFound() {
  return (
    <>
      <PageTitle>Nothing here</PageTitle>
      <p className="text-sm text-fg-muted">There is no page at this address.</p>
      <div className="mt-5 flex gap-2">
        <Link href="/" className={`${action} bg-light text-on-light`}>
          Home
        </Link>
        <Link href="/flows" className={`${action} text-fg hover:bg-hover`}>
          Flows
        </Link>
      </div>
    </>
  );
}
