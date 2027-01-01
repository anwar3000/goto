import { ArrowUp, CornerUpLeft, CornerUpRight, Flag, MoveUpLeft, MoveUpRight, RefreshCw, Undo2 } from 'lucide-react';
import type { RouteStep } from '@goto/shared';

export function Arrow({ s, size }: { s: RouteStep | null; size: number }) {
  const p = { size, strokeWidth: 3, 'aria-hidden': true, className: 'shrink-0' }, m = s?.modifier ?? '';
  if (!s || s.type === 'arrive' || s.type === 'waypoint') return <Flag {...p} />;
  if (s.type.includes('roundabout') || s.type === 'rotary') return <RefreshCw {...p} />;
  if (m === 'uturn') return <Undo2 {...p} />;
  if (m.includes('slight') || ['fork', 'merge', 'on ramp', 'off ramp'].includes(s.type)) return m.includes('left') ? <MoveUpLeft {...p} /> : m.includes('right') ? <MoveUpRight {...p} /> : <ArrowUp {...p} />;
  return m.includes('left') ? <CornerUpLeft {...p} /> : m.includes('right') ? <CornerUpRight {...p} /> : <ArrowUp {...p} />;
}
