import * as RadixPopover from '@radix-ui/react-popover';
import type { ComponentProps } from 'react';

export const Popover = RadixPopover.Root;
export const PopoverTrigger = RadixPopover.Trigger;

export function PopoverContent({ className = '', ...props }: ComponentProps<typeof RadixPopover.Content>) {
  return (
    <RadixPopover.Portal>
      <RadixPopover.Content
        sideOffset={8}
        collisionPadding={12}
        {...props}
        className={`z-50 rounded-xl border border-line bg-raised/95 text-sm text-fg shadow-float backdrop-blur-md focus:outline-none ${className}`}
      />
    </RadixPopover.Portal>
  );
}
