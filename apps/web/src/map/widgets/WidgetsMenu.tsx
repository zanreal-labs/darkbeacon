'use client';

import { useRef, type ReactNode } from 'react';
import { Eye, FoldVertical, Layers, LayoutGrid, RotateCcw, Save } from 'lucide-react';
import {
  IconButton,
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from '../../ui';
import type { WidgetsController } from './useWidgetsLayout';
import type { WidgetSwitches } from './widgetSwitches';

/**
 * The top bar's layout menu: the quick views as rows (the one on screen ticked, its slot on the
 * right), then Views (all of them, save the screen as one, the map's defaults), Widgets (Show
 * widgets, then a switch per widget in the order the windows stand, the same switches as the map's
 * right-click menu) and Map view (how this browser draws the canvas), and last the layout's own
 * actions: fit the heights, reset.
 */
export function WidgetsMenu({
  controller,
  switches,
  save,
  viewMenu,
  onMapView,
  className,
}: {
  controller: WidgetsController;
  /** Every widget's switch and "Show widgets" (`widgetSwitches`). */
  switches: WidgetSwitches;
  /**
   * Keeps the widgets as they are now in the view in use (quick slot 1, 2 or 3): right where the
   * widgets are changed, without going through the Views menu.
   */
  save?: { view: string; changed: boolean; onSave(): void };
  /**
   * The map's saved views (`useViewMenu`): the quick views on top, the rest in the Views submenu.
   */
  viewMenu?: {
    quick: ReactNode;
    manage: ReactNode;
    active: { slot: number; name: string; modified: boolean } | null;
  };
  /** Opens Map view: the canvas settings of this browser. */
  onMapView?(): void;
  className?: string;
}) {
  const keepOpen = (e: Event) => e.preventDefault();
  // Writing a message of the day: the focus goes to its text field, not back to the menu's button.
  const writing = useRef(false);
  return (
    <Menu>
      <MenuTrigger asChild>
        <IconButton
          variant="secondary"
          className={className}
          label={
            viewMenu
              ? `Widgets and views${viewMenu.active ? `: ${viewMenu.active.name}` : ''}${save?.changed ? ', changed' : ''}`
              : save?.changed
                ? `Widgets: unsaved changes to ${save.view}`
                : 'Widgets'
          }
          data-off={switches.shown ? undefined : true}
          data-changed={save?.changed || undefined}
          icon={<LayoutGrid />}
        />
      </MenuTrigger>
      <MenuContent
        align="end"
        onCloseAutoFocus={(e) => {
          if (!writing.current) return;
          writing.current = false;
          e.preventDefault();
          document.querySelector<HTMLElement>('[data-widget="motd"] textarea')?.focus();
        }}
      >
        {viewMenu
          ? viewMenu.quick
          : save?.changed && (
              <MenuItem icon={<Save />} onSelect={save.onSave}>
                Save
              </MenuItem>
            )}
        {(viewMenu || save?.changed) && <MenuSeparator />}
        {viewMenu && (
          <MenuSub>
            <MenuSubTrigger icon={<Layers />}>Views</MenuSubTrigger>
            <MenuSubContent>{viewMenu.manage}</MenuSubContent>
          </MenuSub>
        )}
        <MenuSub>
          <MenuSubTrigger icon={<LayoutGrid />}>Widgets</MenuSubTrigger>
          <MenuSubContent>
            <MenuCheckboxItem
              checked={switches.shown}
              onCheckedChange={(on) => switches.setShown(on === true)}
              onSelect={keepOpen}
            >
              Show widgets
            </MenuCheckboxItem>
            <MenuSeparator />
            {switches.items.map((item) =>
              item.kind === 'write' ? (
                <MenuItem
                  key={item.id}
                  onSelect={() => {
                    writing.current = true;
                    item.run();
                  }}
                >
                  {item.title}
                </MenuItem>
              ) : (
                <MenuCheckboxItem
                  key={item.id}
                  checked={item.checked}
                  disabled={item.disabled}
                  onCheckedChange={(on) => item.set(on === true)}
                  onSelect={keepOpen}
                >
                  {item.title}
                </MenuCheckboxItem>
              ),
            )}
          </MenuSubContent>
        </MenuSub>
        {onMapView && (
          <MenuItem icon={<Eye />} onSelect={onMapView}>
            Map view
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem icon={<FoldVertical />} onSelect={() => controller.fit()}>
          Fit heights to content
        </MenuItem>
        <MenuItem
          icon={<RotateCcw />}
          onSelect={() => {
            controller.reset();
            switches.setShown(true);
          }}
        >
          Reset layout
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
