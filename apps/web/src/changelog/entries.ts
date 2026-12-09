/**
 * What changed, for people using Darkbeacon (the update prompt links here). Newest first; one
 * entry per release, each item a sentence about something people can see or do.
 */
export interface ChangelogEntry {
  version: string;
  /** ISO date of the release. */
  date: string;
  title: string;
  groups: Array<{ name: string; items: string[] }>;
}

export const CHANGELOG: readonly ChangelogEntry[] = [
  {
    version: '0.4.0',
    date: '2026-12-09',
    title: 'A calmer look, pings in fewer clicks and a live route',
    groups: [
      {
        name: 'Look',
        items: [
          'A dark theme in black and pure greys, and a light theme in white and pure greys.',
          'Quieter borders, labels and Home tag, and pressed buttons that change only their background.',
          'One look everywhere: real buttons, one input size and the back button at the top left.',
          'Our own tooltips on the map, and only one popup open at a time.',
          'Notices and action results show as toasts, and a new version loads with one click on Reload.',
        ],
      },
      {
        name: 'Pings',
        items: [
          'Number keys 1 to 9 pick a preset, then you pick the system on the map; Esc cancels.',
          'A simpler composer: Strategic and Peacetime as two cards, the FC from the map’s FCs or typed in, and the text editable before sending.',
          'Customize a preset under its card, then Save preset or Save as new preset.',
          'One ping card on the map and in the bell, and Acknowledge hides it on all your devices.',
          'The FC starts as your main, with portraits, and Formup follows the picked system.',
          'Ping stands out in System info and at the top of the system menu.',
          'Pasting a d-scan with ships offers a ping.',
        ],
      },
      {
        name: 'Map',
        items: [
          'Paste anything on the map: probe scanner results, d-scans, timers and fits go where they belong, with no Paste buttons.',
          'A new connection links when you let go anywhere on a system, and its dots are larger and easier to grab.',
          'The map name in the top bar opens a switcher that searches your maps.',
          'System info shows the essentials, the rest under More, and its action buttons in a band at the bottom.',
          'Places are written one way everywhere, such as Whatever Bay (Home) or J164751 (WH1 > WH2).',
          'Site checks are part of the map: one line per check, managed from the map’s right-click menu and shown as a Sites tag on systems.',
          'Notify when EOL is set per connection, from its right-click menu.',
          'Plan a roll in one simple dialog, and mark a connection as Rolling.',
          'Local and On the map list online pilots one per line with portrait and ship, offline pilots behind a button, and Local starts closed.',
          'Hide a widget from its title bar, and reach Widgets from the map’s right-click menu.',
          'An import from Wanderer never changes or removes what it did not create, and reverting a removed system brings its connections back.',
          'Standings show at once after a reload or an update, without waiting on EVE.',
        ],
      },
      {
        name: 'Signatures',
        items: [
          'Every signature in one list with one text colour, and the game’s group icons in the scanner’s colours.',
          'Updated and By columns, and the table scrolls sideways with the ID kept in place.',
          'Edit and remove from the row’s menu, and only unlinked wormholes stand out.',
          'Fit heights gives Signatures the free space in its column.',
        ],
      },
      {
        name: 'Jump planner',
        items: [
          'A live route that follows your character through the chain and Thera, and plans again when you leave the route or a hole closes.',
          'Share sends only the destination, so each pilot routes from their own character.',
          'A stop never contradicts itself, its details fold, and the last stop is always the destination.',
        ],
      },
      {
        name: 'Discord',
        items: [
          'Discord settings as one row per channel, added in a few steps, with Another server in the channel list.',
          'Pings post as fields with the FC’s portrait, and kills post the way KillFeed does.',
          'Way home lists the nearest hub within 10 jumps for each exit, marked HS, LS or NS, and posts only when it changes.',
          'Route alerts arrive as a Discord direct message once your Discord account is linked.',
        ],
      },
      {
        name: 'Account and characters',
        items: [
          'Account has your Darkbeacon account card and a Discord card with clear states, and your EVE portrait is your avatar everywhere.',
          'Characters show tickers, location and ship, with Make main and Grant access.',
          'EVE access is granted once per account, and signing in again never narrows it.',
          'One notice when a character needs more access, hidden for 7 days after you close it.',
          'Revoked API keys stay behind Show revoked.',
          'Connect an AI agent from Account: Cursor, VS Code, Claude Code or a URL to copy.',
          'The user menu shows your name and role, with your characters in a submenu.',
        ],
      },
      {
        name: 'Settings',
        items: [
          'Search in map settings.',
          'The Access tab lists roles first and the access rules last, with a filter.',
          'Personal settings left map settings: Your theme on its own, Map view in the layout menu and Tracking from the character bar.',
        ],
      },
      {
        name: 'Phones',
        items: [
          'One bottom sheet for every panel over the map, open or closed, and dragging it down closes it.',
          'Every control is a finger’s size, map text reads as on desktop, and on an iPhone the installed app fills the whole screen.',
        ],
      },
      {
        name: 'Admin',
        items: [
          'Admins open any map read-only from Admin → Maps, and each visit is recorded in the audit.',
          'Audit events in words, with changes that show only what changed.',
        ],
      },
    ],
  },
  {
    version: '0.3.0',
    date: '2026-12-08',
    title: 'Pings, site checks and route alerts',
    groups: [
      {
        name: 'Pings and alerts',
        items: [
          'Pings with presets from the megaphone in the top bar, and strategic pings shown on the map.',
          'Choose who may ping on each map.',
          'Route alerts tell you when the chain opens the way you asked for, such as within 10 jumps of Amarr through high-sec only.',
        ],
      },
      {
        name: 'Map',
        items: [
          'Site checks: say what a pilot looks for and how far, and see how long the way holds.',
          'A system’s kills of the last hour are tagged under it.',
          'Security in the EVE client’s own colours, readable on every pill.',
          'Wanderer’s grid under the map and a calmer palette.',
          'Copy a system’s real name from its menu and from System info.',
          'A menu on every signature row: set it, track its sites or ping about it.',
          'Exits route to the trade hubs over stargates only, as the autopilot flies.',
          'One layout control for views and widgets.',
          'The roll planner weighs strategic cruisers correctly, by their hull and their plates.',
        ],
      },
      {
        name: 'Discord',
        items: [
          'Add the Darkbeacon bot to Discord servers you manage and pick a channel for each kind of post.',
          'Pings post to Discord with mentions per level, and the exits as the way home.',
          'Link your Discord account on instances that sign in with EVE.',
        ],
      },
      {
        name: 'Account and phones',
        items: [
          'One Access page per character: pick the EVE access you want and sign in once.',
          'Wherever access is missing, the Access page is one tap away.',
          'The jump planner keeps your route on every device.',
          'Phones fit the whole chain around home, and pings show right under the top bar.',
        ],
      },
    ],
  },
  {
    version: '0.2.0',
    date: '2026-12-06',
    title: 'Widgets, a planner for every ship and notifications',
    groups: [
      {
        name: 'Map',
        items: [
          'Widget windows over the map in place of the system sidebar, as in Wanderer.',
          'Saved views of the map screen on quick slots 1, 2 and 3, saved again in one click.',
          'Systems sit on a 24 px grid at one width, and the map lays itself out as a tree from home.',
          'Tidy the chain from the canvas menu: what is off the chain is hidden and the rest laid out from home.',
          'Connections drawn as Wanderer draws them, sizes S, M, L and XL, and lifetime and mass in the game’s Show Info words.',
          'Systems tinted by status in the game’s standing colours, and a minimap that follows the view.',
          'New maps start with the Staging, Sites, Hostile, Exit, Home, Farm and Fleet tags and the trade hubs.',
          'Known-space systems a wormhole leads into are tagged Exit.',
          'Ctrl+Z undoes your last changes, and Delete removes the selection in one step.',
          'Copy systems from one map and paste them onto another, with managers choosing who may.',
          'Others’ cursors show with their name while they change something.',
          'Also on lists the other maps that hold a system, read only.',
          'Set destination in one click, for all your characters or one.',
          'A message of the day on a map, shown when you enter.',
          'A saved hole shows a Save mass plate on its connection.',
          'Pinned systems in the top bar with the jumps from each exit, and the ways to Turnur by exit in Routes.',
          'Way-home watches tell you when a way home opens from where you wait.',
          'Thera and Turnur maps for everyone, read only.',
          'System notes in Markdown, and the wormhole types reference from the rail with each hole’s ship size.',
          'Maps stay live where a network blocks WebSockets.',
        ],
      },
      {
        name: 'Signatures and structures',
        items: [
          'A signature editor with leads-to links, multi-select with undo, columns, filters and sorting.',
          'Signatures in the probe scanner’s colours, with wormholes standing out.',
          'Linking a signature can copy its bookmark label and name the system it leads to.',
          'Old signatures go a day after the last paste, and map settings say how long they are kept.',
          'Comments, structures with timers and the history of each system.',
          'Stations and structures of a known-space system on hover and in System info.',
          'Fuel, state and timers of your corporations’ structures, shown to the map’s members.',
          'Structure owners in the colour of your standing towards them.',
          'Paste d-scans and timers anywhere on the map.',
        ],
      },
      {
        name: 'Jump planner',
        items: [
          'Plan a trip for any ship over gates, the map’s holes and Thera or Turnur, or a chain of cyno jumps.',
          'Stops, fuel in ISK, freight quotes and shared routes.',
          'Skills and jump fatigue read from EVE, or set by hand.',
          'Land at NPC stations, Keepstars, Fortizars and the structures your characters may dock at.',
          'Your alliance’s Ansiblex bridges, when you turn them on.',
          'Favourite systems, your notes on systems, a search and a filter on the star map.',
          'Thera and Turnur holes on the star map, and pinned routes.',
          'Only the best routes are offered, with alternatives to choose from.',
        ],
      },
      {
        name: 'Notifications and apps',
        items: [
          'A bell under Help with your maps’ notifications, and Web Push to your devices.',
          'Install Darkbeacon as an app from the rail.',
          'Report a problem and Send feedback from the help menu.',
          'Phones open the map on home, with the widgets in a floating pill.',
        ],
      },
      {
        name: 'Wanderer',
        items: [
          'Import and keep syncing a Wanderer map as a signed-in pilot, without an API key.',
          'A sync brings the wormhole chain only and follows Wanderer’s removals.',
          'Imports bring comments, structures and hubs over.',
          'Cyno, bridge and Ansiblex jumps stay off the chain.',
        ],
      },
      {
        name: 'Your preferences',
        items: ['Large text and Pathfinder themes.'],
      },
      {
        name: 'Running an instance',
        items: [
          'Self-host with a one-line installer next to the published image.',
          'Run several replicas on one Postgres.',
          'Merged maps keep systems of their own, stack chains one under another and honour their sources’ locks.',
          'Optional Google Analytics, only after consent.',
        ],
      },
    ],
  },
  {
    version: '0.1.0',
    date: '2026-10-12',
    title: 'Everything a Wanderer chain needs',
    groups: [
      {
        name: 'Characters and tracking',
        items: [
          'A characters page: where each character is, in what ship, what its EVE sign-in allows, and which maps track it.',
          'Track characters from the map’s top bar or straight from an empty map; your characters sit next to it with their online state.',
          'Follow a character: the map selects and centres its system whenever it jumps.',
          'Pick a main character per map.',
          'On the map: everyone tracked on the map, where they are and in what, searchable by name, corporation, alliance or system.',
          'Character activity: jumps and the systems, connections and signatures each character added.',
          'Local shows corporations and alliances, ship types, docked pilots and links to zKillboard and EveWho, with options for offline pilots, ship names and a compact list.',
          'Holes between two known-space systems (high-sec to low-sec, Turnur, K162s in k-space) are mapped even when only wormhole space is tracked; Jita is left out.',
          'One notice on every page names the characters that need linking again and what they lack.',
          'Wallet balances and assets are asked for only when you choose to allow them.',
          'Tracking waits while Tranquility is down; the top bar shows its status and your connection’s round trip.',
        ],
      },
      {
        name: 'Your preferences',
        items: [
          'My preferences on the account page: export, import and reset everything you set, which follows you between browsers.',
          'Hide and reorder the sections of the system sidebar.',
        ],
      },
      {
        name: 'Map',
        items: [
          'Kills, sovereignty, standings, NPC kills and who flies where, on the nodes and in the sidebar.',
          'A routes panel with hubs, jump bridges, Thera and the way home.',
          'Passages, jump mass and a rolling planner for every connection.',
          'Wanderer-style Labels (WH1, WH2…) and coloured Tags.',
          'A capital jump planner on a map of all known space.',
        ],
      },
      {
        name: 'Running an instance',
        items: [
          'Import maps from Wanderer, export and import maps as files, and a Wanderer-compatible API for existing bots.',
          'Access rules where a corporation or alliance block wins, an admin view of every map and character, and invites.',
          'Built-in backups with restore, OpenTelemetry, and anonymous usage reports you can switch off.',
        ],
      },
    ],
  },
];
