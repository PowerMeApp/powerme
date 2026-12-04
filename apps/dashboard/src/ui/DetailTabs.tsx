/**
 * Tabs of a detail page (station, charge point, session…): Mantine Tabs whose active tab lives in
 * `?tab=` so a link or a reload opens the same tab. Panels mount only when shown, so a tab's
 * queries run when it is opened. An unknown `?tab=` falls back to the first tab. `param` names
 * another query key, for tabs inside a drawer on a page that already has tabs (T226).
 */
import { Badge, Stack, Tabs } from '@mantine/core';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';

export interface DetailTab {
  value: string;
  label: string;
  /** Small count next to the label (e.g. open faults). */
  count?: number | undefined;
  content: ReactNode;
}

export function DetailTabs({
  tabs,
  label,
  param = 'tab',
}: {
  tabs: DetailTab[];
  label: string;
  param?: string;
}) {
  const [params, setParams] = useSearchParams();
  const asked = params.get(param);
  const active = tabs.some((t) => t.value === asked) ? asked! : tabs[0]?.value;
  return (
    <Tabs
      className="detail-tabs"
      value={active ?? null}
      keepMounted={false}
      onChange={(v) => {
        if (!v) return;
        setParams(
          (p) => {
            const next = new URLSearchParams(p);
            next.set(param, v);
            return next;
          },
          { replace: true },
        );
      }}
    >
      <Tabs.List aria-label={label}>
        {tabs.map((t) => (
          <Tabs.Tab
            key={t.value}
            value={t.value}
            rightSection={
              t.count ? (
                <Badge size="xs" variant="light" circle>
                  {t.count}
                </Badge>
              ) : undefined
            }
          >
            {t.label}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {tabs.map((t) => (
        <Tabs.Panel key={t.value} value={t.value} pt="lg">
          <Stack gap="md">{t.content}</Stack>
        </Tabs.Panel>
      ))}
    </Tabs>
  );
}
