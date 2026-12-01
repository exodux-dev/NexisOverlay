// Every stylesheet, in the cascade order the app has always been built with. main.tsx imports this
// first, so the one CSS bundle keeps its rule order now that the main UI (App) and some views load
// lazily (a lazily imported sheet would otherwise land after theme/polish/fresh and win ties).
// A new view stylesheet belongs here too, before the global sheets at the end.
import "./views/champselect-mini.css";
import "./ui/command-palette.css";
import "./ui/game-tips.css";
import "./views/timeline.css";
import "./views/postgame.css";
import "./ui/fav-star.css";
import "./ui/arena-text.css";
import "./views/tierlist.css";
import "./ui/dropdown.css";
import "./ui/window-controls.css";
import "./ui/update-prompt.css";
import "./views/augments.css";
import "./views/scout.css";
import "./ui/build-options.css";
import "./ui/runes-spells.css";
import "./ui/import-league.css";
import "./views/teamcomp.css";
import "./views/champselect-helper.css";
import "./views/champselect-tab.css";
import "./views/matchups.css";
import "./views/shop.css";
import "./ui/intel-feed.css";
import "./views/power.css";
import "./views/enemies.css";
import "./views/live.css";
import "./views/history.css";
import "./views/home.css";
import "./views/settings.css";
import "./views/layer.css";
import "./views/minihud.css";
import "./views/diagnostics.css";
import "./ui/fonts.css";
import "./ui/theme.css";
import "./ui/polish.css";
import "./ui/fresh.css";
import "./ui/menubar.css";
