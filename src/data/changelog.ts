// "What's new" entries, newest first. Add one per update the user downloads (short, user-facing).
export interface ChangelogEntry {
  /** Unique, sortable id: YYYY-MM-DD.n */
  id: string;
  title: string;
  items: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    id: "2026-12-21.1",
    title: "A compact build, at a glance",
    items: [
      "The build is one strip: starting items, core items, boots and what comes after, with names and win rates.",
      "On the Champions page and the live Build tab; in ARAM: Mayhem your spells sit beside it.",
      "In a game, built items are checked off and the starting items go once you're past the opening buy.",
      "Build styles are tabs above the build; less clutter on the Champions page.",
      "Champ select: the pick bar rates the champion cards you're offered before you choose.",
      "Fixed: the pick bar opening as a big, zoomed-in box that cut off the options.",
      "Enemies count as what their items say they're building: an AD Katarina changes the counters you get.",
      "Fixed: loading screen tags landing on the wrong card in your team's row.",
      "The pick bar remembers the size and spot you give it, and opens shorter.",
      "Fixed: content showing above the section tabs while scrolling, and the post-game close button covering your score.",
    ],
  },
  {
    id: "2026-12-19.1",
    title: "Builds that follow your game, crash recovery, your post-game stats",
    items: [
      "Builds count the items you actually built and plan around item augments, with quest progress.",
      "Builds never suggest two items with the same unique passive, like LDR and Mortal Reminder.",
      "After a crash, Nexis asks whether to recover your game: same game only.",
      "Post-game: your stats first, compared with your team and the enemies; a Last game button in the top bar.",
      "Scouting tags from players' match history, like Usually gets first blood and Feeding lately.",
      "Pick bar opens at bar size; loading screen tags line up and hide while the overlay is open.",
      "Live game: your build first and tighter; no runes in ARAM: Mayhem.",
      "Fixed: page content no longer shows beside the section tabs while you scroll.",
    ],
  },
  {
    id: "2026-12-18.1",
    title: "Post-game stats, HUD stats options, fullscreen warning",
    items: [
      "Post-game: a Stats tab with every player's stats side by side, also on the match page in Profile.",
      "HUD stats box: pick the stats, Simple / Standard / Detailed, and compare with your own champion average.",
      "Nexis tells you when League is in fullscreen and how to switch to Borderless.",
      "A tray menu with the HUD, layout editor, pages, update check and more.",
      "Optional: hide Nexis from screen recordings and screenshots.",
      "Press ? for a list of shortcuts; Nexis reopens where you left off.",
      "Clearer offline and error messages, with Try again.",
    ],
  },
  {
    id: "2026-12-17.1",
    title: "Champion pages, live tabs, loading screen tags",
    items: [
      "Champion pages: every champion's build, augments, counters and guide in one place, as big tabs that stay at the top, with its own mode tabs.",
      "Live game: Players, Build and Threats & intel are now tabs; Build and Pick options in champ select too.",
      "Loading screen: each player's scouting tags in the gap between the two rows of cards.",
      "Profile: totals and your win-rate trend up top, matches right below, match pages, a compact champion pool and your form.",
      "Overlays: a page with every overlay, a live preview of each, an on/off switch and its options.",
      "Tiers: mode tabs, a class filter and a sortable table with this patch's changes.",
      "Champ select: closing the full overlay brings the pick bar back, and a Pick bar button returns to it.",
      "Lighter in game: the HUD no longer runs its own copy of the engine, and sleeps while it's hidden.",
      "Fixed: the open shop was sometimes read as augment or Stat Anvil cards.",
      "Fixed: the gold you're missing for your next item now counts the parts you already own.",
    ],
  },
  {
    id: "2026-12-01.1",
    title: "Live game page, new menu, calmer settings",
    items: [
      "A Live game tab that follows your game: champ select (hover a champion to see its build), then both teams, offers and your build in game.",
      "A menu bar along the top, a Return to game bar, and back to top on every page.",
      "Stat Anvil shards are rated for your champion.",
      "Guide: every champion in a searchable grid, with full ability details, best augments and tips.",
      "Settings: its own menu with search; screen reading and positions in Detection & layout; a live HUD preview beside the HUD settings.",
      "The HUD follows the League window on any monitor; level-ups show instantly; the respawn timer is smooth.",
      "Demo stages: preview champ select (hover a champion, lock it in, start over), loading, in game, offers, dead and post-game from the Demo button.",
      "Ctrl+Shift+L in game: drag the HUD, augment badges, level-up arrow and notices anywhere, with snapping.",
      "A new font: Inter, cleaner at small sizes.",
      "Fixed: picked augments disappearing mid-game.",
    ],
  },
  {
    id: "2026-11-29.4",
    title: "Nexis in your language",
    items: [
      "Español and Português (BR) everywhere: every screen, the in-game HUD, and the tips and reasons Nexis writes for you.",
      "Faster: the in-game HUD loads about a third less code, and cards no longer redraw on every game update.",
      "Keyboard: menus work with the arrow keys, dialogs keep focus inside, and Esc closes only what's open.",
      "Import past games fetches all of them, skips remakes and keeps what it got if the League client closes.",
      "In-game HUD: long item names wrap, the stats table lines up, and augment notices no longer cover the badges.",
      "Light theme: rune tree names and tier counts are easier to read.",
    ],
  },
  {
    id: "2026-11-29.3",
    title: "Your past games, better runes",
    items: [
      "History → Manage history → Import past games: your recent games from the League client's match history. Show or hide them with the Imported games switch.",
      "History: filter by champion, and export / backup / import / clear in one menu. Clearing asks you to confirm first.",
      "Build tab: rune pages, the chosen page (both trees and stat shards) and summoner spells side by side across the full width.",
      "Top bar: the game mode is big and color-coded so you always know which mode you're on; playstyle is a dropdown.",
      "Update shows only when a newer release is out, and opens the latest release page.",
      "Fixed: History tables scrolled sideways in some window sizes, and CS/min hid behind the item icons.",
      "A new typeface and a tidier look on every screen: consistent buttons and card titles, balanced columns, no overlapping or cut-off text.",
      "Guide suggests champions you played recently, your favorites and strong picks this patch.",
      "Post-game summary: wider, the build check lines up, and the KDA matches everywhere.",
    ],
  },
  {
    id: "2026-11-29.2",
    title: "Steadier in game",
    items: [
      "Fixed: a short game hitch (over 2.5 s without an answer from League) reset Nexis' game state mid-game, losing your marked augments and the post-game timeline. Nexis now waits about 6 seconds before treating a game as over.",
      "Fixed: a game could be saved to your history twice.",
      "Wrapped picture: your record on an old game counts only the games up to it; the build row leaves out wards and potions.",
      "Stats HUD: kill participation isn't pulled down early in the game when the enemy has no kills yet.",
      "Hover tips stay inside the window instead of getting cut off at its edge.",
      "The Demo and Update buttons match the rest of the app's text, and the Update panel opens above the page.",
    ],
  },
  {
    id: "2026-11-27.2",
    title: "A tiny HUD and Wrapped recaps",
    items: [
      "The in-game HUD is now a tiny stats table: your CS/min, gold/min, kill participation, KDA and level next to the game average (green ahead, red behind), plus your next buy and the skill to level. Standard is a slim item panel; Full is the old panel (Settings → In-game overlay → Look).",
      "Update notices: when a new version is out Nexis tells you once (Download / Later / Skip this version); Download opens the latest release.",
      "Augment picks are detected in ARAM: Mayhem, where the chosen card flies away fast.",
      "Your game, Wrapped: Save image on the post-game summary makes a Wrapped-style picture of your game (title, KDA, key stats, build and a highlight); Copy image copies it for Discord.",
      "Everything Nexis saves stays in its own folder: images and History exports go to data\\exports and are shown in Explorer.",
      "Fixed: the level-up arrow could float in the wrong spot instead of sitting on your ability bar.",
      "Fixed: hovering an augment card could be taken as your pick.",
      "Fixed: items Nexis doesn't know showed as a broken tile in the post-game build and History.",
    ],
  },
  {
    id: "2026-11-27.1",
    title: "How did that game go?",
    items: [
      "Build tab: click a card's title (Situational counters, Boots, Starting items, Matchups, Duo, Swaps…) to fold it away; Nexis remembers.",
      "Bigger, easier-to-read labels on the Build tab (build order numbers and badges, playstyle chip, urgency labels, shop headings).",
      "Post-game summary: “Compared with your usual” — CS per minute, CS at 10, first item time, deaths and KDA against your own earlier games on that champion, what went better and what to work on.",
      "History: a CS/min trend line over your last games.",
      "Fixed: the History summary squeezed its numbers on top of each other in a narrow window; the boots reason no longer claims “highest” when a rarely built pair rates better; the champion name stays readable in the top bar.",
    ],
  },
  {
    id: "2026-11-26.6",
    title: "Recording works again",
    items: [
      "Fixed: the level-up arrow didn't appear when you leveled up. Nexis read your level from the scoreboard list, which can lag a level behind; it now uses your own level, like your portrait.",
      "The level-up arrow now lines up with League's standard HUD out of the box (it was a guess before). Already calibrated? Your setting is kept.",
      "Fixed: GeForce Instant Replay / desktop capture turned off while Nexis was running. Nexis no longer hides its windows from screen capture (recorders saw that as protected content); the augment reader now blacks out Nexis's own badges in its screenshot instead.",
      "Your recordings and clips (GeForce, OBS, Discord) now include the Nexis overlay.",
    ],
  },
  {
    id: "2026-11-26.5",
    title: "Runes redone, Guide search",
    items: [
      "Guide tab: the same big champion search as the Build tab, plus All champions (close it to go back to the search).",
      "Rune pages are now a clear list (keystone, trees, win rate, pick rate and games) instead of cramped tabs that cut off the numbers.",
      "The selected page is laid out like League's rune screen: every rune and stat shard with its name, colored by tree. Hover any rune for its full description.",
    ],
  },
  {
    id: "2026-11-26.4",
    title: "CS per minute",
    items: [
      "New HUD line (off by default): your CS per minute, green at 7+ in lane or 6+ in jungle on Summoner's Rift, yellow when close, red when behind. Turn it on in Settings → In-game overlay → Farming, or pick the Full look.",
      "History: average CS/min and CS at 10 minutes in the summary, a sortable CS/min column per champion, and CS/min on each game.",
    ],
  },
  {
    id: "2026-11-26.3",
    title: "Level-up arrow on your ability bar",
    items: [
      "When you have a skill point, a glowing arrow appears over the ability to level on League's own ability bar.",
      "Line it up once: Settings → In-game overlay → Level-up arrow → Line up on the game screen, then move the sliders until the markers sit on Q W E R.",
    ],
  },
  {
    id: "2026-11-26.2",
    title: "A calmer in-game HUD",
    items: [
      "The HUD fades to see-through during normal play and comes back when you're dead, have gold for your next item, have a skill point, see augments, in the first 90 s, or hover it (Settings → In-game overlay → Fade during play). Thanks to Evo for the idea!",
      "Leaner HUD by default (Standard): next buy, skills and augments only. Core build, enemy damage, tips and the hint line are in the Full preset or their own switches.",
      "Skills: Q W E R with your points, and the one to level next highlighted (glowing when a point is waiting).",
    ],
  },
  {
    id: "2026-11-26.1",
    title: "Polish and fixes",
    items: [
      "Most screens and the in-game HUD now follow the language setting (Español / Português).",
      "Build tab: type to add enemies; press / to jump to the champion search.",
      "A red notice appears if a stats site sends no builds (a sign it changed its pages), instead of quietly showing template items.",
      "Settings → Diagnostics → Report a problem: copies the report and opens a GitHub issue.",
      "Fixed: a role picked by hand could carry into the next champ select; old Rift picks keep working with the new role names.",
      "Fixed: pick detection is stricter (no false picks from a hover tooltip); the compact champ-select window stays visible.",
      "Discord status can never freeze the app if Discord stops responding.",
    ],
  },
  {
    id: "2026-11-25.3",
    title: "Español and Português",
    items: [
      "Updates: the Update button in the top bar shows what's new and opens the exact download; Settings → About → Check for updates.",
      "Settings → General → Discord status (off by default): shows “Playing Ahri · ARAM: Mayhem” on your Discord profile. One-time setup: create a free Discord application and paste its ID.",
      "Settings → General → Language: English, Español or Português (BR) for menus, cards and settings. Champion, item and augment names stay in English.",
    ],
  },
  {
    id: "2026-11-25.2",
    title: "Smarter search and a cleaner Build tab",
    items: [
      "Champion search guesses what you meant: short names (mf, tf, j4, asol, tk), prefixes (yas, tahm, shyv) and typos (yasou).",
      "Build tab: a centered search with live results replaces the Pick a champion button; “All champions” opens the full list.",
      "Search bars are rounder and clearer everywhere.",
      "Home: “Patch changes for you” lists this patch's base stat, cooldown and item changes for your favorites and the items you build.",
      "Home: “Grow your pool” suggests strong champions this patch that play like the ones you win with.",
      "The demo game is a small switch at the bottom left, and turns itself off when champ select or a game starts.",
    ],
  },
  {
    id: "2026-11-25.1",
    title: "Game plan at the loading screen",
    items: [
      "Players tab, at the loading screen: your win condition, your first power spike and the enemy threat to respect.",
      "In-game HUD (Team power widget): “Next spike” — your next item and gold left — and how many enemies are close to finishing an item.",
      "Build tab: “Duo partners” from OP.GG — Arena partners, and bot-lane partners on the Rift when you play ADC or support.",
      "Champ select: “Your best picks” ranks the champions you play (your record, tier and team fit); in ARAM only the bench / trades.",
      "Champ select (full overlay): your teammates' OP.GG rank, recent form and mains, when the queue shows their names.",
    ],
  },
  {
    id: "2026-11-24.4",
    title: "Smoother text boxes and clearer playstyles",
    items: [
      "Search boxes and text fields are softer, with a clear focus glow.",
      "Hover text now shows as a styled tooltip in the app's theme instead of the plain Windows one.",
      "Removed a background helper that antivirus could mistake for malware (Nexis finds the League client through its lockfile).",
      "Auto / Aggressive / Balanced / Safe / Frontline now explain in plain words what they change (hover them).",
      "In game: while you're dead the HUD opens up with the shop first and your respawn time, then goes back to your layout.",
      "Augments tab: “Look for next” shows the best augments still to take per rarity, and which pair with ones you own.",
    ],
  },
  {
    id: "2026-11-24.3",
    title: "Builds match OP.GG again",
    items: [
      "Fixed: OP.GG builds, boots, starters, items and spells weren't being read (OP.GG changed its page), so builds fell back to a generic template. All champions and modes.",
      "The default core build is now the most played one, in the same order OP.GG lists it; the highest win-rate build is one click away.",
      "Nexis no longer stays on top of every window by default. Turn it back on in Settings → General → Keep Nexis on top.",
      "Guide tab: “Change champion” shows any champion's guide (outside a game).",
      "Summoner's Rift: pick your role (Top / Jungle / Mid / ADC / Support) on the Build tab to see that role's build, runes and stats.",
    ],
  },
  {
    id: "2026-11-24.2",
    title: "Streamer mode, spreadsheet export and this popup",
    items: [
      "Streamer mode (Settings → General) hides every player name and Riot ID.",
      "History: Export CSV, or Copy for spreadsheet to paste into Excel / Google Sheets.",
      "This “What's new” popup after each update.",
      "In-game overlay: “Separate layout per mode” gives Mayhem, ARAM, Arena and Rift their own HUD.",
      "Post-game summary: Save image / Copy image makes a recap picture to post on Discord.",
    ],
  },
  {
    id: "2026-11-24.1",
    title: "New look, faster augments, pick detection, share codes",
    items: [
      "New default theme (graphite + violet) for the app and the in-game HUD; the old look is “Classic” in Appearance.",
      "Augment badges appear about half a second after the cards, above them so the reroll buttons stay clear.",
      "Your augment pick is detected from the screen and shown as “✓ Picked”.",
      "Share / Paste code on the Build order card to swap builds with friends.",
      "Roles card: click two teammates to swap lanes. HUD: Minimal / Full preset.",
    ],
  },
];

/** Entries newer than `seen` (all of them when `seen` is unknown to this build). */
export function entriesSince(seen: string | undefined): ChangelogEntry[] {
  if (!seen) return CHANGELOG;
  return CHANGELOG.filter((e) => e.id > seen);
}
