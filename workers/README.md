# Cloudflare Workers

| Worker | Folder | What it does |
|---|---|---|
| League bot | `league-bot/` | Trade alerts every 15 minutes, a weekly recap every Tuesday, matchup previews every Thursday, all posted to Discord and/or GroupMe with about 30 seconds between messages. With an Anthropic API key it also writes the weekly "Dynasty Gazette" article per league, saves it for the Season Review tab and posts it to the chat (Tuesday from 10:30am CT). In the playoffs the recap, the previews and the Gazette leave out consolation games, and the 3rd place game in a league that doesn't count it (`third_place_game` in `leagues.json`). A league still without its article is retried Tuesday 1pm and 5pm and Wednesday 9am and noon; `/gazette-status` shows where each league stands, and the **Gazette Check** workflow (Wednesday afternoon) opens a GitHub issue for any league still missing one and closes it once they're all written. Set `CHAT_POSTING = "off"` in `league-bot/wrangler.toml` to stop all chat posts while still writing the Gazette for the site. |
| Live score cache | `live-scores/` | One cached live-score snapshot for every league, refreshed at most once a minute, so each visitor's browser stops calling Sleeper and Fleaflicker on its own. Cloudflare ignores its cache on `workers.dev` addresses, so the worker also keeps the snapshot in memory; moving it to a custom domain would make the shared cache work too. |
| Award cards | `award-cards/` | Turns any award into a 1200×630 image with a share link whose preview shows the card in group chats. |
| Fleaflicker proxy | `fleaflicker-proxy/` | The `dawn-pine-2ee2` worker: a CORS proxy so the browser can read Fleaflicker. Now deployed by the workflow like the others, under the same name, so its URL doesn't change. |
| League chat | `league-chat/` | The site's Trash Talk Bot (`league-chat` worker): moods, trade tables, live FantasyCalc values and the grudge book. Deployed under the same name, so its URL doesn't change. It keeps the passcode, API key and dashboard variables you already set, and reuses its existing grudge book. |

All five workers fit in Cloudflare's free plan.

## One-time setup

### 1. Let GitHub deploy to Cloudflare

1. In Cloudflare, go to **My Profile → API Tokens → Create Token**, pick the **Edit Cloudflare Workers** template, and create it.
2. Copy your **Account ID** from the Workers & Pages overview page (right-hand side).
3. In GitHub, go to the repo's **Settings → Secrets and variables → Actions** and add:
   - `CLOUDFLARE_API_TOKEN`: the token from step 1
   - `CLOUDFLARE_ACCOUNT_ID`: the ID from step 2

### 2. Tell the bot where to post (pick one or both)

- **Discord:** channel settings → **Integrations → Webhooks → New Webhook → Copy Webhook URL**. Add it as the secret `DISCORD_WEBHOOK_URL`.
- **GroupMe:** create a bot at https://dev.groupme.com/bots for your group chat and add its Bot ID as the secret `GROUPME_BOT_ID`.

Optional secrets:

- `ANTHROPIC_API_KEY`: turns on the weekly Gazette articles. Each article is one short Claude request (about 7 a week).
- `BOT_ADMIN_KEY`: any password you like. It lets you run a job by hand, for example `curl -H "X-Admin-Key: <password>" "https://dynasty-league-bot.<you>.workers.dev/run?job=recap&dry=1"` (`dry=1` shows the messages without posting them). Adding `&key=<password>` to the link also works from a browser, but then the password shows up in Cloudflare's request logs.

### 3. Deploy

GitHub → **Actions → Deploy Cloudflare Workers → Run workflow**. It also runs on its own whenever a worker changes on `main`. The first run creates the bot's storage (a KV namespace) automatically.

### 4. Point the site at the workers

The workflow log prints each worker's URL (`https://<name>.<your-subdomain>.workers.dev`). Paste them into `index.html`:

| Constant in `index.html` | Worker URL |
|---|---|
| `LIVE_SCORES_ENDPOINT` | `https://dynasty-live-scores.<you>.workers.dev` |
| `AWARD_CARD_ENDPOINT` | `https://dynasty-award-cards.<you>.workers.dev` |
| `LEAGUE_BOT_ENDPOINT` | `https://dynasty-league-bot.<you>.workers.dev` |

Each one is optional: left empty, the site works exactly as before for that piece.

## Changing things

- **Leagues:** the league list lives in `leagues.json` at the repo root. The deploy workflow copies it into each worker's `wrangler.toml` before deploying, for the league bot together with the playoff rules. When a Sleeper league renews for a new season, the data sync finds the new ID, saves it to `leagues.json` and starts this deploy on its own.
- **Schedule:** the bot runs every 15 minutes (`league-bot/wrangler.toml`), and the `WEEKLY` table in `league-bot/src/index.js` picks the recap, Gazette and preview slots by Central time, so daylight saving is handled.
- **First trade-alert run:** the bot remembers the trades that already exist without announcing them, so the chat doesn't get flooded with old trades.

## Changing the Anthropic API key

Two workers call Claude, and their keys live in different places:

| Worker | Where its key lives | How to change it |
|---|---|---|
| League bot (Gazette) | GitHub secret `ANTHROPIC_API_KEY`, copied into the worker on every deploy | Update the GitHub secret (**Settings → Secrets and variables → Actions**), then run **Actions → Deploy Cloudflare Workers**. Changing it only in Cloudflare doesn't stick: the next deploy copies the GitHub secret back over it. |
| League chat (Trash Talk Bot) | Cloudflare only (`league-chat` worker → **Settings → Variables and Secrets**) | Edit `ANTHROPIC_API_KEY` there and deploy. Deploys never touch it. |

Create the new key at platform.claude.com (**API keys → Create key**), update both places, check the chat answers and the Gazette status, then delete the old key there. A rejected key shows up as a clear message in the chat and in `/gazette-status` (and the Gazette Check issue).
