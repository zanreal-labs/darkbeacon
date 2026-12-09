'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  routes,
  type InstanceInfoDto,
  type InstanceSettingsDto,
  type UpdateInstanceSettingsRequest,
} from '@darkbeacon/shared';
import { api, ApiError } from '../lib/api';
import { useInstance } from '../lib/maps';
import { isInstanceAdmin, useMe } from '../lib/session';
import { instanceKey } from '../lib/session-keys';
import { Button, Card, CardBody, CardHeader, DialogPanel, Kbd, SheetHeader, Skeleton, useToast } from '../ui';
import { ClaudeMark, CursorMark, OpenAIMark, VSCodeMark } from './AgentLogos';
import { CopyValue, useOrigin } from './ApiKeyParts';
import styles from './agents.module.css';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Try again.');

/** The name the agent's app lists the server under. */
const SERVER_NAME = 'darkbeacon';

/**
 * Cursor's install link: the server's `mcp.json` entry, JSON then base64
 * (https://cursor.com/docs/mcp/install-links).
 */
export const cursorInstallLink = (url: string) =>
  `cursor://anysphere.cursor-deeplink/mcp/install?name=${SERVER_NAME}&config=${encodeURIComponent(
    btoa(JSON.stringify({ url })),
  )}`;

/**
 * VS Code's install link: the name and the server's configuration as URL-encoded JSON
 * (https://code.visualstudio.com/api/extension-guides/ai/mcp).
 */
export const vscodeInstallLink = (url: string) =>
  `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: SERVER_NAME, type: 'http', url }))}`;

/** Claude Code adds a remote server with one command (https://code.claude.com/docs/en/mcp). */
export const claudeCodeCommand = (url: string) => `claude mcp add --transport http ${SERVER_NAME} ${url}`;

/** Claude, ChatGPT, Cursor and VS Code, overlapping. */
function Marks() {
  return (
    <span className={styles.marks} aria-hidden>
      {[ClaudeMark, OpenAIMark, CursorMark, VSCodeMark].map((Mark, i) => (
        <span key={i} className={styles.mark}>
          <Mark />
        </span>
      ))}
    </span>
  );
}

/**
 * Account page: connect an AI agent (Claude, ChatGPT, Cursor, VS Code) to the instance's MCP
 * endpoint. The agent signs in through OAuth, so nobody pastes a key. While the endpoint is off,
 * instance admins turn it on here (sign-in and API keys only); everyone else is told whom to ask.
 */
export function AgentsCard() {
  const me = useMe();
  const instance = useInstance();
  const [open, setOpen] = useState(false);
  const admin = isInstanceAdmin(me.data);
  const on = instance.data ? (instance.data.mcpMode ?? 'off') !== 'off' : null;

  return (
    <Card>
      <CardHeader
        title="AI agents"
        description="Use your maps from Claude, ChatGPT, Cursor or VS Code. The agent signs in as you."
        actions={on === false && admin && <TurnOn />}
      />
      <CardBody>
        {on === null ? (
          <Skeleton width={220} height={32} />
        ) : on ? (
          <Button className={styles.connect} icon={<Marks />} onClick={() => setOpen(true)}>
            Connect AI agent
          </Button>
        ) : (
          <p className={styles.note}>
            {admin ? 'AI agents are off on this instance.' : 'Ask your instance admin to turn on AI agents.'}
          </p>
        )}
      </CardBody>
      <ConnectAgentDialog open={open} onOpenChange={setOpen} />
    </Card>
  );
}

/** For instance admins while `/mcp` is off: the smallest mode there is, sign-in and API keys only. */
function TurnOn() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const turnOn = useMutation({
    mutationFn: () =>
      api<InstanceSettingsDto>(routes.admin.updateSettings.path, {
        method: 'PATCH',
        json: { mcpMode: 'authenticated' } satisfies UpdateInstanceSettingsRequest,
      }),
    onSuccess: (data) => {
      queryClient.setQueryData<InstanceInfoDto>(instanceKey, (info) =>
        info ? { ...info, mcpMode: data.mcpMode ?? 'authenticated' } : info,
      );
      void queryClient.invalidateQueries({ queryKey: instanceKey });
      void queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
      toast({ title: 'AI agents turned on', tone: 'success' });
    },
    onError: (error) =>
      toast({ title: 'Could not turn them on', description: errorText(error), tone: 'danger' }),
  });
  return (
    <Button variant="primary" size="sm" loading={turnOn.isPending} onClick={() => turnOn.mutate()}>
      Turn on
    </Button>
  );
}

/** One app per row, each with its one action: a button that installs, or a value to copy. */
function ConnectAgentDialog({ open, onOpenChange }: { open: boolean; onOpenChange(open: boolean): void }) {
  const origin = useOrigin();
  const url = `${origin}/mcp`;
  return (
    <DialogPanel open={open} onOpenChange={onOpenChange} width={520} aria-describedby={undefined}>
      <SheetHeader title="Connect AI agent" />
      <div className={styles.body}>
        <ul className={styles.clients}>
          <li className={styles.client}>
            <span className={styles.clientMark} aria-hidden>
              <CursorMark />
            </span>
            <span className={styles.clientName}>Cursor</span>
            <Button asChild size="sm">
              <a href={cursorInstallLink(url)}>Add to Cursor</a>
            </Button>
          </li>
          <li className={styles.client}>
            <span className={styles.clientMark} aria-hidden>
              <VSCodeMark />
            </span>
            <span className={styles.clientName}>VS Code</span>
            <Button asChild size="sm">
              <a href={vscodeInstallLink(url)}>Add to VS Code</a>
            </Button>
          </li>
          <li className={styles.client}>
            <span className={styles.clientMark} aria-hidden>
              <ClaudeMark />
            </span>
            <span className={styles.clientName}>Claude Code</span>
            <div className={styles.clientWide}>
              <CopyValue value={claudeCodeCommand(url)} copyLabel="Copy command" copied="Command copied" />
              <p className={styles.note}>
                Then type <Kbd>/mcp</Kbd> in Claude Code and sign in.
              </p>
            </div>
          </li>
          <li className={styles.client}>
            <span className={styles.clientMarks} aria-hidden>
              <span className={styles.clientMark}>
                <ClaudeMark />
              </span>
              <span className={styles.clientMark}>
                <OpenAIMark />
              </span>
            </span>
            <span className={styles.clientName}>Claude and ChatGPT</span>
            <div className={styles.clientWide}>
              <CopyValue value={url} copyLabel="Copy URL" copied="URL copied" />
              <p className={styles.note}>
                Add it as a custom connector in Claude under Customize, Connectors, or as a custom MCP server
                in ChatGPT under Plugins.
              </p>
            </div>
          </li>
        </ul>
      </div>
    </DialogPanel>
  );
}
