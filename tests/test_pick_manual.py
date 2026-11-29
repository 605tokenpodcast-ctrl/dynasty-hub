"""Tests for scripts/pick_manual.py (user fills applied after automatic pick inference)."""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'scripts'))
import pick_manual  # noqa: E402
import pick_slots  # noqa: E402

OWNER = lambda label: (label.split('(')[-1].rstrip(')') if '(' in label else label).strip().lower()  # noqa: E731


def block(trades):
    return ([['--- TRADE HISTORY (ALL-TIME & ALL SEASONS) ---'],
             ['Season', 'Date', 'Week', 'Teams', 'Trade Breakdown']] + trades)


def fill(**kw):
    base = {
        'pick_id': 'lg|2019|R1|a',
        'league': 'Test League',
        'year': 2019,
        'round': 1,
        'orig': 'a',
        'holder': 'b',
        'player': 'Star (RB)',
        'dates': ['5/1/2019'],
        'anchor_date': '5/1/2019',
        'method': 'manual',
    }
    base.update(kw)
    return base


class ApplyManualFills(unittest.TestCase):
    def test_writes_lineage_on_the_open_pick(self):
        rows = block([
            ['2019', '5/1/2019', 'Week 1', 'A & B',
             'Team A (a) received: [Guy (WR)] <---> Team B (b) received: [2019 Round 1st Pick (originally from Team A (a))]'],
        ])
        applied, conflicts, unmatched = pick_manual.apply_manual_fills(
            rows, OWNER, fills=[fill()], league_name='Test League')
        self.assertEqual(unmatched, [])
        self.assertEqual(conflicts, [])
        self.assertEqual(len(applied), 1)
        self.assertEqual(applied[0]['player'], 'Star (RB)')
        self.assertEqual(applied[0]['method'], 'manual')
        self.assertIn('2019 Round 1st Pick (originally from Team A (a)) -> Resulted in drafting: Star (RB)', rows[2][4])

    def test_writes_on_every_hop_listed_in_dates(self):
        rows = block([
            ['2018', '4/1/2018', 'Week 1', 'A & B',
             'Team B (b) received: [2019 Round 1st Pick (originally from Team A (a))] <---> Team A (a) received: [Guy (WR)]'],
            ['2019', '5/1/2019', 'Week 1', 'B & C',
             'Team C (c) received: [2019 Round 1st Pick (originally from Team A (a))] <---> Team B (b) received: [Pal (WR)]'],
        ])
        applied, conflicts, unmatched = pick_manual.apply_manual_fills(
            rows, OWNER,
            fills=[fill(holder='c', dates=['4/1/2018', '5/1/2019'], anchor_date='4/1/2018')],
            league_name='Test League')
        self.assertEqual((conflicts, unmatched), ([], []))
        self.assertEqual(applied[0]['wrote'], 2)
        self.assertIn('-> Resulted in drafting: Star (RB)', rows[2][4])
        self.assertIn('-> Resulted in drafting: Star (RB)', rows[3][4])

    def test_same_player_already_filled_is_a_noop(self):
        rows = block([
            ['2019', '5/1/2019', 'Week 1', 'A & B',
             'Team A (a) received: [Guy (WR)] <---> Team B (b) received: [2019 Round 1st Pick -> Resulted in drafting: Star (RB)]'],
        ])
        text = rows[2][4]
        applied, conflicts, unmatched = pick_manual.apply_manual_fills(
            rows, OWNER, fills=[fill(orig='')], league_name='Test League')
        self.assertEqual((conflicts, unmatched), ([], []))
        self.assertEqual(applied[0]['wrote'], 0)
        self.assertEqual(rows[2][4], text)

    def test_conflict_keeps_the_automatic_fill(self):
        rows = block([
            ['2019', '5/1/2019', 'Week 1', 'A & B',
             'Team A (a) received: [Guy (WR)] <---> Team B (b) received: [2019 Round 1st Pick (originally from Team A (a)) -> Resulted in drafting: Other (WR)]'],
        ])
        text = rows[2][4]
        applied, conflicts, unmatched = pick_manual.apply_manual_fills(
            rows, OWNER, fills=[fill()], league_name='Test League')
        self.assertEqual(applied, [])
        self.assertEqual(unmatched, [])
        self.assertEqual(len(conflicts), 1)
        self.assertEqual(conflicts[0]['existing'], 'Other (WR)')
        self.assertEqual(rows[2][4], text)

    def test_player_fill_does_not_overwrite_a_removed_pick(self):
        rows = block([
            ['2025', '7/23/2025', 'Week 1', 'A & B',
             'Team A (a) received: [Nothing] <---> Team B (b) received: [2025 Round 4th Pick -> pick removed (league moved to 3 rounds)]'],
        ])
        text = rows[2][4]
        applied, conflicts, unmatched = pick_manual.apply_manual_fills(
            rows, OWNER,
            fills=[fill(year=2025, round=4, orig='a', dates=['7/23/2025'], player='Late Guy (WR)')],
            league_name='Test League')
        self.assertEqual(applied, [])
        self.assertEqual(unmatched, [])
        self.assertEqual(len(conflicts), 1)
        self.assertEqual(conflicts[0]['existing'], 'pick removed')
        self.assertEqual(rows[2][4], text)

    def test_two_fills_same_orig_use_their_dates(self):
        rows = block([
            ['2017', '10/5/2017', 'Week 1', 'A & B',
             'Team A (a) received: [Doug (RB)] <---> Team B (b) received: [2018 Round 1st Pick (originally from Team A (a))]'],
            ['2018', '7/29/2018', 'Week 1', 'A & B',
             'Team A (a) received: [2018 Round 1st Pick] <---> Team B (b) received: [2018 Round 1st Pick (originally from Team A (a))]'],
        ])
        fills = [
            fill(pick_id='lg|2018|R1|a', year=2018, player='Kerryon Johnson (RB)', dates=['10/5/2017'], anchor_date='10/5/2017'),
            fill(pick_id='lg|2018|R1|a|2', year=2018, player='DJ Moore (WR)', dates=['7/29/2018'], anchor_date='7/29/2018'),
        ]
        applied, conflicts, unmatched = pick_manual.apply_manual_fills(
            rows, OWNER, fills=fills, league_name='Test League')
        self.assertEqual((conflicts, unmatched), ([], []))
        self.assertEqual(len(applied), 2)
        self.assertIn('Kerryon Johnson (RB)', rows[2][4])
        self.assertNotIn('DJ Moore (WR)', rows[2][4])
        self.assertIn('DJ Moore (WR)', rows[3][4])
        self.assertNotIn('Kerryon Johnson (RB)', rows[3][4])

    def test_missing_originally_from_uses_the_giver(self):
        rows = block([
            ['2018', '7/29/2018', 'Week 1', 'A & B',
             'Team A (a) received: [2018 Round 1st Pick] <---> Team B (b) received: [2018 Round 1st Pick]'],
        ])
        fills = [
            fill(pick_id='lg|2018|R1|b', year=2018, orig='b', holder='a', player='Saquon Barkley (RB)',
                 dates=['7/29/2018'], anchor_date='7/29/2018'),
            fill(pick_id='lg|2018|R1|a', year=2018, orig='a', holder='b', player='DJ Moore (WR)',
                 dates=['7/29/2018'], anchor_date='7/29/2018'),
        ]
        applied, conflicts, unmatched = pick_manual.apply_manual_fills(
            rows, OWNER, fills=fills, league_name='Test League')
        self.assertEqual((conflicts, unmatched), ([], []))
        self.assertEqual(len(applied), 2)
        self.assertIn('Team A (a) received: [2018 Round 1st Pick -> Resulted in drafting: Saquon Barkley (RB)]', rows[2][4])
        self.assertIn('Team B (b) received: [2018 Round 1st Pick -> Resulted in drafting: DJ Moore (WR)]', rows[2][4])

    def test_other_league_fills_are_ignored(self):
        rows = block([
            ['2019', '5/1/2019', 'Week 1', 'A & B',
             'Team A (a) received: [Guy (WR)] <---> Team B (b) received: [2019 Round 1st Pick (originally from Team A (a))]'],
        ])
        applied, conflicts, unmatched = pick_manual.apply_manual_fills(
            rows, OWNER, fills=[fill(league="Someone else's league")], league_name='Test League')
        self.assertEqual((applied, conflicts, unmatched), ([], [], []))
        self.assertNotIn('Resulted in drafting', rows[2][4])

    def test_merge_records_manual_method(self):
        found = [{'year': 2017, 'round': 1, 'orig': 'a', 'team': 'b', 'player': 'Star (RB)',
                  'confidence': 'manual', 'method': 'manual', 'reason': 'manual fill',
                  'dates': ['5/1/2017'], 'pick_id': 'lg|2017|R1|a'}]
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, 'pick_inferences.json')
            pick_manual.merge_manual(path, "Branden's League", found)
            with open(path, encoding='utf-8') as f:
                saved = json.load(f)
            self.assertIn('manual_pick_fills', saved['_about'])
            self.assertEqual(saved['inferred'][0]['method'], 'manual')
            self.assertEqual(saved['inferred'][0]['pick_id'], 'lg|2017|R1|a')

    def test_same_orig_and_date_split_by_holder(self):
        rows = block([
            ['2018', '5/9/2018', 'Week 1', 'A & C',
             'Team C (c) received: [2018 Round 1st Pick] <---> Team A (a) received: [Jordy (WR)]'],
            ['2018', '5/9/2018', 'Week 1', 'A & B',
             'Team B (b) received: [2018 Round 1st Pick, 2018 Round 3rd Pick] <---> Team A (a) received: [Hyde (RB)]'],
        ])
        fills = [
            fill(pick_id='lg|2018|R1|a', year=2018, orig='a', holder='c', player='Nick Chubb (RB)',
                 dates=['5/9/2018'], anchor_date='5/9/2018'),
            fill(pick_id='lg|2018|R1|a|2', year=2018, orig='a', holder='b', player='Rashaad Penny (RB)',
                 dates=['5/9/2018'], anchor_date='5/9/2018'),
        ]
        applied, conflicts, unmatched = pick_manual.apply_manual_fills(
            rows, OWNER, fills=fills, league_name='Test League')
        self.assertEqual((conflicts, unmatched), ([], []))
        self.assertEqual(len(applied), 2)
        self.assertIn('Team C (c) received: [2018 Round 1st Pick -> Resulted in drafting: Nick Chubb (RB)]', rows[2][4])
        self.assertIn('Team B (b) received: [2018 Round 1st Pick -> Resulted in drafting: Rashaad Penny (RB), 2018 Round 3rd Pick]', rows[3][4])
        self.assertNotIn('Rashaad Penny', rows[2][4])
        self.assertNotIn('Nick Chubb', rows[3][4])


    def test_preserves_auto_single_option_method(self):
        rows = block([
            ['2019', '5/1/2019', 'Week 1', 'A & B',
             'Team A (a) received: [Guy (WR)] <---> Team B (b) received: [2019 Round 1st Pick (originally from Team A (a))]'],
        ])
        applied, conflicts, unmatched = pick_manual.apply_manual_fills(
            rows, OWNER,
            fills=[fill(method='auto-single-option', notes='board slot #3 is Star (RB)')],
            league_name='Test League')
        self.assertEqual((conflicts, unmatched), ([], []))
        self.assertEqual(applied[0]['method'], 'auto-single-option')
        self.assertEqual(applied[0]['confidence'], 'auto-single-option')
        self.assertIn('board slot #3', applied[0]['reason'])
        self.assertIn('Star (RB)', rows[2][4])



    def test_unused_fill_writes_pick_unused_not_a_player(self):
        rows = block([
            ['2021', '10/16/2020', 'Week 6', 'A & B',
             'Team A (a) received: [Guy (WR)] <---> Team B (b) received: [2021 Round 5th Pick (originally from Team A (a))]'],
        ])
        applied, conflicts, unmatched = pick_manual.apply_manual_fills(
            rows, OWNER,
            fills=[fill(pick_id='lg|2021|R5|a', year=2021, round=5, orig='a', holder='b',
                        player='', dates=['10/16/2020'], method='unused')],
            league_name='Test League')
        self.assertEqual((conflicts, unmatched), ([], []))
        self.assertEqual(len(applied), 1)
        self.assertEqual(applied[0]['method'], 'unused')
        self.assertEqual(applied[0]['player'], 'pick unused')
        self.assertIn('2021 Round 5th Pick (originally from Team A (a)) -> pick unused', rows[2][4])
        self.assertNotIn('Resulted in drafting', rows[2][4])

    def test_unused_fill_is_idempotent(self):
        rows = block([
            ['2021', '10/16/2020', 'Week 6', 'A & B',
             'Team A (a) received: [Guy (WR)] <---> Team B (b) received: [2021 Round 5th Pick -> pick unused]'],
        ])
        text = rows[2][4]
        applied, conflicts, unmatched = pick_manual.apply_manual_fills(
            rows, OWNER,
            fills=[fill(pick_id='lg|2021|R5|a', year=2021, round=5, orig='', holder='b',
                        player='', dates=['10/16/2020'], method='unused')],
            league_name='Test League')
        self.assertEqual((conflicts, unmatched), ([], []))
        self.assertEqual(applied[0]['wrote'], 0)
        self.assertEqual(rows[2][4], text)

    def test_player_fill_does_not_overwrite_an_unused_pick(self):
        rows = block([
            ['2021', '10/16/2020', 'Week 6', 'A & B',
             'Team A (a) received: [Guy (WR)] <---> Team B (b) received: [2021 Round 5th Pick -> pick unused]'],
        ])
        text = rows[2][4]
        applied, conflicts, unmatched = pick_manual.apply_manual_fills(
            rows, OWNER,
            fills=[fill(pick_id='lg|2021|R5|a', year=2021, round=5, orig='', holder='b',
                        dates=['10/16/2020'], player='Late Guy (WR)')],
            league_name='Test League')
        self.assertEqual(applied, [])
        self.assertEqual(unmatched, [])
        self.assertEqual(len(conflicts), 1)
        self.assertEqual(conflicts[0]['existing'], 'pick unused')
        self.assertEqual(rows[2][4], text)



    def test_later_hop_without_originally_from_is_still_labeled(self):
        """A retrade often drops 'originally from'; both hops still get the unused (or player) note."""
        rows = block([
            ['2020', '6/19/2020', 'Week 1', 'A & B',
             'Team B (b) received: [2021 Round 3rd Pick] <---> Team A (a) received: [Guy (WR)]'],
            ['2021', '1/26/2021', 'Week 1', 'B & C',
             'Team C (c) received: [2021 Round 3rd Pick] <---> Team B (b) received: [Pal (QB)]'],
        ])
        applied, conflicts, unmatched = pick_manual.apply_manual_fills(
            rows, OWNER,
            fills=[fill(pick_id='lg|2021|R3|a', year=2021, round=3, orig='a', holder='c',
                        player='', dates=['6/19/2020', '1/26/2021'], method='unused')],
            league_name='Test League')
        self.assertEqual((conflicts, unmatched), ([], []))
        self.assertGreaterEqual(applied[0]['wrote'], 2)
        self.assertIn('2021 Round 3rd Pick -> pick unused', rows[2][4])
        self.assertIn('2021 Round 3rd Pick -> pick unused', rows[3][4])




if __name__ == '__main__':
    unittest.main()
