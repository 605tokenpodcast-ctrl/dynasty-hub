"""Copy the league list (for the league bot also the playoff rules) from leagues.json into the workers' wrangler.toml files.

Run by the deploy-workers workflow before each deploy, so a league that renews for a new season
(the Sleeper sync saves its new ID to leagues.json) reaches the workers too. Safe to run locally.
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import league_config  # noqa: E402

ROOT = os.path.dirname(league_config.CONFIG_FILE)


def set_var(path, key, value):
    with open(path, 'r', encoding='utf-8') as f:
        text = f.read()
    pattern = re.compile(rf"^{key} = ('''.*?'''|\"[^\"]*\")", re.M | re.S)
    if not pattern.search(text):
        sys.exit(f"{key} not found in {path}")
    text = pattern.sub(lambda _: f"{key} = {value}", text, count=1)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(text)


def live_leagues():
    """Leagues still being played with a live feed: merge_into / end_season entries are over, history_only ones can't sync"""
    return [lg for lg in league_config.leagues() if not any(lg.get(k) for k in ('merge_into', 'end_season', 'history_only'))]


def bot_leagues():
    """The league bot's list: where to read each league, and which of its playoff games count (consolation games never do).
    The Reality Sports Online leagues are in it for the Gazette, which reads their scores from rso_history.json"""
    return [{
        "name": lg['name'], "id": lg['id'], "platform": lg['platform'], "playoff_start_week": lg.get('playoff_start_week', {}),
        "playoff_teams": lg.get('playoff_teams', 6), "third_place_game": lg.get('third_place_game', True),
    } for lg in live_leagues() + [lg for lg in league_config.leagues('rso') if not lg.get('end_season')]]


def main():
    active = live_leagues()
    sleeper = [lg['id'] for lg in active if lg['platform'] == 'sleeper']
    flea = [lg['id'] for lg in active if lg['platform'] == 'fleaflicker']

    live = os.path.join(ROOT, 'workers', 'live-scores', 'wrangler.toml')
    set_var(live, 'SLEEPER_LEAGUES', json.dumps(','.join(sleeper)))
    set_var(live, 'FLEA_LEAGUES', json.dumps(','.join(flea)))
    set_var(os.path.join(ROOT, 'workers', 'fleaflicker-proxy', 'wrangler.toml'), 'FLEA_LEAGUES', json.dumps(','.join(flea)))

    body = ',\n'.join('  ' + json.dumps(lg, ensure_ascii=False) for lg in bot_leagues())
    set_var(os.path.join(ROOT, 'workers', 'league-bot', 'wrangler.toml'), 'LEAGUES', f"'''[\n{body}\n]'''")
    print(f"workers configured for {len(sleeper)} Sleeper and {len(flea)} Fleaflicker leagues")


if __name__ == '__main__':
    main()
