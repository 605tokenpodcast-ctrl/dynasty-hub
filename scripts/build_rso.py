"""Build rso_history.json: the Reality Sports Online (RSO) leagues, as rows like the ones the syncs write.

RSO has no public data feed, so these leagues can't sync. Their seasons are copied from RSO's league pages into
rso/*.txt, and this script turns them into standings, matchups and trades the site reads next to
sleeper_leagues_master.json. Run it after changing anything in rso/:  python scripts/build_rso.py

One block per season in rso/<league number>.txt and rso/2026.txt (blank lines and # notes are skipped):
    3466 2025 TEAMS|Smokers Haven|No Rings Just Bling|...   RSO league number, season, the teams (numbered from 1)
    1|1>2 137.14-127.56;3>4 105.08-90.3;...                 week|games: team numbers and their scores (1@2 also works)
    ST Kronik,12,2,0,1662,0,...                             RSO's own standings: team,W,L,T,points,waiver order
One line per trade in rso/trades.txt, with what each team got (league|season|week|date|teams):
    3466|2026|10|2026-11-10|Smokers Haven: Keaton Mitchell (RB), 2027 R3|Leno: Zach Charbonnet (RB)
    A pick that has been used has its number: "2023 R1 #2" is pick 1.02 of rso/drafts.txt, "2024 R3 #2/7" one of those two.
    "2023 R1 #2 via Fish" was Fish's pick to begin with, not the pick of the team that gives it away here.
One line per contract of a traded player in rso/contracts.txt (league|first season|player|years|total pay):
    3466|2026|Keaton Mitchell|3|13787497                    a+b+c = the pay of every year, ~ = the pay is a guess
One line per pick of every rookie draft in rso/drafts.txt (league|draft|pick|drafted by|player):
    3466|2023|1.02|Smokers Haven|Anthony Richardson (QB)    nobody = never used, "X (WR) or Y (WR)" = one of these
rso/owners.json says which manager runs each team. Playoff finishes come from the playoff games, and every season is
checked against RSO's standings: anything that doesn't add up stops the build.
"""
import datetime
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

TRADES_FILE = os.path.join(HISTORY_DIR, 'trades.txt')
CONTRACTS_FILE = os.path.join(HISTORY_DIR, 'contracts.txt')
DRAFTS_FILE = os.path.join(HISTORY_DIR, 'drafts.txt')
SALARY_SHARES = {1: (1,), 2: (.49, .51), 3: (.94 / 3, 1 / 3, 1.06 / 3), 4: (.22, .24, .26, .28)}   # what RSO pays each year

TEAMS_LINE = re.compile(r'(\d+) (\d{4}) TEAMS\|(.+)')
WEEK_LINE = re.compile(r'(\d+)\|(.+)')
GAME = re.compile(r'(\d+)[>@](\d+) (\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)')
CONTRACT_LINE = re.compile(r'(\d+)\|(\d{4})\|([^|]+)\|([1-4])\|(~?)(\d+(?:\+\d+)*)')
DRAFT_LINE = re.compile(r'(\d+)\|(\d{4})\|([1-9])\.(\d\d)\|([^|]+)\|([^|]+)')
PLAYER = re.compile(r'([^(),]+) \(([A-Z]+)\)')
PICK = re.compile(r'(\d{4}) R([1-9])(?: #(\d+(?:/\d+)*))?(?: via (.+))?')   # "2023 R1 #2 via Fish", "2024 R3 #2/7" = one of these
ORDINALS = {'1': '1st', '2': '2nd', '3': '3rd'}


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


def data_lines(text):
    """(line number, line) without the blank lines and notes"""
    lines = ((number, line.strip()) for number, line in enumerate(text.splitlines(), 1))
    return [(number, line) for number, line in lines if line and not line.startswith('#')]


def parse_trades(text):
    """[{league, season, week, date, sides: [(team, [items])]}], in the order of the file"""
    trades = []
    for number, line in data_lines(text):
        try:
            league, season, week, date, *sides = line.split('|')
            sides = [tuple(side.split(': ', 1)) for side in sides]
            trades.append({'league': league, 'season': int(season), 'week': int(week), 'date': datetime.date.fromisoformat(date),
                           'sides': [(team, [] if items == 'nothing' else items.split(', ')) for team, items in sides]})
            if len(sides) != 2:
                raise ValueError('a trade is between two teams')
        except ValueError as e:
            raise ValueError(f"line {number} is not a trade ({e}): {line[:80]}") from None
    return trades


def parse_contracts(text):
    """(league, player) -> [(first season, years, pay of each year, whether the pay is a guess)], oldest first"""
    contracts = {}
    for number, line in data_lines(text):
        m = CONTRACT_LINE.fullmatch(line)
        years, pay = int(m[4]) if m else 0, [int(x) for x in m[6].split('+')] if m else []
        if len(pay) == 1:
            pay = [pay[0] * share for share in SALARY_SHARES[years]]
        if not m or len(pay) != years:
            raise ValueError(f"line {number} is not a contract: {line[:80]}")
        contracts.setdefault((m[1], m[3]), []).append((int(m[2]), years, pay, bool(m[5])))
    return {k: sorted(v, key=lambda c: c[0]) for k, v in contracts.items()}


def contract_text(contracts, season):
    """What a player is paid from that season on: "$4,174,164 / $4,666,667 through 2027", with "about" when it is a
    guess. None when no contract covers the season"""
    running = [c for c in contracts if c[0] <= season < c[0] + c[1]]
    if not running:
        return None
    first, years, pay, guess = running[-1]
    return f"{'about ' if guess else ''}{' / '.join(f'${p:,.0f}' for p in pay[season - first:])} through {first + years - 1}"


