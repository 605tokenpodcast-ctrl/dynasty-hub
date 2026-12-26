"""Reality Sports Online history: scripts/build_rso.py and the rso_history.json it writes.
Run with: python -m unittest discover tests"""
import json
import os
import re
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'scripts'))
import build_rso  # noqa: E402
import league_config  # noqa: E402

LEAGUE = {"name": "Test Auction League", "platform": "rso", "id": "RSO 9", "type": "dynasty",
          "playoff_start_week": {"2024": 3}, "playoff_teams": 6}
TEAMS = ["Ants", "Bears", "Cats", "Dogs", "Elks", "Foxes", "Goats", "Hens"]
OWNERS = {t: f"{t.lower()}_owner" for t in TEAMS}

# Two regular-season weeks, then three playoff weeks. Hens (0-2) get the last playoff spot over Foxes (1-1).
REGULAR = """9 2025 TEAMS|Ants|Bears|Cats|Dogs|Elks|Foxes|Goats|Hens
1|1>8 100-90;2>7 101-80;3>6 102-70;4>5 103.25-60.5
2|1>7 100-91;2>8 110-108;3>5 99-98;4>6 60-61
"""
FIRST_ROUND = "3|3>8 100-120;4>5 90.5-91\n"
LATER_ROUNDS = "4|1>8 80-130;2>5 95-85\n5|1>5 88-70;2>8 111-111.5\n"
STANDINGS = ("ST Bears,2,0,0,211,0,Cats,2,0,0,201,0,Ants,2,0,0,200,0,Dogs,1,1,0,163,0,Foxes,1,1,0,131,0,"
             "Hens,0,2,0,198,0,Goats,0,2,0,171,0,Elks,0,2,0,159,0\n")
FINISHED = REGULAR + FIRST_ROUND + LATER_ROUNDS + STANDINGS


def build(text, owners=OWNERS, league=LEAGUE):
    return build_rso.league_rows(league, build_rso.parse(text), owners)


def section(rows, title):
    """The rows under one '--- TITLE ... ---' marker, without the marker and its column-name row"""
    out, on = [], False
    for r in rows:
        if r[0].startswith('---'):
            on = title in r[0]
        elif on and r[0]:
            out.append(r)
    return out[1:] if title != 'PROFILE' else out


class ParseHistory(unittest.TestCase):
    def test_reads_seasons_games_and_standings(self):
        seasons = build_rso.parse("# a note\n9 2025 TEAMS|Ants|Bears\n1|1>2 100.5-90\nST Ants,1,0,0,101,0,Bears,0,1,0,90,0\n"
                                  "\n9 2024 TEAMS|Bears|Ants\n7|2@1 80-81.25\nST Bears,1,0,0,81,0,Ants,0,1,0,80,0\n")
        self.assertEqual([(s['league'], s['season']) for s in seasons], [('9', 2025), ('9', 2024)])
        self.assertEqual(seasons[0]['games'], [(1, 'Ants', 100.5, 'Bears', 90.0)])
        # Team numbers are per season: 2 is Ants in 2024
        self.assertEqual(seasons[1]['games'], [(7, 'Ants', 80.0, 'Bears', 81.25)])
        self.assertEqual(seasons[0]['standings'], [('Ants', (1, 0, 0), 101.0), ('Bears', (0, 1, 0), 90.0)])

    def test_a_line_it_cannot_read_is_an_error(self):
        for bad in ("1|1>2 100.5\n", "week one\n", "1|1>3 100-90\n"):
            with self.subTest(bad), self.assertRaises(ValueError):
                build_rso.parse("9 2025 TEAMS|Ants|Bears\n" + bad)


