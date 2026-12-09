import { describe, expect, it } from 'vitest';
import { claudeCodeCommand, cursorInstallLink, vscodeInstallLink } from './AgentsCard';

const URL_ = 'https://map.example.com/mcp';

describe('connect an AI agent', () => {
  it('builds the Cursor install link: name, then the mcp.json entry as base64 JSON', () => {
    const link = new URL(cursorInstallLink(URL_));
    expect(link.protocol).toBe('cursor:');
    expect(`${link.host}${link.pathname}`).toBe('anysphere.cursor-deeplink/mcp/install');
    expect(link.searchParams.get('name')).toBe('darkbeacon');
    expect(JSON.parse(atob(link.searchParams.get('config') ?? ''))).toEqual({ url: URL_ });
  });

  it('builds the VS Code install link: name, type and URL as URL-encoded JSON', () => {
    const link = vscodeInstallLink(URL_);
    expect(link.startsWith('vscode:mcp/install?')).toBe(true);
    expect(JSON.parse(decodeURIComponent(link.slice('vscode:mcp/install?'.length)))).toEqual({
      name: 'darkbeacon',
      type: 'http',
      url: URL_,
    });
  });

  it('gives Claude Code one command', () => {
    expect(claudeCodeCommand(URL_)).toBe(`claude mcp add --transport http darkbeacon ${URL_}`);
  });
});
