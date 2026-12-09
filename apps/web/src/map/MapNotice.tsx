'use client';

import { useEffect, useState } from 'react';
import { readChain, startGrant } from '../lib/grant';
import {
  isNoticeSnoozes,
  NO_SNOOZES,
  NOTICES_AREA,
  pickMapNotice,
  snooze,
  type NoticeSnoozes,
} from '../lib/notices';
import { usePreference, usePreferences } from '../lib/preferences';
import { useMe, useProviders } from '../lib/session';
import { dismissToast, toast } from '../ui';
import { usePingsToDiscord } from './routes/api';

/** The map notice's toast: one at a time, shown again with the same id it updates in place. */
export const MAP_NOTICE_TOAST = 'map-notice';

/**
 * The map's one notice, as a toast that stays: characters that need EVE access first ("3
 * characters need access", Grant access), then the Discord link where the map posts pings to
 * Discord. Its X puts that notice away for a week (my preferences, on the server). Nothing while a
 * Grant access chain is under way: that has its own toast.
 */
export function MapNotice({ mapId, returnTo }: { mapId: string; returnTo: string }) {
  const me = useMe();
  const providers = useProviders();
  const loaded = usePreferences().isSuccess;
  const pings = usePingsToDiscord(mapId, !!me.data && !me.data.account.discordId);
  const [snoozes, setSnoozes] = usePreference<NoticeSnoozes>(NOTICES_AREA, NO_SNOOZES, isNoticeSnoozes);
  // The moment the map opened: a notice put away for a week stays away while it is open.
  const [now] = useState(() => Date.now());
  const notice = loaded
    ? pickMapNotice({
        me: me.data,
        providers: providers.data,
        pingsToDiscord: pings.data === true,
        snoozes,
        now,
        returnTo,
      })
    : null;
  const key = notice ? `${notice.kind}:${notice.text}` : null;

  useEffect(() => {
    if (!notice || readChain()) return;
    // Taken away by the page (it no longer applies, the map closed): not a dismissal.
    let leaving = false;
    toast({
      id: MAP_NOTICE_TOAST,
      title: notice.text,
      duration: Infinity,
      action: {
        label: notice.action,
        onClick: () =>
          notice.kind === 'access'
            ? startGrant(notice.characterIds, returnTo)
            : window.location.assign(notice.href),
      },
      onClose: () => {
        if (!leaving) setSnoozes(snooze(snoozes, notice.kind, Date.now()));
      },
    });
    return () => {
      leaving = true;
      dismissToast(MAP_NOTICE_TOAST);
    };
    // Shown again only when what it says changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}