class Finishes(unittest.TestCase):
    def finishes(self, text):
        return {r[1]: r[4] for r in section(build(text), 'STANDINGS')}

    def test_finished_season_is_placed_from_the_playoff_games(self):
        # Hens win it all from the last spot; Foxes had the better record but were not in the playoff games
        self.assertEqual(self.finishes(FINISHED), {
            'Hens (hens_owner)': '🏆 League Champion', 'Bears (bears_owner)': '🥈 Runner-Up',
            'Ants (ants_owner)': '🥉 3rd Place', 'Elks (elks_owner)': '4th Place',
            'Cats (cats_owner)': 'Made Playoffs', 'Dogs (dogs_owner)': 'Made Playoffs',
            'Foxes (foxes_owner)': 'Missed Playoffs', 'Goats (goats_owner)': 'Missed Playoffs'})

    def test_after_the_first_round_the_byes_count_as_made(self):
        # Bears and Cats lead the standings, but Cats already played: the byes are Bears and Ants
        got = self.finishes(REGULAR + FIRST_ROUND + STANDINGS)
        self.assertEqual({k.split(' ')[0] for k, v in got.items() if v == 'Made Playoffs'},
                         {'Bears', 'Ants', 'Cats', 'Hens', 'Dogs', 'Elks'})
        self.assertEqual({k.split(' ')[0] for k, v in got.items() if v == 'Missed Playoffs'}, {'Foxes', 'Goats'})

    def test_before_the_playoffs_nobody_is_placed(self):
        self.assertEqual(set(self.finishes(REGULAR + STANDINGS).values()), {'Regular Season'})


class SiteRows(unittest.TestCase):
    def test_rows_look_like_the_synced_leagues(self):
        rows = build(FINISHED)
        self.assertEqual({len(r) for r in rows}, {7})
        self.assertTrue(all(isinstance(c, str) for r in rows for c in r))
        profile = {r[0]: r[1] for r in section(rows, 'PROFILE')}
        self.assertEqual(profile['League Name'], 'Test Auction League')
        self.assertEqual(profile['League ID'], 'RSO 9')
        self.assertEqual(profile['Current Season'], '2025')
        # In RSO's own standings order, with points for added up from the games
        self.assertEqual(section(rows, 'STANDINGS')[0], ['2025', 'Bears (bears_owner)', '2-0', '211.00', '🥈 Runner-Up', '', ''])
        games = section(rows, 'MATCHUPS')
        self.assertEqual(games[0], ['2025', 'Week 1', '1', 'Ants (ants_owner)', '100.00', 'Hens (hens_owner)', '90.00'])
        self.assertEqual(games[4], ['2025', 'Week 2', '1', 'Ants (ants_owner)', '100.00', 'Goats (goats_owner)', '91.00'])
        self.assertEqual(len(games), 14)

    def test_team_named_after_its_manager_is_shown_once(self):
        rows = build(FINISHED, {**OWNERS, 'Ants': 'Ants'})
        self.assertEqual(section(rows, 'MATCHUPS')[0][3], 'Ants')

    def test_newest_season_comes_first(self):
        older = FINISHED.replace('9 2025', '9 2024')
        for text in (FINISHED + '\n' + older, older + '\n' + FINISHED):
            rows = build(text)
            self.assertEqual([r[0] for r in section(rows, 'STANDINGS')], ['2025'] * 8 + ['2024'] * 8)
            self.assertEqual([r[0] for r in section(rows, 'MATCHUPS')], ['2025'] * 14 + ['2024'] * 14)


