'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Crosshair, Flame, Swords } from 'lucide-react';
import {
  routes,
  THREAT_LABELS,
  threatSize,
  threatTitle,
  type ThreatDto,
  type ThreatKind,
  type ThreatsDto,
} from '@darkbeacon/shared';
import { Badge, cx } from '../ui';
import { api } from './api';
import { ago, groupLabel } from './intel';
import styles from './threats.module.css';

export type ThreatsBySystem = ReadonlyMap<number, readonly ThreatDto[]>;

const NONE: ThreatsBySystem = new Map();

const ICONS: Record<ThreatKind, typeof Swords> = {
  'gate-camp': Crosshair,
  battle: Swords,
  eviction: Flame,
};

export function ThreatIcon({ kind }: { kind: ThreatKind }) {
  const Icon = ICONS[kind];
  return <Icon aria-hidden />;
}

/** Gate camps, battles and evictions going on in any system, by EVE id; read again every minute. */
export function useThreats(enabled = true): ThreatsBySystem {
  const query = useQuery({
    enabled,
    queryKey: ['intel', 'threats'],
    queryFn: ({ signal }) => api<ThreatsDto>(routes.intel.threats.path, { signal }),
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
  });
  const threats = query.data?.threats;
  return useMemo(() => {
    if (!threats || threats.length === 0) return NONE;
    const bySystem = new Map<number, ThreatDto[]>();
    for (const t of threats) bySystem.set(t.solarSystemId, [...(bySystem.get(t.solarSystemId) ?? []), t]);
    return bySystem;
  }, [threats]);
}

/** One badge per kind of threat, for a system in a list or a folded run of them. */
export function ThreatBadges({ threats, className }: { threats: readonly ThreatDto[]; className?: string }) {
  const kinds = [...new Set(threats.map((t) => t.kind))];
  return kinds.map((kind) => (
    <Badge
      key={kind}
      tone={kind === 'battle' ? 'warning' : 'danger'}
      icon={<ThreatIcon kind={kind} />}
      className={cx(styles.badge, className)}
    >
      {THREAT_LABELS[kind]}
    </Badge>
  ));
}

/** What goes on in a system: each threat with its size, how long ago and who. */
export function ThreatFacts({ threats }: { threats: readonly ThreatDto[] }) {
  if (threats.length === 0) return null;
  return (
    <ul className={styles.facts} aria-label="Threats">
      {threats.map((t) => {
        const who = t.groups.map((g) => groupLabel(g.entity)).join(' ');
        return (
          <li key={`${t.kind}:${t.gate?.id ?? ''}`}>
            <strong data-kind={t.kind}>
              <ThreatIcon kind={t.kind} />
              {threatTitle(t)}
            </strong>
            <span>
              {threatSize(t)}, last {ago(t.lastAt) === 'now' ? 'just now' : `${ago(t.lastAt)} ago`}
            </span>
            {who && <span>{who}</span>}
          </li>
        );
      })}
    </ul>
  );
}
