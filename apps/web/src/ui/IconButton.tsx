import type { ComponentProps } from 'react';
import { Tooltip } from './Tooltip';

// A square icon button with a tooltip naming what it does.
export function IconButton({
  label,
  active = false,
  className = '',
  ...props
}: ComponentProps<'button'> & { label: string; active?: boolean }) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        {...props}
        className={`flex size-10 items-center justify-center rounded-xl text-fg-muted transition-colors hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-40 [&_svg]:size-5 [&_svg]:stroke-[1.6] ${active ? 'bg-hover text-fg' : ''} ${className}`}
      />
    </Tooltip>
  );
}