class Checks(unittest.TestCase):
    """Anything that doesn't add up stops the build instead of reaching the site"""

    def assertStops(self, message, text, **kw):
        with self.assertRaises(ValueError) as e:
            build(text, **kw)
        self.assertIn(message, str(e.exception))

    def test_history_that_does_not_add_up(self):
        self.assertStops('no owner for Goats', FINISHED, owners={k: v for k, v in OWNERS.items() if k != 'Goats'})
        self.assertStops('more than one team', FINISHED, owners={**OWNERS, 'Goats': 'ants_owner'})
        self.assertStops('record', FINISHED.replace('Ants,2,0,0', 'Ants,1,1,0'))
        self.assertStops('points', FINISHED.replace('Ants,2,0,0,200', 'Ants,2,0,0,215'))
        self.assertStops('week 2', FINISHED.replace(';4>6 60-61', ''))
        self.assertStops('2025 twice', FINISHED + '\n' + FINISHED)

    def test_playoffs_that_do_not_add_up(self):
        self.assertStops('playoff', FINISHED.replace(';2>5 95-85', ''))
        self.assertStops('tie', FINISHED.replace('111-111.5', '111-111'))

    def test_a_playoff_tie_needs_the_leagues_ruling(self):
        # RSO doesn't send the better seed on, so nobody can tell from the scores
        tie = FINISHED.replace('3|3>8 100-120', '3|3>8 120-120')
        ruled = lambda week, name: {**LEAGUE, 'playoff_ties': [{'season': 2025, 'week': week, 'moved_on': name}]}  # noqa: E731
        self.assertStops('playoff_ties', tie)
        self.assertStops('playoff_ties', tie, league=ruled(4, 'hens_owner'))   # another week's
        self.assertStops('playoff_ties', tie, league=ruled(3, 'dogs_owner'))   # a team that wasn't in the tie
        self.assertEqual(section(build(tie, league=ruled(3, 'hens_owner')), 'STANDINGS'), section(build(FINISHED), 'STANDINGS'))
        final = {r[1]: r[4] for r in section(build(FINISHED.replace('111-111.5', '111-111'), league=ruled(5, 'bears_owner')), 'STANDINGS')}
        self.assertEqual((final['Bears (bears_owner)'], final['Hens (hens_owner)']), ('🏆 League Champion', '🥈 Runner-Up'))

    def test_manager_name_the_site_would_change(self):
        # An alias would turn this name into someone else on the site
        self.assertStops('andylang1031', FINISHED, owners={**OWNERS, 'Ants': 'andylang1031'})


class SavedHistory(unittest.TestCase):
    """The real leagues: rso/*.txt -> rso_history.json, against RSO's own all-time pages (read 2026-12-24)"""

    @classmethod
    def setUpClass(cls):
        with open(build_rso.OUT_FILE, encoding='utf-8') as f:
            cls.saved = json.load(f)
        cls.seasons = build_rso.load_seasons()

    def test_saved_file_is_the_build_of_the_history_files(self):
        self.assertEqual(self.saved, build_rso.build(), 'run python scripts/build_rso.py')

    def test_every_rso_league_is_there_once(self):
        self.assertEqual(list(self.saved), [lg['name'] for lg in league_config.leagues('rso')])
        seasons = {name: sorted({int(r[0]) for r in section(rows, 'STANDINGS')}) for name, rows in self.saved.items()}
        self.assertEqual(seasons, {'South Dakota Auction League': list(range(2017, 2027)),
                                   'Sioux Falls Fantasy Addicts': list(range(2020, 2027)), 'Winner_take_all': [2026]})

    def test_champions(self):
        champs = {name: {int(r[0]): r[1] for r in section(rows, 'STANDINGS') if 'Champion' in r[4]} for name, rows in self.saved.items()}
        self.assertEqual(champs['South Dakota Auction League'], {
            2017: 'Fish (DerrickFish)', 2018: 'Osirus (Keith)', 2019: 'Inside Insight (InsideInsightt)',
            2020: 'Teabaggers (Wade55720)', 2021: 'Inside Insight (InsideInsightt)', 2022: 'Smokers Haven',
            2023: 'Inside Insight (InsideInsightt)', 2024: 'Donkey Puncher (tokenwhiteguy)', 2025: 'DarkStar Dragons (StahTee)'})
        self.assertEqual(champs['Sioux Falls Fantasy Addicts'], {
            2020: 'House Gordon (HouseGordon)', 2021: 'Smokers Haven', 2022: 'Burnt cookies (Burntcooks)',
            2023: 'Green solutions victory (tokenwhiteguy)', 2024: 'Commish (JayLeno)', 2025: 'Green solutions Dynasty (tokenwhiteguy)'})
        self.assertEqual(champs['Winner_take_all'], {})

    # RSO's all-time page, per team slot through 2025 (a slot keeps its history when the owner changes):
    # regular-season record, playoff record, and Smokers Haven's record against it with playoffs
    ALL_TIME = {
        '3466': {1: ('52-70', '4-3', None), 2: ('80-42', '5-12', '6-11'), 3: ('57-65', '7-4', '5-9'), 4: ('54-68', '9-5', '6-4'),
                 5: ('54-68', '4-1', '5-5'), 6: ('52-70', '4-4', '5-5'), 7: ('78-44', '8-3', '7-13'), 8: ('69-53', '6-6', '3-6'),
                 9: ('62-60', '1-5', '5-5'), 10: ('64-58', '2-4', '3-6'), 11: ('61-61', '2-5', '4-6'), 12: ('49-73', '2-2', '7-3')},
        '5149': {1: ('34-47', '3-1', '5-1'), 2: ('45-35-1', '1-5', '5-2'), 3: ('52-28-1', '7-6', '7-7'), 4: ('53-28', '4-5', None),
                 5: ('51-30', '5-5', '5-6'), 6: ('35-46', '2-1', '5-2'), 7: ('40-41', '0-4', '4-2'), 8: ('26-55', '2-1', '5-2'),
                 9: ('32-48-1', '2-2', '6-1'), 10: ('45-36', '3-1', '6-6'), 11: ('46-35', '7-4', '4-3'), 12: ('25-55-1', '0-1', '5-1')},
    }

    def test_all_time_records_match_rso(self):
        for number, expected in self.ALL_TIME.items():
            league = next(lg for lg in league_config.leagues('rso') if lg['id'] == f'RSO {number}')
            smokers = 1 if number == '3466' else 4
            regular, playoffs, against = ({n: [0, 0, 0] for n in expected} for _ in range(3))
            for s in self.seasons:
                if s['league'] != number or s['season'] > 2025:
                    continue
                slot = {t: i + 1 for i, t in enumerate(s['teams'])}
                for week, a, pa, b, pb in s['games']:
                    book = regular if week < league_config.playoff_start(league, s['season']) else playoffs
                    for me, my, opp, op in ((a, pa, b, pb), (b, pb, a, pa)):
                        res = 0 if my > op else 1 if my < op else 2
                        book[slot[me]][res] += 1
                        if slot[me] == smokers:
                            against[slot[opp]][res] += 1
            rec = lambda r: league_config.record_str(*r)  # noqa: E731
            for n, (reg, po, vs) in expected.items():
                with self.subTest(f'{number} slot {n}'):
                    self.assertEqual((rec(regular[n]), rec(playoffs[n])), (reg, po))
                    if vs:
                        self.assertEqual(rec(against[n]), vs)

    def test_no_email_addresses(self):
        # RSO's owner pages show members' emails; this repo is public
        folder = build_rso.HISTORY_DIR
        for name in sorted(os.listdir(folder)) + [build_rso.OUT_FILE]:
            with open(os.path.join(folder, name), encoding='utf-8') as f:
                self.assertIsNone(re.search(r'[\w.+-]+@[\w-]+\.\w+', f.read()), name)


