# Cloudflare Workers

| Worker | Folder | What it does |
|---|---|---|
| League bot | `league-bot/` | Trade alerts every 15 minutes, a weekly recap every Tuesday, matchup previews every Thursday, all posted to Discord and/or GroupMe with about 30 seconds between messages. It also publishes the weekly "Dynasty Gazette" article per league: it saves it for the Season Review tab and posts it to the chat. Claude writes the articles on Tuesday morning and puts them in [`gazette/`](../gazette/README.md), and the bot takes them over from there. With an Anthropic API key the bot is the backup and writes the ones still missing, Tuesday from 5pm CT. In the playoffs the recap, the previews and the Gazette leave out consolation games, and the 3rd place game in a league that doesn't count it (`third_place_game` in `leagues.json`). The Reality Sports Online leagues get a Gazette too, from the scores in `rso_history.json`, but no recaps, previews or alerts. A league still without its article is tried again Wednesday 9am and noon; `/gazette-status` shows where each league stands, and the **Gazette Check** workflow (Wednesday afternoon) opens a GitHub issue for any league still missing one and closes it once they're all written. Set `CHAT_POSTING = "off"` in `league-bot/wrangler.toml` to stop all chat posts while still writing the Gazette for the site. With the secret `SYNC_TRIGGER_TOKEN` it also starts the site's data update on time (see below). |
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

- `ANTHROPIC_API_KEY`: lets the bot write Gazette articles that are still missing on Tuesday at 5pm CT. Each article is one short Claude request.
- `BOT_ADMIN_KEY`: any password you like. It lets you run a job by hand, for example `curl -H "X-Admin-Key: <password>" "https://dynasty-league-bot.<you>.workers.dev/run?job=recap&dry=1"` (`dry=1` shows the messages without posting them). Adding `&key=<password>` to the link also works from a browser, but then the password shows up in Cloudflare's request logs.

- `SYNC_TRIGGER_TOKEN`: lets the bot start the site's data update at 8:00am Central. See "Start the site's data update on time" below.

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

## Start the site's data update on time

The site's scores, standings, trades and trade values come from the **Auto-Sync Dynasty Hub Data** workflow, set for 8:00am Central. GitHub starts a timed workflow when it has room: from November 24 to December 25, 2026 that was 4 to 26 hours late, and one day it didn't run at all. Cloudflare's timer is on time, so the league bot can start the workflow instead. GitHub's own timer stays as a fallback.

The bot needs a GitHub token for that, which only the owner of the repository can create. It takes about 5 minutes and works in a phone's browser:

1. Open [the token form](https://github.com/settings/personal-access-tokens/new?name=Dynasty+Hub+daily+update&description=Lets+the+league+bot+start+the+daily+data+update&expires_in=none&actions=write). The link fills in the name, **No expiration** and the one permission the bot needs (**Actions: Read and write**). GitHub may ask for your password first.
2. Under **Repository access**, pick **Only select repositories**, and pick `dynasty-hub` in the list that appears.
3. Press **Generate token** at the bottom and copy the token, which starts with `github_pat_`. GitHub shows it only once.
4. Open [New secret](https://github.com/605tokenpodcast-ctrl/dynasty-hub/settings/secrets/actions/new) (the repo's **Settings → Secrets and variables → Actions → New repository secret**). Name: `SYNC_TRIGGER_TOKEN`. Secret: paste the token. Press **Add secret**.
5. Run [Deploy Cloudflare Workers](https://github.com/605tokenpodcast-ctrl/dynasty-hub/actions/workflows/deploy-workers.yml) with **Run workflow**. That hands the token to the bot.

The bot then starts the update at 8:00am Central every day from September to January and on Wednesdays the rest of the year, plus Wednesdays at 11:15am: the same times as in `.github/workflows/sync_values.yml`. A start that fails is tried again in the next three quarter hours. An update the bot could not start on time starts late that day, at the bot's next run: that covers a morning the bot was down, and the day it gets its token, when the first start comes within a quarter of an hour of the deploy.

- **Check it:** `https://dynasty-league-bot.<you>.workers.dev/sync-status` shows whether the bot has a token and how its last start went. On the repo's **Actions** page, a run the bot started is listed as started by hand, not as "Scheduled".
- **What the token can do:** start, stop and re-run workflows in this one repository. It can't change a file.
- **Turn it off:** delete the token under GitHub **Settings → Developer settings → Personal access tokens → Fine-grained tokens**. The update then goes back to GitHub's own timer.

## Changing the Anthropic API key

Two workers call Claude, and their keys live in different places:

| Worker | Where its key lives | How to change it |
|---|---|---|
| League bot (Gazette) | GitHub secret `ANTHROPIC_API_KEY`, copied into the worker on every deploy | Update the GitHub secret (**Settings → Secrets and variables → Actions**), then run **Actions → Deploy Cloudflare Workers**. Changing it only in Cloudflare doesn't stick: the next deploy copies the GitHub secret back over it. |
| League chat (Trash Talk Bot) | Cloudflare only (`league-chat` worker → **Settings → Variables and Secrets**) | Edit `ANTHROPIC_API_KEY` there and deploy. Deploys never touch it. |

Create the new key at platform.claude.com (**API keys → Create key**), update both places, check the chat answers and the Gazette status, then delete the old key there. A rejected key shows up as a clear message in the chat and in `/gazette-status` (and the Gazette Check issue).
