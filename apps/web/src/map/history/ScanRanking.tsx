'use client';

import { useState } from 'react';
import type { MapDto } from '@darkbeacon/shared';
import { Trophy } from 'lucide-react';
import { useScanRanking } from '../../lib/history';
import {
  Avatar,
  Button,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  CharacterAvatar,
  EmptyState,
  ErrorState,
  Row,
  Rows,
  Select,
  SkeletonRows,
} from '../../ui';
import auditStyles from '../../screens/audit.module.css';
import { PERIODS, sinceOf } from './MapHistory';
import styles from './history.module.css';

const SHOWN = 10;

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Who scanned how many wormholes on this map, by period. Viewers and up. */
export function ScanRanking({ map }: { map: MapDto }) {
  const [period, setPeriod] = useState<string>('7d');
  const [since, setSince] = useState(() => sinceOf('7d', Date.now()));
  const [all, setAll] = useState(false);
  const ranking = useScanRanking(map.id, since);
  const rows = ranking.data?.rows ?? [];
  const shown = all ? rows : rows.slice(0, SHOWN);

  return (
    <Card>
      <CardHeader
        title="Scanning"
        icon={<Trophy />}
        description="Who scanned the most wormholes on this map."
      />
      <div className={`${auditStyles.filters} ${styles.filters}`}>
        <Select
          aria-label="Period"
          value={period}
          onValueChange={(value) => {
            setPeriod(value);
            setSince(sinceOf(value, Date.now()));
            setAll(false);
          }}
          options={PERIODS.map((p) => ({ value: p.value, label: p.label }))}
        />
      </div>
      <CardBody flush>
        {ranking.isPending ? (
          <SkeletonRows count={5} />
        ) : ranking.isError ? (
          <ErrorState compact error={ranking.error} onRetry={() => void ranking.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            compact
            icon={<Trophy />}
            title="Nobody scanned in this period"
            description="Try a longer period."
          />
        ) : (
          <Rows>
            {shown.map((row, index) => (
              <Row
                key={row.characterId ?? row.accountId ?? row.name}
                leading={
                  <>
                    <span className={styles.rank}>{index + 1}</span>
                    {row.characterId ? (
                      <CharacterAvatar id={row.characterId} name={row.name} size={28} />
                    ) : (
                      <Avatar name={row.name} size={28} />
                    )}
                  </>
                }
                title={row.name}
                meta={plural(row.signatures, 'signature added', 'signatures added')}
                actions={
                  <span className={styles.count}>{plural(row.wormholes, 'wormhole', 'wormholes')}</span>
                }
              />
            ))}
          </Rows>
        )}
      </CardBody>
      {!all && rows.length > SHOWN && (
        <CardFooter>
          <Button onClick={() => setAll(true)}>Show more</Button>
        </CardFooter>
      )}
    </Card>
  );
}