class LiveLeagues(unittest.TestCase):
    def test_workers_only_get_leagues_with_a_live_feed(self):
        import worker_config
        live = worker_config.live_leagues()
        self.assertEqual({lg['platform'] for lg in live}, {'sleeper', 'fleaflicker'})
        self.assertIn("Branden's League", [lg['name'] for lg in live])
        self.assertNotIn('Hail Mary Jane Congregation (Fleaflicker era)', [lg['name'] for lg in live])

    def test_the_league_bot_knows_which_playoff_games_count(self):
        import worker_config
        rules = {lg['name']: lg for lg in league_config.leagues()}
        self.assertEqual([lg['name'] for lg in worker_config.bot_leagues()][-3:], [lg['name'] for lg in league_config.leagues('rso')])
        for lg in worker_config.bot_leagues():
            for key in ('playoff_start_week', 'playoff_teams', 'third_place_game'):
                self.assertEqual(lg[key], rules[lg['name']][key], f"{lg['name']}: {key}")

    def test_a_league_without_playoff_rules_gets_the_sites_defaults(self):
        import worker_config
        new = {'name': 'New', 'id': '1', 'platform': 'sleeper', 'type': 'dynasty'}
        with mock.patch.object(worker_config.league_config, 'leagues', side_effect=lambda platform=None: [] if platform else [new]):
            self.assertEqual(worker_config.bot_leagues(), [{'name': 'New', 'id': '1', 'platform': 'sleeper',
                                                            'playoff_start_week': {}, 'playoff_teams': 6, 'third_place_game': True}])


if __name__ == '__main__':
    unittest.main()
