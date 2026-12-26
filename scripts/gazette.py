#!/usr/bin/env python3
"""Write the week's Dynasty Gazette by hand: fetch what an article is written from, and save it for the league bot.

  python3 scripts/gazette.py                         how each league stands this week
  python3 scripts/gazette.py brief "Roundhouse"      the instructions, the scores and the jokes that are used up
  python3 scripts/gazette.py save "Roundhouse" a.md  puts the article in gazette/<season>-week-<week>.json

Add --week 15 for an earlier week. The Reality Sports Online scores are read from the last commit you pushed. The steps around it are in gazette/README.md.
"""
import argparse
import json
import re
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

BOT = 'https://dynasty-league-bot.605tokenpodcast.workers.dev'
FOLDER = Path(__file__).resolve().parent.parent / 'gazette'
# The brief an article was written from, kept until it is saved: its scores are the ones the bot checks
BRIEFS = Path(tempfile.gettempdir()) / 'gazette-briefs'


def pushed():
    """The branch's last commit on GitHub, or '' (the bot then reads main)"""
    out = subprocess.run(['git', 'rev-parse', '@{upstream}'], cwd=FOLDER.parent, capture_output=True, text=True)
    return out.stdout.strip() if out.returncode == 0 else ''


def fetch(league='', week=0):
    query = {k: v for k, v in (('league', league), ('week', week), ('ref', league and pushed())) if v}
    request = urllib.request.Request(f'{BOT}/gazette-brief?{urllib.parse.urlencode(query)}', headers={'User-Agent': 'dynasty-hub gazette'})
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)


def issue_path(season, week):
    return FOLDER / f'{season}-week-{week}.json'


def load_issue(season, week):
    path = issue_path(season, week)
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else {'season': season, 'week': week, 'articles': {}}


def prompt_text(brief, issue):
    """The bot's own prompt, with the articles written since (they are only in the file so far) among the used-up ones."""
    known = [e.split(',', 1)[0] for e in brief['earlier'] if f", week {brief['week']}:" in e.split('\n', 1)[0]]
    new = [f"{name}, week {brief['week']}:\n{a['text']}" for name, a in issue['articles'].items() if name != brief['league'] and name not in known]
    earlier = new + brief['earlier']
    avoid = f"\n\n{brief['avoid']}\n\n" + '\n\n---\n\n'.join(earlier) if earlier else ''
    return f"{brief['system']}\n\n=====\n\n{brief['prompt']}{avoid}"


def problems(brief, text):
    """What to look at again before the article goes out."""
    out = []
    words = len(text.split())
    if not 150 <= words <= 400:
        out.append(f'{words} words, the Gazette runs to about 250')
    if not re.match(r'(#+ |\*\*)', text):
        out.append('no bold headline on the first line')
    given = {float(n) for n in re.findall(r'\d+\.\d+', brief['prompt'])}
    other = [n for n in re.findall(r'\d+\.\d+', text) if float(n) not in given]
    if other:
        out.append(f"numbers that aren't in the brief: {', '.join(other)}")
    return out


def brief_file(league):
    return BRIEFS / f"{re.sub(r'[^A-Za-z0-9]+', '-', league)}.json"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('action', nargs='?', choices=['status', 'brief', 'save'], default='status')
    parser.add_argument('league', nargs='?')
    parser.add_argument('article', nargs='?', help='a Markdown file')
    parser.add_argument('--week', type=int, default=0)
    args = parser.parse_args()

    if args.action == 'status':
        for name in fetch()['leagues']:
            b = fetch(name, args.week)
            if b['week'] is None:
                print(f'{name}: nothing due')
            elif b.get('noScores'):
                print(f"{name}: week {b['week']} isn't copied from Reality Sports Online yet")
            elif not b['final']:
                print(f"{name}: week {b['week']} not final" + (f", {len(b['toPlay'])} NFL games to go" if b['toPlay'] else '')
                      + (f", still 0-0: {'; '.join(b['noPoints'])}" if b['noPoints'] else ''))
            else:
                saved = load_issue(b['season'], b['week'])['articles'].get(name)
                fits = saved and saved['board'] == b['board']
                print(f"{name}: week {b['week']}, " + ('on the site' if b['written'] else 'in the file' if fits else 'in the file, but from other scores' if saved else 'to write'))
        return

    if not args.league or (args.action == 'save' and not args.article):
        parser.error(f'{args.action} needs a league' + (' and a file' if args.action == 'save' else ''))
    if args.action == 'brief':
        b = fetch(args.league, args.week)
        if 'leagues' in b:
            sys.exit(f"No league {args.league!r}. The leagues are: {', '.join(b['leagues'])}")
        if not b['final']:
            sys.exit(f"{args.league}: " + ('nothing due' if b['week'] is None else f"week {b['week']} isn't final yet"))
        BRIEFS.mkdir(exist_ok=True)
        brief_file(args.league).write_text(json.dumps(b), encoding='utf-8')
        print(prompt_text(b, load_issue(b['season'], b['week'])))
        return

    path = brief_file(args.league)
    if not path.exists():
        sys.exit(f'Run "brief" for {args.league} first: the article is saved with the scores it was written from')
    b = json.loads(path.read_text(encoding='utf-8'))
    text = Path(args.article).read_text(encoding='utf-8').strip()
    issue = load_issue(b['season'], b['week'])
    issue['articles'][args.league] = {'board': b['board'], 'text': text}
    FOLDER.mkdir(exist_ok=True)
    out = issue_path(b['season'], b['week'])
    out.write_text(json.dumps(issue, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f"Saved in {out.relative_to(FOLDER.parent)} ({len(issue['articles'])} so far)")
    for p in problems(b, text):
        print(f'Look again: {p}')


if __name__ == '__main__':
    main()
