import * as RadixMenu from '@radix-ui/react-dropdown-menu';
import type { ComponentProps, ReactNode } from 'react';

export const Menu = RadixMenu.Root;
export const MenuTrigger = RadixMenu.Trigger;

export function MenuContent({ children, ...props }: ComponentProps<typeof RadixMenu.Content>) {
  return (
    <RadixMenu.Portal>
      <RadixMenu.Content
        sideOffset={6}
        {...props}
        className="z-50 min-w-44 rounded-xl border border-line bg-raised/95 p-1.5 text-sm text-fg shadow-float backdrop-blur-md"
      >
        {children}
      </RadixMenu.Content>
    </RadixMenu.Portal>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <RadixMenu.Label className="px-2 pt-1 pb-1.5 text-xs text-fg-subtle">{children}</RadixMenu.Label>;
}

export function MenuItem({ icon, children, ...props }: ComponentProps<typeof RadixMenu.Item> & { icon?: ReactNode }) {
  return (
    <RadixMenu.Item
      {...props}
      className="flex h-8 cursor-default items-center gap-2.5 rounded-lg px-2 font-medium outline-none select-none data-[disabled]:text-fg-subtle data-[highlighted]:bg-hover [&_svg]:size-4 [&_svg]:text-fg-muted"
    >
      {icon}
      {children}
    </RadixMenu.Item>
  );
}
