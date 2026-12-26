# The Dynasty Gazette

Claude writes the week's articles on Tuesday morning, in the project thread "Write the weekly Gazette on subscription", and puts them here as `<season>-week-<week>.json`. The league bot takes them over from here, and the site reads them from the bot (Season Review). The bot is the backup: it writes what is still missing on Tuesday from 5pm Central.

## Every Tuesday

1. Start the thread's branch from the latest `main`.
2. `python3 scripts/gazette.py` shows how each league stands. Leagues marked "to write" need an article. "Not final" means NFL games of the week aren't over, or a league game is still 0-0: look again later that day, before 5pm Central, and don't guess a score.
3. For each league, one after the other: `python3 scripts/gazette.py brief "<league>"`, write the article from exactly what it prints, and `python3 scripts/gazette.py save "<league>" <file>`. The brief is the bot's own instructions, and it includes the articles saved before it, so no joke is used twice.
4. Read each article against its brief once more: right winner, right loser, right scores, nobody who isn't listed.
5. Open a pull request with the file and merge it. The **Gazette Publish** workflow then has the bot take the articles over.
6. Check that `https://dynasty-league-bot.605tokenpodcast.workers.dev/gazette-status` says `written` for every league and the right week. An article the bot didn't take has the reason there. If the scores changed since it was written, write it again from a new brief.

The bot never replaces an article it already has.