def parse_drafts(text):
    """(league, season, round, slot) -> [players]: none when the pick wasn't used, several when it is one of them"""
    drafts = {}
    for number, line in data_lines(text):
        m = DRAFT_LINE.fullmatch(line)
        players = m[6].split(' or ') if m and m[6] != 'nobody' else []
        key = m and (m[1], int(m[2]), int(m[3]), int(m[4]))
        if not m or key in drafts or not all(PLAYER.fullmatch(p) for p in players):
            raise ValueError(f"line {number} is not a draft pick, or it is there twice: {line[:80]}")
        drafts[key] = players
    return drafts


def pick_text(pick, league, labels, drafts):
    """A traded pick as the synced leagues name theirs, with the player it turned into (see PICK)"""
    year, rnd, slots, via = pick.groups()
    out = f"{year} Round {ORDINALS.get(rnd, rnd + 'th')} Pick"
    if via:
        if via not in labels:
            raise ValueError(f"{pick[0]}: {via} is not a team of that season")
        out += f" (originally from {labels[via]})"
    if not slots:
        return out
    found = [drafts.get((league, int(year), int(rnd), int(slot))) for slot in slots.split('/')]
    if None in found:
        raise ValueError(f"{pick[0]}: that pick is not in {os.path.basename(DRAFTS_FILE)}")
    players = list(dict.fromkeys(p for drafted in found for p in drafted))
    if not players:
        return f"{out} -> pick unused"
    return f"{out} -> {'Resulted in drafting' if len(players) == 1 else 'Drafted one of'}: {' or '.join(players)}"


def trade_rows(trades, seasons, owners, contracts, drafts):
    """The Trade Log's rows, newest first. The last column has the contracts of the players as they stood that season"""
    aliases = league_config.manager_aliases()
    labels = {s['season']: team_labels(s, owners, aliases) for s in seasons}
    rows = []
    for trade in sorted(trades, key=lambda t: t['date'], reverse=True):
        season, teams = trade['season'], [team for team, _ in trade['sides']]
        what = f"trade of {trade['date']}"
        if season not in labels:
            raise ValueError(f"{what}: no season {season} in the history files")
        for team in teams:
            if team not in labels[season]:
                raise ValueError(f"{what}: {team} is not a team of {season}")
        if teams[0] == teams[1]:
            raise ValueError(f"{what}: a trade is between two teams, not {teams[0]} twice")
        got, deals = [], []
        for team, items in trade['sides']:
            names = []
            for item in sorted(items, key=lambda x: x if PICK.fullmatch(x) else ''):   # players first, then the next picks
                player, pick = PLAYER.fullmatch(item), PICK.fullmatch(item)
                if not player and not pick:
                    raise ValueError(f"{what}: {item} is neither a player with a position nor a pick")
                try:
                    names.append(item if player else pick_text(pick, trade['league'], labels[season], drafts))
                except ValueError as e:
                    raise ValueError(f"{what}: {e}") from None
                deal = player and contract_text(contracts.get((trade['league'], player[1]), []), season)
                if deal:
                    deals.append(f"{item}: {deal}")
            got.append(f"{labels[season][team]} received: [{', '.join(names) or 'Nothing'}]")
        date = trade['date']
        rows.append([str(season), f"{date.month}/{date.day}/{date.year}", f"Week {trade['week']}",
                     ' & '.join(labels[season][t] for t in teams), ' <---> '.join(got), '; '.join(deals)])
    return rows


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


def league_rows(league, seasons, owners, trades=(), contracts=None, drafts=None):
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
    try:
        traded = trade_rows(trades, seasons, owners, contracts or {}, drafts or {})
    except ValueError as e:
        raise ValueError(f"{league['name']}: {e}") from None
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
    if traded:
        rows += [
            [''],
            ['--- TRADE HISTORY (ALL-TIME & ALL SEASONS) ---'],
            ['Season', 'Date', 'Week', 'Teams Involved', 'Trade Breakdown', 'Contracts'],
            *traded,
        ]
    return [r + [''] * (7 - len(r)) for r in rows]


def load(path, parser):
    with open(path, encoding='utf-8') as f:
        try:
            return parser(f.read())
        except ValueError as e:
            raise ValueError(f"{os.path.basename(path)}: {e}") from None


def load_seasons():
    """Every season in rso/*.txt"""
    files = [os.path.join(HISTORY_DIR, name) for name in sorted(os.listdir(HISTORY_DIR)) if name.endswith('.txt')]
    return [season for path in files if path not in (TRADES_FILE, CONTRACTS_FILE, DRAFTS_FILE) for season in load(path, parse)]


def build():
    """{league name: rows} for every league in leagues.json with platform "rso" (its id is "RSO <league number>")"""
    seasons, trades = load_seasons(), load(TRADES_FILE, parse_trades)
    contracts, drafts = load(CONTRACTS_FILE, parse_contracts), load(DRAFTS_FILE, parse_drafts)
    with open(OWNERS_FILE, encoding='utf-8') as f:
        owners = json.load(f)
    leagues = {lg['id'].split()[-1]: lg for lg in league_config.leagues('rso')}
    if set(leagues) != {s['league'] for s in seasons}:
        raise ValueError(f"leagues.json lists RSO leagues {sorted(leagues)}, the history files have {sorted({s['league'] for s in seasons})}")
    unknown = {t['league'] for t in trades} - set(leagues)
    if unknown:
        raise ValueError(f"trades of leagues that aren't in leagues.json: {sorted(unknown)}")
    return {lg['name']: league_rows(lg, [s for s in seasons if s['league'] == number], owners.get(number, {}),
                                    [t for t in trades if t['league'] == number], contracts, drafts)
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
