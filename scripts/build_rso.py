"""Build rso_history.json: the Reality Sports Online (RSO) leagues, as rows like the ones the syncs write.

RSO has no public data feed, so these leagues can't sync. Their seasons are copied from RSO's league pages into
rso/*.txt, and this script turns them into standings and matchups the site reads next to sleeper_leagues_master.json.
Run it after changing anything in rso/:  python scripts/build_rso.py

One block per season in rso/*.txt (blank lines and # notes are skipped):
    3466 2025 TEAMS|Smokers Haven|No Rings Just Bling|...   RSO league number, season, the teams (numbered from 1)
    1|1>2 137.14-127.56;3>4 105.08-90.3;...                 week|games: team numbers and their scores (1@2 also works)
    ST Kronik,12,2,0,1662,0,...                             RSO's own standings: team,W,L,T,points,waiver order
rso/owners.json says which manager runs each team. Playoff finishes come from the playoff games, and every season is
checked against RSO's standings: anything that doesn't add up stops the build.
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import league_config  # noqa: E402

HISTORY_DIR = os.path.join(league_config.ROOT, 'rso')
OWNERS_FILE = os.path.join(HISTORY_DIR, 'owners.json')
OUT_FILE = os.path.join(league_config.ROOT, 'rso_history.json')

PLAYOFF_GAMES = 2      # a week: quarter-finals (top two sit out), semi-finals, then the title and 3rd-place games
POINTS_MARGIN = 1.0    # RSO rounds its season totals

TEAMS_LINE = re.compile(r'(\d+) (\d{4}) TEAMS\|(.+)')
WEEK_LINE = re.compile(r'(\d+)\|(.+)')
GAME = re.compile(r'(\d+)[>@](\d+) (\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)')


def parse(text):
    """[{league, season, teams, games: [(week, team, score, team, score)], standings: [(team, (w, l, t), points)]}]"""
    seasons = []
    for number, line in enumerate(text.splitlines(), 1):
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        head, week = TEAMS_LINE.fullmatch(line), WEEK_LINE.fullmatch(line)
        try:
            if head:
                seasons.append({'league': head[1], 'season': int(head[2]), 'teams': head[3].split('|'), 'games': [], 'standings': []})
            elif week:
                teams = seasons[-1]['teams']
                for pairing in week[2].split(';'):
                    a, b, pa, pb = GAME.fullmatch(pairing).groups()
                    seasons[-1]['games'].append((int(week[1]), teams[int(a) - 1], float(pa), teams[int(b) - 1], float(pb)))
            elif line.startswith('ST '):
                cells = line[3:].split(',')
                seasons[-1]['standings'] = [(t, (int(w), int(l), int(d)), float(pts))
                                            for t, w, l, d, pts, _ in zip(*[iter(cells)] * 6, strict=True)]
            else:
                raise ValueError
        except (AttributeError, IndexError, ValueError):
            raise ValueError(f"line {number} is not a season, week or standings line: {line[:80]}") from None
    return seasons


def tie_winners(league, season, owners):
    """Week -> the teams that moved on after a tie, from playoff_ties in leagues.json (RSO doesn't go by the better seed)"""
    out = {}
    for tie in league.get('playoff_ties', []):
        if tie['season'] == season['season']:
            out.setdefault(tie['week'], set()).update(t for t in season['teams'] if owners.get(t) == tie['moved_on'])
    return out


def winner(game, what, ties):
    week, a, pa, b, pb = game
    if pa != pb:
        return a if pa > pb else b
    moved_on = ties.get(week, set()) & {a, b}
    if len(moved_on) != 1:
        raise ValueError(f"tie in the {what} (week {week}): {a} {pa:g}, {b} {pb:g}. Add who moved on to playoff_ties in leagues.json")
    return moved_on.pop()


def finishes(season, start, spots, ties):
    """Playoff finish of every team, from the playoff games themselves: RSO's last spots don't always go to the
    next team in the standings, so records alone can't tell who made it."""
    rounds = {}
    for g in season['games']:
        if g[0] >= start:
            rounds.setdefault(g[0] - start, []).append(g)
    if not rounds:
        return dict.fromkeys(season['teams'], 'Regular Season')
    for g in rounds[0]:
        winner(g, 'quarter-finals', ties)   # only to stop at a tie nobody has decided
    field = [t for games in rounds.values() for g in games for t in (g[1], g[3])]
    if 1 not in rounds:   # only the first round so far: the teams sitting it out are the best of the rest
        field += [t for t, _, _ in season['standings'] if t not in field][:spots - len(field)]
    out = {t: 'Made Playoffs' if t in field else 'Missed Playoffs' for t in season['teams']}
    if 2 in rounds:
        finalists = {winner(g, 'semi-finals', ties) for g in rounds[1]}
        third, title = sorted(rounds[2], key=lambda g: {g[1], g[3]} == finalists)
        if {title[1], title[3]} != finalists:
            raise ValueError(f"no game between the semi-final winners in playoff week {title[0]}")
        for game, what, places in ((title, 'title game', ('🏆 League Champion', '🥈 Runner-Up')),
                                   (third, '3rd-place game', ('🥉 3rd Place', '4th Place'))):
            won = winner(game, what, ties)
            out[won], out[game[3] if won == game[1] else game[1]] = places
    return out


def season_totals(season, start):
    """Team -> [wins, losses, ties, points] over the regular season"""
    totals = {t: [0, 0, 0, 0.0] for t in season['teams']}
    for week, a, pa, b, pb in season['games']:
        if week < start:
            for team, mine, theirs in ((a, pa, pb), (b, pb, pa)):
                totals[team][0 if mine > theirs else 1 if mine < theirs else 2] += 1
                totals[team][3] += mine
    return totals


def check_season(season, start, totals):
    """Every team plays once a week, and the games add up to RSO's standings"""
    weeks = {}
    for g in season['games']:
        weeks.setdefault(g[0], []).append(g)
    for week in range(1, max(weeks) + 1):
        games = weeks.get(week, [])
        teams = {t for g in games for t in (g[1], g[3])}
        expected = PLAYOFF_GAMES if week >= start else len(season['teams']) // 2
        if len(games) != expected or len(teams) != 2 * expected:
            raise ValueError(f"{'playoff ' if week >= start else ''}week {week} has {len(games)} games for {len(teams)} teams, not {expected}")
    if sorted(t for t, _, _ in season['standings']) != sorted(season['teams']):
        raise ValueError("the standings don't list the same teams")
    for team, record, points in season['standings']:
        *mine, total = totals[team]
        if tuple(mine) != record:
            raise ValueError(f"{team}'s record is {league_config.record_str(*mine)} in the games, {league_config.record_str(*record)} on RSO")
        if abs(total - points) > POINTS_MARGIN:
            raise ValueError(f"{team}'s points are {total:.2f} in the games, {points:g} on RSO")


def team_labels(season, owners, aliases):
    """Team -> "Team Name (manager)", the label every tab reads the manager from"""
    labels, managers = {}, set()
    for team in season['teams']:
        owner = owners.get(team)
        if not owner:
            raise ValueError(f"no owner for {team}: add the team to {os.path.relpath(OWNERS_FILE, league_config.ROOT)}")
        if owner in managers:
            raise ValueError(f"{owner} has more than one team")
        managers.add(owner)
        labels[team] = team if team == owner else f"{team} ({owner})"
        seen = league_config.master_owner(labels[team], aliases)
        if seen != owner:
            raise ValueError(f"{labels[team]} would count as {seen} on the site")
    return labels


def league_rows(league, seasons, owners):
    """The site's rows for one league (its leagues.json entry), newest season first"""
    aliases = league_config.manager_aliases()
    seasons = sorted(seasons, key=lambda s: -s['season'])
    standings, matchups = [], []
    for i, season in enumerate(seasons):
        year, start = str(season['season']), league_config.playoff_start(league, season['season'])
        try:
            if i and seasons[i - 1]['season'] == season['season']:
                raise ValueError(f"{year} twice in the history files")
            totals = season_totals(season, start)
            check_season(season, start, totals)
            labels = team_labels(season, owners, aliases)
            finish = finishes(season, start, league['playoff_teams'], tie_winners(league, season, owners))
        except ValueError as e:
            raise ValueError(f"{league['name']} {year}: {e}") from None
        for team, record, _ in season['standings']:
            standings.append([year, labels[team], league_config.record_str(*record), f"{totals[team][3]:.2f}", finish[team]])
        ids = {}
        for week, a, pa, b, pb in sorted(season['games'], key=lambda g: g[0]):
            ids[week] = ids.get(week, 0) + 1
            matchups.append([year, f"Week {week}", str(ids[week]), labels[a], f"{pa:.2f}", labels[b], f"{pb:.2f}"])
    newest = seasons[0]
    rows = [
        ['--- LEAGUE PROFILE ---'],
        ['League Name', league['name']],
        ['League ID', league['id']],
        ['League Type', league['type'].title()],
        ['Current Season', str(newest['season'])],
        ['Source', 'Reality Sports Online (copied by hand, no live updates)'],
        ['Results Through', f"{newest['season']} Week {max(g[0] for g in newest['games'])}"],
        [''],
        ['--- PAST SEASONS STANDINGS & CHAMPIONS ---'],
        ['Season', 'Team / Manager', 'Record', 'Points For (PF)', 'Playoff Finish / Placement'],
        *standings,
        [''],
        ['--- ALL-TIME MATCHUPS & SCHEDULE (ALL SEASONS) ---'],
        ['Season', 'Week', 'Matchup ID', 'Team 1', 'Team 1 Score', 'Team 2', 'Team 2 Score'],
        *matchups,
    ]
    return [r + [''] * (7 - len(r)) for r in rows]


def load_seasons():
    """Every season in rso/*.txt"""
    seasons = []
    for name in sorted(os.listdir(HISTORY_DIR)):
        if name.endswith('.txt'):
            with open(os.path.join(HISTORY_DIR, name), encoding='utf-8') as f:
                try:
                    seasons += parse(f.read())
                except ValueError as e:
                    raise ValueError(f"{name}: {e}") from None
    return seasons


def build():
    """{league name: rows} for every league in leagues.json with platform "rso" (its id is "RSO <league number>")"""
    seasons = load_seasons()
    with open(OWNERS_FILE, encoding='utf-8') as f:
        owners = json.load(f)
    leagues = {lg['id'].split()[-1]: lg for lg in league_config.leagues('rso')}
    if set(leagues) != {s['league'] for s in seasons}:
        raise ValueError(f"leagues.json lists RSO leagues {sorted(leagues)}, the history files have {sorted({s['league'] for s in seasons})}")
    return {lg['name']: league_rows(lg, [s for s in seasons if s['league'] == number], owners.get(number, {}))
            for number, lg in leagues.items()}


def save(history):
    """One row per line, so a change to a season is readable in a diff"""
    line = lambda x: json.dumps(x, ensure_ascii=False)  # noqa: E731
    blocks = [f" {line(name)}: [\n" + ',\n'.join('  ' + line(r) for r in rows) + '\n ]' for name, rows in history.items()]
    with open(OUT_FILE, 'w', encoding='utf-8') as f:
        f.write('{\n' + ',\n'.join(blocks) + '\n}\n')


if __name__ == '__main__':
    history = build()
    save(history)
    print('rso_history.json: ' + ', '.join(f"{name} ({len(rows)} rows)" for name, rows in history.items()))
