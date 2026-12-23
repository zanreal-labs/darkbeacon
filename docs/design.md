# Design

How Darkbeacon should look and behave. `docs/SPEC.md` is the engineering contract and `docs/decisions.md`
the log of choices; this file is about the people using it. The UI parts live in `apps/web/src/ui` (one
barrel, `../ui`) and all of them are on the component gallery at `/dev/components` (development and demo
instances), light and dark side by side.

## Who and when

The map is used during combat, on a second screen, next to the game. Someone glances at it between
locking targets and calling jumps. Everything follows from that:

- **Glanceable.** The answer to "can we still get out, and where to?" must be readable in a second: big
  names, classes as players write them ("C3", "HS", "Thera"), mass and time as words and colours that
  mean the same everywhere (critical, EOL, reduced), jumps as a number.
- **Low friction.** One click or one key for what people do under pressure (mark EOL or critical, set a
  destination, paste signatures). No confirmation dialogs for things that can be undone.
- **No raw ids.** People see system names, signature ids as the game shows them (`ABC-123`) and character
  names, never database or EVE ids. Pickers search; they never ask for a number.
- **Nothing half-built.** A section either works or is not shown. No placeholders, no "coming soon".
- **English copy**, short and plain.
- Works at 1440x900 and 390x844, in light, dark and high contrast.

## Principles

- **Glanceable.** The answer first, in words: "Posting", "Failing", "Opens first for you". Status
  is a badge with a word and a colour, never a colour alone.
- **Low friction.** One obvious next step per screen. Defaults that work; settings that apply as
  soon as they are flipped when nothing can go wrong (switches), a Save button when several fields
  belong together.
- **No raw ids.** People pick characters, corporations, alliances, accounts, Discord servers, roles
  and channels by name (search pickers and lists). Ids never show, not even as a fallback: an
  unknown subject reads "A corporation ESI does not know". Map addresses (`/m/home-chain`) are the
  only identifiers people type.
- **No placeholder sections.** A card is there because it does something now. If a feature needs
  setup first (a bot, a plugin), the card says what to do and links there.
- **English, plain.** Sentences, not labels with colons. Buttons say what they do ("Connect bot",
  "Sign out everywhere"). No action label ends with an ellipsis, even when a dialog or a
  confirmation follows; an ellipsis only means something is under way ("Saving…") or text was
  cut.
- **Shortcuts are key chips.** A shortcut is never text in parentheses ("Ping (A)"): the label,
  then its keys as `Kbd` chips (`KbdGroup`, ui/Badge.tsx), in tooltips (`shortcut` on `Tooltip`
  and `IconButton`, also `aria-keyshortcuts`) and menus alike. Mouse gestures ("Double-click")
  stay text, and menus hide both on touch screens.

## Layout

- Pages are a column (`Page`, 760 px for one-topic pages, 880 px for settings) with a
  `PageHeader` (title, one line of description, at most one action) and cards stacked 16 px apart
  (`Stack`).
- Settings with several topics use tabs under the header; the open tab is in `?tab=`.
- Settings of a map are a dialog over the map (`DialogSheet`): sections as vertical tabs on the left,
  the open one scrolling on the right, its form's buttons in a footer that stays in view; the open
  section is in `?settings=`.
- Phones: 16 px side gutter, everything in one column, no sideways scrolling.

## Cards

One anatomy everywhere:

1. **Header** (`CardHeader`): title, one line of description, optional actions on the right (one
   button, a switch or a menu).
2. **Body** (`CardBody`): 16 px padding on every side; `flush` for edge-to-edge lists (`Rows`).
3. **Footer** (`CardFooter`), only for actions: right-aligned, under a 1 px divider, on the
   card's own surface. There is no second surface colour in a card (no darker footer band, no
   tinted boxes inside; inner boxes use a border only).

A card holds one form at most. Its footer carries that form's buttons; status text goes on the
left of the footer (`margin-right: auto`), muted.

## Buttons

- **Primary** (`variant="primary"`): the one main action of a card, at most one per card and one
  per dialog. The page header's action may be primary when the page has no form ("New map").
- **Secondary** (default): everything else that does something.
- **Ghost**: Cancel and Discard, and toolbar buttons.
- **Danger** (`variant="danger"`): destructive actions (delete the map, sign out everywhere). A
  danger button never acts at once: it opens a `ConfirmDialog`, whose confirm button is danger
  too ("Sign out everywhere").
- **Never a bare red text button** (no red ghost buttons). Remove buttons in lists are neutral icon
  buttons (`Trash2`) that open a `ConfirmDialog` with a danger confirm.
- Heights: 32 px (`md`, default), 26 px (`sm`) inside rows and card headers, 40 px (`lg`) only on
  the sign-in page. Icons are lucide, 16 px (14 px in `sm`).
