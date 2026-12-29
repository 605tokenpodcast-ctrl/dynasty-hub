# The Dynasty Gazette

Claude writes the week's articles on Tuesday morning, in the project thread "Write the weekly Gazette on subscription", and puts them here as `<season>-week-<week>.json`. The league bot takes them over from here, and the site reads them from the bot (Season Review). The bot is the backup: it writes what is still missing on Tuesday from 5pm Central.

## Every Tuesday

1. Start the thread's branch from the latest `main`, after the daily data update (8:00am Central; `https://dynasty-league-bot.605tokenpodcast.workers.dev/sync-status` shows it). Until then the week counts as still being played, and `tests/smoke.mjs` says the new RSO games don't add up.
2. Copy the week's scores of the three Reality Sports Online (RSO) leagues: see below. Without them, carry on with the other seven and do these three later.
3. `python3 scripts/gazette.py` shows how each league stands. Leagues marked "to write" need an article. "Not final" means NFL games of the week aren't over, or a league game is still 0-0: look again later that day, before 5pm Central, and don't guess a score.
4. For each league, one after the other: `python3 scripts/gazette.py brief "<league>"`, write the article from exactly what it prints, and `python3 scripts/gazette.py save "<league>" <file>`. The brief is the bot's own instructions, and it includes the articles saved before it, so no joke is used twice. It only lists the league's *own* old columns, though, and the angles rotate: last week's column with the same angle ran in another league. So read every league's last two weeks first, at `https://dynasty-league-bot.605tokenpodcast.workers.dev/gazette?league=<name>&season=<yyyy>`.
5. Read each article against its brief once more: right winner, right loser, right scores, nobody who isn't listed.
6. Open a pull request with the file (and the RSO scores) and merge it. The **Gazette Publish** workflow then has the bot take the articles over.
7. Check that `https://dynasty-league-bot.605tokenpodcast.workers.dev/gazette-status` says `written` for every league and the right week. An article the bot didn't take has the reason there. If the scores changed since it was written, write it again from a new brief.

## The RSO leagues

RSO has no feed, so the scores are read from its pages in the user's own Chrome, where they are signed in: `https://fb.realitysportsonline.com/Schedule?leagueId=<id>` with 3466 (South Dakota Auction League), 5149 (Sioux Falls Fantasy Addicts) and 6568 (Winner_take_all). Only read there, change nothing, and keep members' emails and full names out of the files.

Add the week's games to `rso/2026.txt` (its first lines say how; in the playoffs only the bracket: the semi-finals, then the final and the 3rd place game), run `python3 scripts/build_rso.py` and `python3 -m unittest tests.test_rso`, then commit and push. The briefs read the scores from the pushed commit, so nothing has to be merged first. Any other game in those weeks stops the build.

A tie in the playoffs stops the build too, until `playoff_ties` of that league in `leagues.json` says who moved on (`season`, `week`, and `moved_on` with the manager's username from `rso/owners.json`). RSO's Schedule page shows it in the next week's games; where it doesn't, such as after the final, ask the user.

The bot never replaces an article it already has.
