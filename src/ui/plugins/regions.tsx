import { Component } from 'react';
import type { ReactNode } from 'react';
import { useWorkbench } from './context.js';
import { choosePage, itemsOf } from './registry.js';
import { MESSAGES } from '../../shared/locales/messages.js';

interface BoundaryProps { id: string; fail(id: string): void; children: ReactNode; fallback?: ReactNode }

/** Reports the failing contribution once and lets the launcher keep its other mounted regions. */
export class PluginBoundary extends Component<BoundaryProps, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidCatch(): void { this.props.fail(this.props.id); }
  override render(): ReactNode { return this.state.failed ? this.props.fallback : this.props.children; }
}

export function PluginSlot({ name }: { name: string }) {
  const { contributions, failed, fail } = useWorkbench();
  return itemsOf(contributions, 'slot').filter(item => item.slot === name && !failed.has(item.id)).map(item => {
    const Item = item.component;
    return <PluginBoundary key={item.id} id={item.id} fail={fail}><Item /></PluginBoundary>;
  });
}

export function PageRegion({ route, active }: { route: string; active: boolean }) {
  const { contributions, appearance, failed, fail } = useWorkbench();
  const { original, replacement } = choosePage(contributions, route, appearance, failed);
  if (!original) return null;
  const Original = original.component;
  const Replacement = replacement?.component;
  return <>
    <div hidden={!active || !!Replacement}>
      <PluginBoundary key={original.id} id={original.id} fail={fail} fallback={<p role="alert">{MESSAGES.unavailable}</p>}>
        <Original active={active && !Replacement} />
      </PluginBoundary>
    </div>
    {replacement && Replacement && <div hidden={!active}>
      <PluginBoundary key={replacement.id} id={replacement.id} fail={fail}><Replacement active={active} /></PluginBoundary>
    </div>}
  </>;
}