- Icons: the same icon for the same action everywhere: `Plus` add, `Trash2` remove, `Settings`
  settings, `Star` default map, `Send` test, `LogOut` sign out, `ArrowUpRight` leaves the page.

## Lists and rows

`Rows` and `Row` inside a `flush` card body: leading picture or icon (32 or 36 px), a title line
with badges, a muted meta line, actions on the right. Pictures: Discord avatars and EVE portraits
are round, corporation and alliance logos and Discord server icons rounded squares.

## Forms

- `Field` wraps every control: label above, one line of hint below, the error replacing the hint.
- Pickers: `SearchPicker` for names (debounced search, arrows and Enter, the choice shown as a chip
  with a clear button); `Select` for short known lists (roles, servers, channels); `ChoiceGroup`
  for two to four options that need a sentence each.
- Destructive confirmations say what is lost and for whom, in one sentence.

## Feedback

- Toasts for things that happened (saved, posted, failed), with the server's message on failure.
- `Callout` for states that last (not set up, failing, demo mode): tone and a title that is the
  answer ("Posting failed 5 min ago").
- `EmptyState` says what is missing and the next step, with that step's button.
- Loading: skeletons the size of what is coming; spinners only inside buttons and pickers.

## Colour

Only theme tokens (`--dbk-*`). Map states keep their meaning everywhere, Discord embeds included:
accent for selection (in Discord, connections take a mid grey of their own that reads on its dark
and light themes), `security-high` green for ways out to known space,
`edge-time-eol` purple for end of life, `edge-mass-critical` and `status-hostile` red for critical
and danger, `status-warning` amber for pings and stars, `status-friendly` green for arrivals.

The palette is calm: the map sits on a second screen for hours, so the chrome and every signal
colour is a muted reading of its hue (accent a muted teal, effects, statuses and connection states
desaturated), and the states stay apart by hue, not by loudness (a test checks the connection
states differ). Both themes are Vercel's (Geist): white or black and pure greys with no hue, and a
neutral accent, near-black in the light and light grey in the dark (`DARK_ACCENTS` in theme-sdk
holds a muted blue and teal for the dark); the dark takes Geist's text steps for danger, warning
and success. Calmer or louder is a token change, never a component's.

System security is the exception: it is the EVE client's own scale (`security-1-0` ...
`security-0-0`: blue at 1.0, cyan, green, yellow, orange, red, and the bordeaux of 0.1 and 0.0 and
below; sources in theme-sdk's `security.ts`), the same in every theme, wherever a system's security
is coloured (node and System info pills, check results, route squares and their tooltips, the jump
planner). The text on a pill is the dark pill text or white, whichever reads, at 5:1 or more on
every level (tested; 4.5:1 is the floor and phones show the fills brighter): for that 1.0 and 0.3
are a shade darker than the client, hue kept (`security.ts` says by how much). The HS/LS/NS text
(`security-high`, `-low`, `-null`) is the client's 0.8, 0.4 and 0.0 where they read as text, else
the same hue lighter or darker. The client has no colours for wormhole classes (wormholes read
-1.0 in the bordeaux), so class pills keep `pill-wormhole` and `pill-special`. The scan states in
Signatures keep only `signal-strength` of their saturation (light 75 %, dark 60 %, high contrast
100 %).

## The map

### Opening view

- The map opens at one fixed zoom, `DEFAULT_ZOOM` = 0.9 (`apps/web/src/map/mapType.ts`). Canvas type
  sizes are chosen with it: system names 15 px (13.5 px on screen), the security and class pill
  15.6 px (14 px), annotations 13 px (11.7 px), the size letter on a connection 12.5 px (11.25 px). A
  test keeps the products at or above 13 / 14 / 11.5 / 11 px. Phones write the canvas exactly as
  desktops do (no text scale of their own) and open fitted to the chain no further out than 0.81
  (`PHONE_MIN_ZOOM`), where the products stay at or above 12 / 12.5 / 10.5 / 10 px.
- It centres on, in order: the viewer's last view of this map (kept on the server per account), the
  viewer's own character, the home system, the system changed last. It never fits the whole chain
  on open, because chains can be huge.
- `F` fits the whole chain (never below zoom 0.5), `C` centres on me, `L` shows the legend. The
  same actions are buttons in the bottom-left toolbar.
- Under the systems, Wanderer's grid: 1 px dots every 12 map pixels (half the 24 px snap step, about
  as dense as Wanderer's 15 px) in `color-canvas-grid`, or lines every snap step; the canvas
  settings switch dots, lines or nothing.

### System node

- A node is as wide as its own content, as in Wanderer: never narrower than the theme's
  `node-min-width` (200 px) and never wider than 1.6 times it (320 px), where a long custom name is
  cut with an ellipsis and statics that do not fit are left out whole (all are in the tooltip). The
  region never widens a node. Both rows have a fixed height, so every node is 70 px tall.
