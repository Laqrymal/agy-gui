import React from 'react';
import { useI18n } from '../i18n';
import type { PlanEntry } from '../types/acp';

export const PlanTracker = React.memo(({ plan, live = false }: { plan: PlanEntry[]; live?: boolean }) => {
  const { tr } = useI18n();
  const done = plan.filter(step => step.status === 'completed').length;
  const defaultOpen = live && done < plan.length;
  const [open, setOpen] = React.useState(defaultOpen);
  const prevDefaultOpen = React.useRef(defaultOpen);
  const list = React.useRef<HTMLOListElement>(null);
  const active = plan.findIndex(step => step.status === 'in_progress');

  React.useEffect(() => {
    if (defaultOpen !== prevDefaultOpen.current) {
      prevDefaultOpen.current = defaultOpen;
      setOpen(defaultOpen);
    }
  }, [defaultOpen]);

  React.useLayoutEffect(() => {
    if (!live || !open || !list.current || active < 0) return;
    const box = list.current;
    const row = box.children[active] as HTMLElement;
    // Scroll only the checklist, never the conversation the user is reading.
    if (box.clientHeight && row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop;
    else if (box.clientHeight && row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) {
      box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight;
    }
  }, [live, open, active]);

  return (
    <details
      className="tui-plan-bar"
      data-live={live}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="plan-bar-head tabular">
        <span>{tr('Plan', '执行计划')}</span>
        <span aria-label={`${done} of ${plan.length} steps complete`}>{done}/{plan.length}</span>
      </summary>
      <ol ref={list} className="plan-items" aria-label="Plan steps">
        {plan.map((step, i) => (
          <li key={i} className="plan-item" data-status={step.status}>
            <span className="plan-marker" role="img" aria-label={step.status.replaceAll('_', ' ')}>
              {step.status === 'completed' ? '[✓]' : step.status === 'in_progress' ? '[›]' : '[ ]'}
            </span>
            <span>{step.content}</span>
          </li>
        ))}
      </ol>
    </details>
  );
});
