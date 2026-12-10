# Discord

One Discord application does two jobs. Its OAuth2 client lets people sign in with Discord, or, on an
instance where people sign in with EVE Online, connect their Discord account on the Account page. Its bot
posts map notifications to channels. The bot is public: anyone who uses the instance can add it to their own
server. Darkbeacon keeps servers apart. A map can be connected only to a server and channel that the person
connecting it may configure in Discord.

## Setting it up in the Discord Developer Portal

1. Go to <https://discord.com/developers/applications> and create a **New Application** (for example
   "Darkbeacon").
2. **OAuth2**: copy the **Client ID** and the **Client Secret**. Add both **Redirects**, with your
   `PUBLIC_URL`:
   - `<PUBLIC_URL>/api/auth/discord/callback`, for signing in and for connecting a Discord account;
   - `<PUBLIC_URL>/api/discord/installed`, the page Discord sends people back to after they add the bot to a
     server (it opens the map's Discord settings with that server picked).

   On app.darkbeacon.space these are `https://app.darkbeacon.space/api/auth/discord/callback` and
   `https://app.darkbeacon.space/api/discord/installed`.

3. **Bot**: turn **Public Bot** on, so anyone can add it to their server. Leave **Requires OAuth2 Code
   Grant** off. No privileged gateway intents are needed: the bot only uses REST, and reading a member's
   roles over REST needs no Server Members intent. Press **Reset Token** and copy the token.
4. **Installation**: leave **Guild Install** on. **User Install** is not used.
5. In Darkbeacon, **Admin, Instance, Discord bot**: paste the bot token. It is checked with Discord, then
   stored encrypted in the database with a key derived from `SECRET_KEY`. It is never shown again, and it is
   not an environment variable.

## Environment

| Variable                | What it is                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------- |
| `DISCORD_CLIENT_ID`     | The application's Client ID (OAuth2). Also the `client_id` of the "add the bot" link. |
| `DISCORD_CLIENT_SECRET` | The application's Client Secret. Set both or neither.                                 |
| `SECRET_KEY`            | Root secret. The bot token, webhook URLs and EVE tokens are sealed with keys from it. |
| `PUBLIC_URL`            | The address people use. Both redirects above are built from it.                       |

Without `SECRET_KEY` the server generates one and keeps it in `<DATA_DIR>/secret.key`. To manage it
yourself, set `SECRET_KEY` to that same value. A different value makes every sealed secret unreadable.

**Before you set the two Discord variables on an instance where people sign in with EVE Online**, open
Admin, Instance and save **Sign-in method: EVE Online** explicitly. An instance that never saved a choice
switches to Discord sign-in as soon as Discord is configured, and EVE accounts without a connected Discord
user could then no longer get in.

With EVE sign-in, connecting a Discord account asks Discord for `identify` only, and no Discord tokens are
kept. With Discord sign-in, the scopes stay `identify guilds guilds.members.read`, and the grant is kept to
read server roles for access rules.

## How a map is connected to a channel

In a map's settings, under **Discord**, a map admin picks **A channel, through the Darkbeacon bot**:

- They need a connected Discord account. Without one, the tab offers **Connect Discord**.
- **Add Darkbeacon to your server** opens Discord's page for adding the bot. It asks for View Channel, Send
  Messages and Embed Links, plus Mention Everyone when the map mentions @here or a role. Discord then comes
  back to the map with that server picked.
- Only servers where the bot is and where their own Discord user has **Manage Server**, or **Manage
  Channels** on a channel, are offered. On those servers, only channels they may manage are offered. The
  server checks this again with Discord when the channel is connected (`GET /guilds/{id}`,
  `GET /guilds/{id}/members/{user}`, and the channel's permission overwrites), whatever the browser sends.
- Each kind of notification can go to its own channel on the same server, checked the same way.
- A channel webhook needs no bot and no Discord account: whoever can copy a channel's webhook URL already
  controls that channel.

## What is posted

Each **notification** is a channel and what goes there; a map has as many as it needs, one per channel.
**Add notification** asks one thing a step: which server (skipped when there is one; its last option adds
Darkbeacon to another server), which channel (only channels your own Discord user may configure, checked again
on Save), and what should go there (a map's first notification starts with the pings; a ping level ticked
shows who it mentions). A map with none shows that first step right in its Discord settings. Each notification
is a card to edit (the same steps) or remove (with Undo). One switch turns all of the map's posting on or off,
and quiet hours apply to all of them. A channel webhook connected before notifications keeps working as a card
that can be edited or removed; new ones go through the bot.

Every message puts its information one line under another, never side by side, and never splits it with dots.
A system is named where it is: home by its map name ("Whatever Bay (Home)", its J-code when it has none), a
system of the chain by its name and the short labels the map shows on the way from home up to it ("J164751
(WH1 > WH2)"; a hop without a label by its name, the system itself left out when it has none, so "Uedama
(WH1)", and "Amamake" with nothing left), anything else by its name alone. A ping's title names its system
that way too ("Strategic: Hostiles in B-VIP9 (WH1 > WH2)"), a structure in trouble has its place as the
title and the trouble, the structure and when as lines, and a route alert names its exit that way.

A ping is one embed, its parts one under another (fields, never side by side): the map as its author, the
title, the message, then Level (Strategic or Peacetime, also the colour), Where (its system as the map names
it, linked to it on the map), FC (linked to zKillboard), Formup, Comms (https links, labelled with their address) and
Doctrine, each only when set. The FC's portrait from CCP's image server sits on the right (the sender's without
an FC), and "Sent by <character>" with the sender's portrait is the footer, the time Discord's own. Strategic
pings are urgent: they are posted in quiet hours too, without mentions. Peacetime pings wait quiet hours out.

What people write (a ping's message, FC, comms and doctrine, a system's note, labels, structure names) never
becomes a masked link: brackets are escaped, so `[Official](https://evil.example)` shows as typed, and
bidirectional controls are dropped. Plain https addresses stay links. Comms links are labelled with their own
address ("Op 1 [discord.gg/op1](https://discord.gg/op1)"), never with the text around them. Mentions come only
from the notification's chosen ones (`allowed_mentions`), never from the text.

The way home lists every destination of the map's Routes (the Map tab, the map's hubs) that has a connection,
nearest first, however far, each as a field: the hub, and under it "6J - Trosquesere (HS)": the jumps from home,
the exit where the trip leaves the chain for known space, and the kinds of space the route goes through, high-sec
first (HS, LS, NS: "HS, LS"). The routes are the Routes panel's from home, with the route options every member
starts with (Thera and Turnur when the map allows them). A destination whose shortest way leaves high-sec and that
also has a longer high-sec way gets a line for each. Destinations without a connection are left out; with none,
nothing is posted. A new exit is posted the same way once the way home through it is routed; exits opened within
one batch window are posted together. A notification gets a way home only when what it lists changed.

The way home is a message of its own, and a change mostly edits it in place: a new message only when a hub is
now within 5 jumps of home (`WAY_HOME_NEW_POST_JUMPS`) that the message before did not have that near, or when
the message before can no longer be edited (deleted, or Discord refuses more edits of it). Anything else (routes
getting longer or closing, counts above 5 jumps, a near hub's count) edits the last message, through the bot or
the webhook that posted it; its timestamp is the update's. With no connection left the last message is edited
to "No connection to any hub", never posted new. Each notification remembers its last way home message (its id
and near hubs) in the plugin's memory, so a restart keeps editing the same one.

What is meant for one person (a route alert they set) never goes to a channel: the bot sends it as a direct
message to their linked Discord account. Without a linked account nothing goes to Discord, and setting a route
alert says "Link Discord to get this as a DM"; when Discord refuses the bot's direct messages, it says so.

A kill is posted as KillFeed posts it: "From the map in J164751 (-1.0), C-R00014" as the author (the system,
its security and its region), "<Ship> destroyed" linked to zKillboard, one sentence
("<Victim> (**<alliance or corporation>**) lost their <Ship> to <final blow> (**<group>**) flying a <Ship>,
solo." or "..., and 6 others."), the zKillboard value and the kill time as a list, and the ship's render on the
right.

## Mentions

Each ping level mentions its own mix: @here, @everyone and any roles of the connected server ("@here + @FC +
@Logi"). Peacetime mentions nobody unless chosen. Roles are listed only to someone whose own Discord user may
configure the connected channel, the same check as connecting it, and a newly chosen role is checked again
when the settings are saved. Every message sends `allowed_mentions` naming exactly the chosen set
(`parse: ['everyone']` only for @here or @everyone, `roles` for the roles), so text inside a ping never
mentions anyone. @here, @everyone and roles that nobody may mention need the bot's **Mention Everyone**
permission in the channel; the settings warn when it is missing. Quiet hours drop the mentions.

## Checking the binding

After that the binding is checked again every 10 minutes, every minute while it is failing, and on every
**Send test**. Two things are checked: the bot is still on the server, and whoever connected the channel may
still configure it. While either is not so, nothing is posted, the waiting messages are dropped, and the tab
says why. Posting resumes once both hold again.

Picker lists look through every server the bot is in while there are at most 100. Above that, they look only
at the server just added and the one already connected.

## Limits

Messages go out at most 5 per channel and 10 per server every 5 seconds, and 40 requests a second overall
(Discord allows a bot 50). A spent bucket that Discord reports (`X-RateLimit-Remaining: 0`, a 429) stays
closed until it resets. A message that would wait longer than a second is put back in the outbox and sent on
a later pass, so one busy server never holds up the others. Only the leader replica posts, so these counts
are per instance.
