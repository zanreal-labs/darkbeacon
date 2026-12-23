'use client';

import { useEffect, useState } from 'react';
import { LocateFixed, MessageSquareText } from 'lucide-react';
import { pingPlace, type ChatReportDto } from '@darkbeacon/shared';
import { ago } from '../../lib/intel';
import {
  Button,
  DialogPanel,
  EmptyState,
  Field,
  IconButton,
  MultiCombobox,
  Row,
  Rows,
  SheetHeader,
  SkeletonRows,
  useToast,
} from '../../ui';
import { usePlaceMap } from '../alerts/pingPlaces';
import styles from './chat.module.css';
import { OPEN_CHAT_EVENT } from './reports';
import type { ChatReaderState } from './useChatReader';

/** Reports shown before "Show more". */
const SHOWN = 10;

/**
 * Intel from in-game channels: what they said in the last hour, and, for members, reading them
 * from this computer (the folder once, then the channels).
 */
export function IntelChannelsSheet({
  mapId,
  reports,
  reader,
  canSend,
  canPing,
  onSelectSystem,
}: {
  mapId: string;
  reports: readonly ChatReportDto[] | undefined;
  reader: ChatReaderState;
  canSend: boolean;
  canPing: boolean;
  onSelectSystem(solarSystemId: number): void;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const map = usePlaceMap(mapId);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_CHAT_EVENT, show);
    return () => window.removeEventListener(OPEN_CHAT_EVENT, show);
  }, []);

  const start = () =>
    reader.start().catch(() => toast({ title: 'The folder could not be opened', tone: 'danger' }));
  const following = reader.status === 'reading';
  // Chosen channels stay listed when they were not open today.
  const options = [...new Set([...reader.channels, ...reader.chosen])].map((c) => ({ key: c, label: c }));

  const row = (report: ChatReportDto) => {
    const onMap = report.systems.find((s) => map?.systems.some((m) => m.solarSystemId === s.id && m.visible));
    const when = ago(report.time);
    return (
      <Row
        key={report.id}
        title={
          <span className={styles.title}>
            <span>{report.systems.map((s) => pingPlace(s.id, map, s.name)).join(', ')}</span>
          </span>
        }
        meta={
          <span className={styles.meta}>
            <span className={styles.said}>{report.text}</span>
            <span>
              {report.author} in {report.channel}
            </span>
          </span>
        }
        actions={
          <>
            <span className={styles.when}>{when === 'now' ? 'now' : `${when} ago`}</span>
            {onMap && (
              <IconButton
                size="sm"
                label="Show on the map"
                icon={<LocateFixed />}
                onClick={() => {
                  setOpen(false);
                  onSelectSystem(onMap.id);
                }}
              />
            )}
          </>
        }
      />
    );
  };

  return (
    <DialogPanel open={open} onOpenChange={setOpen} width={520} aria-describedby={undefined}>
      <SheetHeader title="Intel channels" />
      <div className={styles.body}>
        {canSend && following && (
          <div className={styles.setup}>
            <Field
              label="Channels to read"
              {...(canPing ? { hint: 'Write !ping or !strategic in any channel to ping the map.' } : {})}
            >
              <MultiCombobox
                aria-label="Channels to read"
                options={options}
                value={reader.chosen}
                onChange={reader.choose}
                placeholder="Add a channel"
                empty="No such channel open today"
              />
            </Field>
            <Button variant="secondary" onClick={reader.stop}>
              Stop reading
            </Button>
          </div>
        )}
        {canSend && !following && (
          <EmptyState
            compact
            icon={<MessageSquareText />}
            title={
              reader.status === 'unsupported'
                ? 'Open Darkbeacon in Chrome or Edge on your computer'
                : reader.status === 'paused'
                  ? 'Reading is paused'
                  : 'Read the intel channels you are in'
            }
            {...(reader.status === 'off'
              ? { description: 'Pick the folder Documents, EVE, logs, Chatlogs.' }
              : {})}
            {...(reader.status === 'unsupported'
              ? {}
              : {
                  actions: (
                    <Button variant="primary" onClick={() => void start()}>
                      {reader.status === 'paused' ? 'Resume' : 'Pick the folder'}
                    </Button>
                  ),
                })}
          />
        )}
        {!reports ? (
          <SkeletonRows count={3} avatar={false} />
        ) : reports.length > 0 ? (
          <section aria-label="Last hour">
            <h3 className={styles.heading}>Last hour</h3>
            <Rows>{reports.slice(0, all ? undefined : SHOWN).map(row)}</Rows>
            {!all && reports.length > SHOWN && (
              <Button variant="ghost" className={styles.more} onClick={() => setAll(true)}>
                Show more
              </Button>
            )}
          </section>
        ) : following || !canSend ? (
          <EmptyState compact icon={<MessageSquareText />} title="Nothing reported in the last hour" />
        ) : null}
      </div>
    </DialogPanel>
  );
}
