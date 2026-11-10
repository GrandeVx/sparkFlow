import * as RadixMenu from '@radix-ui/react-dropdown-menu';
import { Check } from 'lucide-react';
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

export function MenuSeparator() {
  return <RadixMenu.Separator className="mx-1 my-1 h-px bg-line" />;
}

export const MenuRadioGroup = RadixMenu.RadioGroup;

// A choice among several, ticked when chosen, with an optional note under its label.
export function MenuRadioItem({ note, children, ...props }: ComponentProps<typeof RadixMenu.RadioItem> & { note?: string | undefined }) {
  return (
    <RadixMenu.RadioItem
      {...props}
      className="flex min-h-8 cursor-default items-center gap-2.5 rounded-lg py-1.5 pr-2 pl-2 font-medium outline-none select-none data-[disabled]:text-fg-subtle data-[highlighted]:bg-hover"
    >
      <span className="flex size-4 shrink-0 items-center justify-center">
        <RadixMenu.ItemIndicator>
          <Check className="size-4 text-fg" strokeWidth={2} />
        </RadixMenu.ItemIndicator>
      </span>
      <span className="flex min-w-0 flex-col">
        {children}
        {note && <span className="text-xs font-normal text-fg-subtle">{note}</span>}
      </span>
    </RadixMenu.RadioItem>
  );
}