- Surface: one neutral hairline frame (`node-border-width`, 1 px) and a background the status tints
  gently, as Wanderer does: `node-tint` of the status colour at the right edge fading to half of it
  towards the pill (light 16 %, dark 22 %, high contrast 30 %). Home blue, friendly green, empty a
  faint grey, occupied brown, warning amber, hostile red, target purple; unknown keeps the plain
  background. An unmarked system in space held by someone the viewer has a standing towards takes
  the game's own colour of that standing, never a status: +10 (and one's own alliance or
  corporation) dark blue, +5 light blue, -5 orange, -10 red; a neutral holder leaves it plain. The
  standing tint is stronger (`node-tint-standing`: light 23 %, dark and high contrast 40 %) so the
  dark game colours stay apart as washes (tested). A status someone set, friendly included, wins.
  Secondary text in the node sits a quarter of the way from muted to the node text, so it reads on
  every tint (tested).
- Selection never adds a frame: the selected node (every one of a multi-selection) gets a slightly
  lifted background and a short accent line inside its left edge. Hover lifts the background less
  and adds nothing.
- Row 1: a solid, fixed-width designation pill first, the class (`C1`-`C6`, `Thera`, `C13`, Drifter
  and Pochven names) or the security (`0.8`, `0.4`, `-0.4`, `-1.0`) in its EVE colour as the pill's
  background with bold monospace text (dark, or white on the client's blue and reds), 14 px on
  screen at the opening zoom; then the name (15 px semibold) and, for a wormhole with
  an effect, a 9 px square in the effect's colour (`effect-*` tokens; its name is in the tooltip).
- Row 2: the statics as plain text, the hole type in the normal text colour (white in dark themes)
  and monospace, the destination (`HS`, `LS`, `NS`, `C1`-`C6`) in its colour right after it:
  `D845 HS`. No chips, no borders. Known space without a custom name shows its region there instead
  (Pochven: the constellation), muted. The bottom-right corner holds the lock. Last on the row: the
  pilot count, in the accent colour when I am there, in a slot as wide as a two-digit count, there
  only while the count is, so the node does not change width with every update. The lock, notes,
  hub and shared marks and the pilot count take `node-icon`: between the name and secondary text,
  at least 6:1 on every tint and always under the name (tested; thin strokes need more than text).
- A new kill rings the node once, softly (no badge that stays; none with reduced motion).
- The same corner marks notes (a speech bubble) and route hubs (a pin, the map's or mine); hovering
  the pilot count lists the pilots and their ships, mine first.
- Nothing else on the node: notes and the rest are in the tooltip and the side panel.
- Above the node, left-aligned with its left edge, in this order: the system's Labels (`WH1`), its
  custom label (`bait`), the bookmark code (`ABC-123`, mono, a click copies it) and its Tags. They
  never widen the node, and they read loudest first: the Home tag filled in `node-home`, the home
  teal, deeper with white text in light themes and lighter with near-black text in dark ones (7:1
  and up, tested), the map's anchor; the Labels (`WH1`) inverted, node text
  as the fill; the bookmark code the node's dark chip with its outline, in monospace, so it never
  reads as a Label; the custom label in a neutral frame; then the
  descriptive Tags (`Exit`, `Sites`, `Staging`) quiet: a hairline frame, secondary text, 13 px, and a
  dot of the tag's colour. System info's chips are the same, the Home tag filled there too, at the
  widget's size.
- Below the node, on the right: who holds the system, a chip like the others: the alliance ticker
  `[CONDI]` in monospace, the chip filled with the exact game colour of the viewer's standing
  towards it in white text (plain when neutral), or the faction's short name in NPC null-sec
  (`Sansha`); never in
  wormholes, high- or low-sec. Full names are in its tooltip.
- Below an exit system, left-aligned: the nearest hub and its jumps (`Jita 4j`), followed by a small
  square in the colour of the space the whole route runs through (high-sec green, low-sec orange,
  null-sec red) only when it runs through one kind of space; a mixed route shows no square. The
  numbers come from the routing API (`exits` in the map snapshot and `routes.exits_changed`).
- First in that row, on any system: the kills of the last hour, a tag filled in `node-kills` (orange,
  white text in light, near-black in dark, 4.5:1 and up and 3:1 against the canvas, tested) with a
  skull and the count, only while the count is above zero. It is an alert, so it may stand out.
  Hovering says the count split into ships and pods when the source split them ("3 kills in the
  last hour: 2 ships, 1 pod") and lists the killmails. With a kill tag or pinned systems in the row,
  the holder follows the row instead of standing on the right.

### Connections

Every connection is Wanderer's thin two-layer line (6 px at 100 %), a smooth curve from the middle
of one card's side to the middle of the other's (left and right, or top and bottom when the cards
are above each other), so state reads from colour alone (`edgeStyle.ts`):

| Property | Channel                  | States                                                                       |
| -------- | ------------------------ | ---------------------------------------------------------------------------- |
| Time     | outer layer colour       | normal blue-grey, EOL purple, under an hour left pink (both 2 px wider)      |
| Mass     | inner core colour        | fresh dark, reduced amber, critical red                                      |
| Danger   | red border beyond it     | dangerous                                                                    |
| Size     | a letter at the midpoint | the game's sizes: `S`, `M`, `XL`; large (`L`) shows nothing. Never the width |
| Bubble   | a dashed ring at the end | around the end at the bubbled system, half under its card                    |
| Type     | colour and pattern       | gates green around the dark core; Ansiblex bridges dotted lime               |

The size letter is the only text ever drawn on a connection. Everything else (type, time left, mass
left, saved mass, who changed it) is in the hover card and the Connections panel. The legend draws
its samples with the edge's own `EdgeShape`, and a test checks that every state looks different.

### Bookmark labels

The small mono tag above a system: by default the signature of the wormhole that leads into it from
its parent (`ABC-123`); a click copies it. Templates mix text with `{sig} {sig3} {chainIndex}
{destClass} {type} {size} {mass} {eol} {tempName}`; managers set the map default, everyone may pick
their own (Map settings → Bookmark labels, or the bookmark button on the map); `{labels}` adds the
system's Labels and custom label. A temporary name wins
unless the template places `{tempName}` itself. The chain is walked from the home system;
`{chainIndex}` is the depth and the order among siblings (`1a`, `1b`, `2a`).

### Around the map

- Map settings open as a sheet from the right, from an icon in the left rail; the map stays live behind it.
  There is no settings button on the canvas, and no settings screen replaces the map.
- The selected system has one sidebar, docked to the right edge under the top bar (380 px, resized
  by dragging its left edge, width remembered) and hidden while nothing is selected; the close
  button clears the selection, a toggle in the top bar hides it and keeps the selection. No tabs:
  it shows everything at once, stacked: the system's header (always in view), System, Signatures,
  Activity, Kills, Local and plugin widgets. Each section has a compact header (title, count, at most one action)
  and folds; folded sections stay folded. Phones get the same content in a bottom sheet with a
  handle, open or closed and nothing between: a drag or flick down closes it.
- The header carries what is needed at a glance: the designation pill (the node's), the name and
  custom name, region › constellation, the kind of space ("Class 3 wormhole", "High-sec 0.82"),
  the effect (its summary on hover) and the statics as plain text (`D845 HS`) and the lock. The
  System section edits status, Labels with the custom label (one row), Tags, names and notes in
  place (saved on Enter or
  leaving the field) and links out to zKillboard, Dotlan and Anoikis; Set destination is its
  action.
- Edit system (double-click, the context menu's Edit, System info's pencil) is one calm form, titles
  above controls, in this order: names (custom and temporary side by side), status (one select whose
  list says what each status means), Labels as toggle chips with the custom label field under them and
  a preview of the chips above the node in map order, Tags as toggle chips, notes (Markdown), and the
  lock for managers. A chip that is on is filled (Labels inverted as on the map, Tags in their colour)
  with a check; off is a faint outline. Every change saves at once ("Saving…" / "Saved" under the
  title); Escape first puts back unsaved typing, then closes. On phones it fills the screen.
- Under the header's place line, who holds the system with the logo ("Held by Goonswarm Federation
  [CONDI]", "Faction space: Sansha's Nation"; for unclaimed null-sec the region's holder with
  held/total).
- Activity: kills, NPC kills and jumps of the last hour with the last 24 hours as small bars and a
  day total, then "Who flies here": alliances (or corporations without one) from the system's
  killmails over 1 h, 24 h or 7 d, kills and losses, links to zKillboard and EVE Who.
- Kills: the killmails, newest first (ship icon, ship and the victim's ticker, "by [ATK] +3", ISK in
  green, how long ago, a link to zKillboard). Its one action is a menu: this system or every system
  on the map, only wormhole systems, the last 4, 12 or 24 hours, and systems left out of "every
  system"; the choices stay in this browser per map.
- Signatures are a table (id, group, type or name with where a wormhole leads, age), edited in
  place. A toast says "3 new / 1 updated".
- One paste for the map, no Paste buttons: Ctrl+V anywhere outside a text field goes where the
  clipboard belongs (`classifyPaste`, the most specific shape first). A fit (`[Ship, Name]`) goes
  to the fit field of a dialog open now; probe scanner rows to the selected system's signatures;
  a structure's timer and a d-scan's Upwell structures to its structures; a d-scan's ships open
  the ping composer about the system with them in a few words ("3 Sabre, 2 Loki"), sent with one
  click and Undo. Anything else says "Nothing to paste". Empty states say <kbd>Ctrl</kbd>
  <kbd>V</kbd>; phones keep the paste field, the only way to paste on touch.
- A signature row has the map's context menu (`ContextMenu`, the system menu's look): right click,
  a long press on touch (half a second held still; a move scrolls the list), or the menu key or
  Shift+F10 on the selected row. Titled with the id and what it is, it sets what the editor sets,
  a pick each: Group ▸ (unknown, wormhole and the five site groups), then for a site Site ▸ (the
  names of that group seen on the map, those in systems of this class first, or one typed), for a
  wormhole Type ▸ (the class's statics, Wandering ▸, not known), Leads to ▸ (the connections it
  fits, Unlink), End of life and Mass stability ▸. Then "Track <Gas> within 3 jumps" and, with a
  site name, "Track <name> within 3 jumps": one Site check each, or "Tracked: …" with its jumps,
  which opens the Site checks. Then "Ping" (the composer's custom message,
  "ABC-123 in J014348" and what it is, about that system), Copy ID, Edit and Remove, undone from
  the removal bar like Delete. The app has no static list of site names, so the names come from
  the map's own scans.
- Local lists the tracked characters in the system (portrait, name, ship), yours first and
  highlighted; tracking your characters is the section's action. It is off until a pilot turns it
  on in the layout menu (the defaults are System info, Signatures, Routes and Kills): who is on the
  map is the top bar's "On the map".
- The top bar holds the search and pinned systems on the left, and the map's own controls at its
  right end: the megaphone, then "On the map" (everyone tracked here, the online ones counted on
  it, the list in a popover; members only), on desktops the quick views 1, 2, 3, and one layout
  control. On phones the search's placeholder is "Search", which fits. Every
  one of them is the same button (`IconButton` secondary, `toolButton`): one size, radius, border,
  icon size and the same hover, open and pressed states; the view on screen is the pressed quick
  view, never a badge. The layout menu puts a saved view on the screen (quick slots 1, 2, 3 as
  tiles, All views ▸, Save the screen as a view) and switches single widgets below; on phones it
  is the only place of the views. My characters and everyone tracked on the map are also in the
  avatar menu's "Characters on this map". On phones every bar button is 44 px and the theme switch is in
  the avatar menu.
- Popovers and menus close on Escape and on any press or tap outside, the map included.
- Context menus are short lists (at most about eight items, one line each with an icon and a key
  hint) with submenus for choices (`Status ▸`, `Labels ▸`, `Tags ▸`, `Mass ▸`, `Time ▸`...), never settings
  panels with chips or switches.
- Copy system name: the system's real name (`J123456`, never a custom name), for the game's search,
  chat or a bookmark. It is the system menu's own item, an icon button in System info's title bar
  and on every site check result; the buttons say "Copied" beside themselves for a moment, the menu
  with a toast. Links ▸ Copy name copies the name the map shows, and is there only when that is
  another name. The Clipboard API where the page may use it, else a hidden text field.
- Other people's arrow cursors show only while they change something (move or link systems, edit,
  paste a scan), with their name and what they do (`moving`, `editing J014348`) in their colour and
  what they change outlined; they fade 2.5 s after. Moving the mouse or selecting shows nothing. The
  top bar says `Live` with its dot, the round trip (`132 ms`) in its tooltip; how many are on the
  map is the "On the map" button. No avatar circles for presence.

### Alerting the map

One action tells everyone on the map: the top bar's megaphone (A on the map), the bell's "Ping"
(a large button at the bottom of the bell, filled like the megaphone: the `inverse` button) and a
system's or a signature's "Ping" all open the same sheet, titled "Ping": from the right on wider
screens, a bottom sheet on phones (`DialogPanel`). Its steps stay inside it, each with its title,
Back where there is a way back, and Close; Escape and a press outside close it, and the focus goes
back to what opened it (the bell's button for the bell, the system for its menu).

- As few clicks as can be. A preset goes out on its tap: megaphone, preset (2 clicks). A preset
  that needs a system uses the one selected on the map (or the one whose menu asked: "Ping" in
  the context menu or System info, then the preset, 2 clicks from the menu);
  with none, the dialog steps aside for a slim bar "Click a system on the map" with a small
  search ("or search", the top bar's system search, picking only, never adding, so a system off
  the map can be pinged too; on phones on a row of its own with its results above the keyboard)
  and Cancel (the map pans and zooms, nothing else on it answers, a system under the pointer is
  outlined) and the click on a system or a result sends it (3 clicks). Escape or Cancel goes back to the presets. A strategic
  preset goes in one click too. A signature's "Ping" opens the same dialog
  on Custom message, written and about its system: Enter sends it (2 clicks from the menu).
- Keys: A opens it, then 1 to 9 pick the rows in order (Custom message is the number after the
  last preset) exactly as a tap would, so A, 1 and a click on a system send a ping. Never while
  typing in a field.
- Sent, the dialog closes. A peacetime ping is said in a toast for 5 seconds with Undo ("Ping
  sent: <title>"); a strategic one has no toast, its card on the map has Undo. Undo takes it back for everyone (the bell, the map);
  only its sender may, for 10 seconds (`PING_UNDO_MS`). Discord does not post it unless it went
  out already; a push already shown on a device stays.
- Its list is one kind of row (a bordered row: its key as a `Kbd` chip, red for a strategic
  preset, a title, a line under it): the map's presets (title, message, a pin when it needs a
  system; a `{system}` not filled in yet reads as a muted "system", never the braces), each with
  "Customize" (a secondary button under its text; a tap on the card itself still sends it), then
  "Custom message" ("Write your own", a short form sent with Enter) last. "Edit presets", a ghost button, sits alone under the list. The review behind the
  pencil has the level, the system (as the map names it, its EVE name, Copy; Pick on map, or the
  list for systems off screen), a plain preview (a neutral card, a dot in the level's colour, the
  title with the real system name, or a muted dotted "pick a system" before there is one), What
  and Message ready to change for this ping (a field left alone still follows the preset and its
  system) and the details. One primary "Ping" button (the header's arrow is the way back); once
  something differs from the preset, "Save preset" (the preset it came from, the system's name
  back to `{system}`) and "Save as new preset" sit before it as secondary buttons.
- A preset puts the system's real EVE name where its title or message says `{system}`, else after
  the title ("Form up: J123456").
- Details, all optional, in two columns as a compact form in the review, the custom message and
  the preset editor: FC (the sender's main filled in unless the preset names one; a plain list of
  names as it is typed, my main first, the map's FCs, then its characters, and "Use "<typed>""
  for anyone else), Formup (a system of the map; the picked system until chosen otherwise, never picked twice), Comms ("Op 1 or
  a link") and Doctrine. Not every ping has an FC: left empty it is the sender only when they are one of the
  map's FCs. A preset fills in its own, editable before it goes.
- Every map starts with three presets (Hostiles in {system}, Form up in {system}, Rolling the
  static), added the first time its presets are read; removed ones stay removed. A map whose
  presets were all removed shows them again as examples, in the same rows, each sendable at once
  and with + to keep it.
- Who may ping is the map's: every member unless its admins chose managers, "FCs and admins" or
  admins (Map settings, Access, Pings), with a stricter choice for strategic pings if they like.
  The map's FCs (named there by character or person) ping whatever their role, unless pings are
  for admins only. Those who may not see no megaphone, no bell "Ping" and no "Ping" in the
  menus; presets are kept by the same people who may ping. One account pings one map at most 5
  times a minute, 2 of them strategic; a refusal is said in the dialog.
- Two levels, peacetime first, chosen first in every form: two cards side by side (stacked when
  they do not fit), each a name and one line ("In the bell and as a push", "On everyone's map for
  5 minutes"); the chosen one has a border, a check and a faint tint (strategic in red), its words always in
  the text colours. A preset keeps its level;
  the review and the custom message switch it (for someone who may not send strategic pings there
  is no choice, and it goes as peacetime).
- A ping is one card everywhere (`PingCard`: the map's strategic banner and the bell): the theme's
  neutral raised card and border with a 3 px bar in the level's colour (red for strategic,
  neutral for peacetime), no wash or tint. On top the level in words ("Strategic", "Peacetime",
  small, in its colour), then the time muted on the right ("09:41" EVE time, "yesterday 09:41",
  "8 Dec 09:41"; the map's name before it in the bell off that map). Then the title
  (15 px, strong), the message in the text colour, the place on one line (a ghost button that
  centres the map, Copy right after it), doctrine and comms, and who in one muted line: "Z4NR34L,
  FC" when the FC sent it, "FC Ayla Vex, sent by Z4NR34L" when not, "Sent by Z4NR34L" with no FC
  (the sender as the server knows it), each name after its portrait (CCP's image server, 16 px,
  round, looked up by name). Last "Acknowledge", the one way to put a ping away: it leaves the map,
  the bell and the unread count for that account on every tab and device at once (Undo before it
  while its sender may). Never a "·". The place is written one way
  (`pingPlace`, packages/shared/src/ping-place.ts, also for Discord): home is "Whatever Bay
  (Home)" (its name on the map, else its J-code), a system in the chain out of home is its name
  and the way from home, each hop by its label or else its name, the system itself only when it
  has a label ("J120412 (WH1 > WH2)", "Uedama (WH1)", no parentheses left empty: "Amamake"),
  anything else its name alone; no class, no other marks. Every action in pings, the bell and
  the pick bar is a `Button` or `IconButton` the size of its neighbours, never a text link.
- In the bell every other notification has an X: one tap takes it out of my bell on every device;
  "Clear all" takes them all, with Undo. Unread ones are tinted and the badge counts them.
- A strategic ping opens on every viewer's map for 5 minutes as its card in the pings toaster
  (Sonner, `showPing`: beside the bell at the bottom left, on phones under the top bar, full width);
  several stack there, newest on top, three in view. Acknowledge (on the map or in the bell)
  puts it away everywhere for that account. For those 5 minutes it is also
  first in the bell; then it takes its place by time. Its sender gets Undo in the card itself for
  8 seconds (no toast). Nothing moves; the app has no sound setting, so pings make none.
- Sending is the map alert the bell always had (`POST /api/maps/:mapId/notifications`): the bell
  and Web Push (strategic as urgent), and everyone on the map hears it at once on the map's
  stream (`alert.sent`). Discord does not post alerts yet; when it does, strategic is its urgent
  kind and peacetime its normal one, as one embed (`PingFields` in
  `packages/shared/src/dto/notifications.ts`), its level as the embed's colour.
- Rallies are gone from the screen (no "Call a rally here", no rally card, no striped ring). A
  rally kept by the API, MCP or a Wanderer import still holds its system on the map; that system's
  menu offers "Cancel the old rally".

### Site checks

What a pilot is looking for and how far ("gas within 2 jumps", "Rampant sites in home"), counted
for them every time they open the map.

- A check is a site category (gas, relic, data, ore, combat, or any site), part of a name, or both,
  and how far from home, typed as a number of jumps (0 is home only, up to 30). Each pilot keeps
  their own on each map (the map preferences, `siteChecks`), up to 12.
- Jumps are typed, never picked from a list: the app's small input, digits only, the number pad on
  phones (`inputmode="numeric"`). On a check's row ("Gas ≤ [3] j") it is kept on Enter or when the
  field is left; in the editor with the form.
- The editor keeps the two apart: Category is a list, and "Only sites named" is a text field that
  stays empty unless the pilot types in it (its placeholder says "Every gas site", no browser
  autofill) and offers the names of that category's sites on the map. A category typed there ("Gas
  site", "relic sites") is said to be one and saved as no name; a name no site on the map has yet is
  said too. Checks saved before with a category as their name are read without it
  (`normalizeSiteCheck`, on the server and in the browser; the rows are not migrated). A check that
  finds nothing because of its name says how many sites of its category are in reach.
- Home is the map's home (`homeSystem`), unless the pilot picked another system on the map in the
  window's "From" select (`homeSystemId`, kept with the checks; a system no longer on the map falls
  back to the map's home).
- The window is a map widget, on for every pilot: in the right column under the message of the day,
  above the selected system's windows (it gives way before them when the column runs out, down to
  its minimum), and first in the dock on phones (the Checks tab). With no checks yet it says so
  and offers the quick adds and "Add a site check" (the editor). The widgets menu hides and shows
  it, a switch like every other widget there (no icon).
- Quick adds: one tap adds "Gas ≤3j", "Relic ≤3j", "Data ≤3j" or "Combat ≤3j" (the category within
  3 jumps, no name), shown for the categories the pilot does not count yet, in the empty window, and after the checks
  when there are some (so a short column still shows the checks).
- Each check: its title and total, then the breakdown in one line as a pilot says it, "2 in home,
  4 at 1 jump (2 via WH3, 1 via WH1, 1 via WH2), 2 at 2 jumps via WH1", then its systems nearest
  first: pill, name, how far and through which hole out of home, the count, the time the way is
  likely to stay open, and Copy system name. A hole out of home is named as the map writes it above
  that system: its Labels (`WH1`), else its custom label, else its bookmark label, else its name.
- Distances are jumps over every connection on the map (stargates and bridges too), never through
  hidden systems. Of two ways as short, the one that stays open longer is taken.
- The time on a result (`~6h`, `<1h`, `closed`) is the earliest closing of the wormholes on its way:
  each hole's lifetime since the map first saw it (the connection intel: its wormhole type's
  lifetime, or the classes' default), 4 h after it was marked EOL, a lifetime mark's hours after it
  was set. It is an upper bound, and its tooltip says which hole sets it and why, plus any hole at
  critical mass on the way. A way over stargates only, and home itself, show no time; a way with a
  hole nothing is known about shows none either, rather than a guess. Under 4 h it takes the EOL
  colour.
- A click on a result shows its way on the map: its systems ringed in the accent, its connections
  as they are, everything else faded, the view fitted to it once. Another click, or another
  result, changes or clears it.
- Loading shows skeleton rows; the times wait for the intel as skeletons.

### Route alerts

"Tell me when there is a way to Amarr under 10 jumps, high-sec only." In the Routes window's Alerts
tab (its count in the tab), set from a route's menu too ("Alert me when a route opens to here").

- An alert: where to (the trade hubs as one-click buttons, or any known-space system), at most how
  many jumps, the rule (high-sec only, no null-sec, any route), whether the jumps count from any
  exit of the chain (default) or from home (the whole trip through the chain), and how long (until
  removed, the default, or 1 hour to 3 days). Each member keeps up to five per map.
- With none yet the tab is the form; with some it is their chips above "New route alert". A chip
  reads `Amarr ≤10 HS`, and `· 9j via Irnin` while a route stands; × removes it.
- When the chain changes the alerts are looked at again; a new route (one opened, or one through
  another exit) lands in the bell of the one who set it, and only theirs, with Web Push: "Route to
  Amarr: 6 jumps, high-sec only" and "6 jumps from the exit Irnin (0.7)." A route that stands, comes
  back within five minutes, or returns through the same exit within 15 minutes says nothing again.

## The jump planner

The one place Darkbeacon goes further than Wanderer: `/jump` (the rail's orbit icon, under the map)
is a map of all known space for planning a capital's jump route, a jump freighter's or a titan's,
from A to B.

- The map is the in-game star map seen from above: every system a dot in its security colour (the
  game's palette, as on the pills), Pochven and Zarzakh in the special-space colour, stargates as
  faint lines, region names when zoomed out and system names when zoomed in. Drag to pan, scroll or
  pinch to zoom; it stays at 60 frames a second on a laptop.
- A system under the pointer shows a card: name, security, region, how far it is from the start
  and whether a jump can land there ("High-sec: no cynos"). A click pins the card with its actions:
  Start here, Destination, Avoid. Right-click does the same.
- The controls are a panel docked on the left (a bottom sheet on phones, folded at first): hull and
  ship, start and destination (search, or from the map), the three skills, route options (finish
  over stargates, stop at NPC stations, outlaw, keep fatigue under, fatigue now, avoid, Ansiblex
  bridges, bridged mass), then the route.
- The answer comes first: "3 jumps 20.19 ly", then fuel in the ship's isotope, fatigue at the end
  and the waiting; then the legs, each with the system's security pill, light years, fuel, wait and
  fatigue. Hovering a leg shows the range around its start on the map; a click flies there.
- The range (light years with the chosen Jump Drive Calibration) is a dashed disk around the start;
  until there is a route, systems a jump cannot reach from it are dimmed.
- Copy route gives plain lines for fleet chat (`1. Jump 9.95 ly to Ahbazon (0.4, Genesis),
industrial cyno, 31,524 fuel`); Set waypoints puts the stops into the game for a character whose
  EVE grant allows it.
- The address holds the start, destination and ship by name (`/jump?from=…&to=…&ship=Ark`), so a
  route can be linked. `/` searches, Esc clears.

## Server data built for glancing

The API does the thinking so panels only show it:

- `GET /api/maps/:mapId/connections/intel` gives each connection already resolved: the wormhole type (K162
  resolved from the other side, or guessed from the one static that leads there, marked as a guess), where
  each side leads, which hull classes fit, mass and time left as estimates with an urgency
  (`critical`, `warning`, `ok`), most urgent first. A panel lists it top to bottom.
- Exits (`GET /api/maps/:mapId/exits`, `routes.exits_changed` on the stream, `exits` in map snapshots) say
  where the chain touches known space and how many jumps the nearest hub is; statics to known space that are
  not open yet are listed separately, so "D845 HS still unscanned" is visible.
- Routes (`GET /api/maps/:mapId/route`) come step by step with names, classes and how each jump is made
  (gate, wormhole, bridge), for the modes people ask for: shortest, safer, high-sec only, outlaw (no
  high-sec) and "for this pilot" (no high-sec where faction police shoot them). Outlaw and pilot modes swap
  trade hubs they cannot enter for staging systems next to them.
- Setting the in-game destination is one call for a character whose EVE grant allows it
  (`canSetWaypoints` on the character).

Estimates are upper bounds (a hole may have spawned before anyone saw it) and should be shown as "at most".

## Audit

- An entry is a sentence: **who** did what, then the changes as chips (`Field before → after`; a new
  value alone when there was none), then a meta line: character portrait and name, how it came in
  (Web, Auto-mapping, a plugin), country and browser. The time sits on the right on wide screens and
  leads the meta line on phones.
- Entries group by day; repeated sign-ins of one person fold into one row ("4 times"); access re-checks
  only show under "Roles and access".
- Secrets never appear: webhook addresses keep only their host, secret settings show as "hidden" with a
  fingerprint that changes when they do.
- Filters are two choices (person, kind) and export is one menu; retention is a single choice and the
  integrity check a single button with a one-line verdict.

## Presence

- Everyone on the map has one colour (`--dbk-presence-0` … `-7`) for their cursor, the outline on
  what they change and editing marker, the same on every tab and map. Selections are not shared.
- "Who is here" shows one entry per person (portrait, character name, a tab count when above one), not
  per tab.
- Cursors are opt-out on both sides (account page: share my cursor, show other people's cursors); who
  is here and editing markers always show, because they prevent two people changing the same thing.
