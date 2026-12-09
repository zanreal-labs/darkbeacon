import type { MenuItem } from '../../components/ContextMenu';
import type { SlotEntry } from '../../plugins/registry';
import type { SiteChecksState } from '../checks/useSiteChecks';
import { pluginWidgetId, SYSTEM_WIDGETS } from './layout';
import type { MotdState } from './MotdWidget';
import type { WidgetsController } from './useWidgetsLayout';

/** One widget's switch: on or off, as the layout menu and the map's menu show it. */
export interface WidgetSwitch {
  kind: 'switch';
  id: string;
  title: string;
  checked: boolean;
  /** Off while all the windows are hidden for a moment ("Show widgets" off). */
  disabled: boolean;
  set(on: boolean): void;
}

/** For the map's managers while it has no message of the day: a way to write one. */
export interface WidgetWrite {
  kind: 'write';
  id: 'motd';
  title: string;
  run(): void;
}

export interface WidgetSwitches {
  /** "Show widgets": all the windows shown, or all hidden for a moment. */
  shown: boolean;
  setShown(on: boolean): void;
  /** In the order the windows stand: the map's own first, then the system's, then plugins'. */
  items: ReadonlyArray<WidgetSwitch | WidgetWrite>;
  /** What hides one widget the way its switch does; none when it has no switch. */
  hider(id: string): (() => void) | undefined;
}

/**
 * Every widget's switch, once, for every menu that shows them (the top bar's layout menu, the map's
 * right-click menu, a window's own menu): the message of the day while the map has one (off hides
 * it until it changes), the viewer's site checks, the system widgets and the plugins' widgets.
 */
export function widgetSwitches({
  controller,
  plugins,
  shown,
  onShownChange,
  motd,
  checks,
}: {
  controller: WidgetsController;
  plugins: readonly SlotEntry<'widget'>[];
  shown: boolean;
  onShownChange(shown: boolean): void;
  motd?: MotdState;
  checks?: Pick<SiteChecksState, 'hidden' | 'hide' | 'show'>;
}): WidgetSwitches {
  const items: Array<WidgetSwitch | WidgetWrite> = [];
  if (motd?.text)
    items.push({
      kind: 'switch',
      id: 'motd',
      title: 'Message of the day',
      checked: !motd.hidden,
      disabled: !shown,
      set: (on) => (on ? motd.show() : motd.hide()),
    });
  else if (motd?.canEdit)
    items.push({
      kind: 'write',
      id: 'motd',
      title: 'Write a message of the day',
      run: () => {
        onShownChange(true);
        motd.edit();
      },
    });
  if (checks)
    items.push({
      kind: 'switch',
      id: 'checks',
      title: 'Site checks',
      checked: !checks.hidden,
      disabled: !shown,
      set: (on) => (on ? checks.show() : checks.hide()),
    });
  for (const { id, title } of [
    ...SYSTEM_WIDGETS.map((w) => ({ id: w.id as string, title: w.title as string })),
    ...plugins.map((p) => ({ id: pluginWidgetId(p), title: p.title })),
  ])
    items.push({
      kind: 'switch',
      id,
      title,
      checked: controller.isVisible(id),
      disabled: !shown,
      set: (on) => controller.setShown(id, on),
    });
  return {
    shown,
    setShown: onShownChange,
    items,
    hider: (id) => {
      const item = items.find((i): i is WidgetSwitch => i.kind === 'switch' && i.id === id);
      return item && (() => item.set(false));
    },
  };
}

/** Puts the focus in the message of the day's text field once the menu that opened it is gone. */
export function focusMotdEditor(): void {
  requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-widget="motd"] textarea')?.focus());
}

/**
 * The same switches as the right-click menu's items (the map's "Widgets" submenu): "Show widgets",
 * then every widget, as the layout menu lists them.
 */
export function widgetMenuItems(switches: WidgetSwitches): MenuItem[] {
  return [
    {
      kind: 'check',
      label: 'Show widgets',
      checked: switches.shown,
      onSelect: () => switches.setShown(!switches.shown),
    },
    { kind: 'separator' },
    ...switches.items.map((item): MenuItem =>
      item.kind === 'write'
        ? {
            kind: 'action',
            label: item.title,
            onSelect: () => {
              item.run();
              focusMotdEditor();
            },
          }
        : {
            kind: 'check',
            label: item.title,
            checked: item.checked,
            disabled: item.disabled,
            onSelect: () => item.set(!item.checked),
          },
    ),
  ];
}
