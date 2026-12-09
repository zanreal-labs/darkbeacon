'use client';

import { useRef, useState, useSyncExternalStore } from 'react';
import { Download, RotateCcw, Upload } from 'lucide-react';
import { ApiError } from '../lib/api';
import {
  BROWSER_AREA,
  exportPreferences,
  parsePreferencesFile,
  readBrowserOptions,
  usePreferences,
  useSavePreferences,
  writeBrowserOptions,
} from '../lib/preferences';
import { Button, Card, CardBody, CardFooter, CardHeader, ConfirmDialog, useToast } from '../ui';
import styles from './AccountPage.module.css';

/**
 * "My preferences": the options that follow me between browsers, with export, import and reset.
 * They are set where they apply: the map widgets in the map's Widgets menu, Local in its own
 * menu, the rest on the map (signature columns, the legend, kills and routes).
 */
export function MyPreferences() {
  const toast = useToast();
  const preferences = usePreferences();
  const save = useSavePreferences();
  const [resetting, setResetting] = useState(false);
  const [importing, setImporting] = useState<Record<string, unknown> | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const failed = (title: string) => (error: unknown) =>
    toast({
      title,
      description: error instanceof ApiError ? error.message : 'Network error',
      tone: 'danger',
    });

  // Read from this browser after hydration (the server has no localStorage).
  const browserCount = useSyncExternalStore(
    noSubscription,
    () => Object.keys(readBrowserOptions()).length,
    () => 0,
  );

  const download = () => {
    const data = exportPreferences(preferences.data?.preferences ?? {});
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `darkbeacon-preferences-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const pick = async (picked: File | undefined) => {
    if (!picked) return;
    const parsed = parsePreferencesFile(await picked.text());
    if (typeof parsed === 'string') toast({ title: 'Nothing imported', description: parsed, tone: 'danger' });
    else setImporting(parsed);
    if (file.current) file.current.value = '';
  };

  /** Replaces every area with the imported ones; areas the file lacks go back to defaults. */
  const apply = async (areas: Record<string, unknown>) => {
    const current = Object.keys(preferences.data?.preferences ?? {});
    const next: Record<string, unknown> = Object.fromEntries(current.map((area) => [area, null]));
    Object.assign(next, areas);
    await save(next);
    const browser = areas[BROWSER_AREA];
    writeBrowserOptions(
      typeof browser === 'object' && browser !== null ? (browser as Record<string, unknown>) : {},
      true,
    );
  };

  return (
    <Card>
      <CardHeader
        title="My preferences"
        description="Options that follow you to every browser you sign in on. Export them to keep a copy or move them to another instance."
      />
      <CardBody>
        <p className={styles.prefNote}>
          {browserCount > 0
            ? `Also kept: ${browserCount} option${browserCount === 1 ? '' : 's'} set on the map in this browser, such as the widgets, Local, signature columns, the legend, kills and routes.`
            : 'Options you set on the map, such as the widgets, Local, signature columns, the legend, kills and routes, are kept here too.'}
        </p>
      </CardBody>
      <CardFooter>
        <Button icon={<Download />} onClick={download} disabled={!preferences.data}>
          Export
        </Button>
        <Button icon={<Upload />} onClick={() => file.current?.click()}>
          Import
        </Button>
        <input
          ref={file}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => void pick(e.target.files?.[0])}
        />
        <span className={styles.spacer} />
        <Button variant="danger-ghost" icon={<RotateCcw />} onClick={() => setResetting(true)}>
          Reset
        </Button>
      </CardFooter>
      <ConfirmDialog
        open={resetting}
        onOpenChange={setResetting}
        title="Reset my preferences?"
        description="The map widgets, Local, On the map and the options set on maps go back to their defaults, in every browser. Theme, default map and live cursors stay."
        confirmLabel="Reset"
        tone="danger"
        onConfirm={() =>
          apply({}).then(
            () =>
              toast({
                title: 'Preferences reset',
                description: 'Reload open maps to see every default.',
                tone: 'success',
              }),
            failed('Could not reset'),
          )
        }
      />
      <ConfirmDialog
        open={importing !== null}
        onOpenChange={(open) => !open && setImporting(null)}
        title="Import these preferences?"
        description="They replace your current preferences in every browser."
        confirmLabel="Import"
        onConfirm={() =>
          importing
            ? apply(importing).then(
                () =>
                  toast({
                    title: 'Preferences imported',
                    description: 'Reload open maps to see them.',
                    tone: 'success',
                  }),
                failed('Could not import'),
              )
            : undefined
        }
      />
    </Card>
  );
}

const noSubscription = () => () => undefined;
