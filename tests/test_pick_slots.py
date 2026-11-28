"""Tests for scripts/pick_slots.py (open traded picks settled from a rookie draft board's slots)."""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'scripts'))
import pick_slots  # noqa: E402

OWNER = lambda label: (label.split('(')[-1].rstrip(')') if '(' in label else label).strip().lower()  # noqa: E731
TEAMS = ['a', 'b', 'c', 'd']


def team(t):
    return f'Team {t.upper()} ({t})'


def draft(year, rounds, own=None, traded=None):
    """Board rows of a linear draft among TEAMS: slot = position in TEAMS. `traded` {(round, original owner): (team that made it)}.
    Own picks have a blank Original Owner column; traded picks carry the original owner."""
    traded = traded or {}
    rows = []
    for rd in range(1, rounds + 1):
        for slot, t in enumerate(TEAMS, 1):
            maker = traded.get((rd, t), t)
            rows.append([str(year), 'Rookie', str(rd), str((rd - 1) * len(TEAMS) + slot), team(maker), f'Pl{rd}{t.upper()} (WR)', team(t) if maker != t else '', ''])
    return rows


def block(trades, drafts, lineups=()):
    return ([['--- TRADE HISTORY (ALL-TIME & ALL SEASONS) ---'], ['Season', 'Date', 'Week', 'Teams', 'Trade Breakdown']] + trades
            + [['--- WEEKLY LINEUPS & OPTIMAL SCORES (ALL SEASONS) ---'], ['Season', 'Week', 'Team / Manager', 'Score', 'Opt', 'Starters', 'Bench']] + list(lineups)
            + [['--- DRAFT HISTORY (ALL SEASONS) ---'], ['Season', 'Draft', 'Round', 'Pick', 'Team / Manager', 'Player', 'Original Owner', 'Notes']] + drafts)


def trade(date, season, receiver, giver, pick_text):
    return [str(season), date, 'Week 1', f'{receiver} & {giver}', f'{team(receiver)} received: [{pick_text}] <---> {team(giver)} received: [Guy (RB)]']


class DraftSlot(unittest.TestCase):
    def test_direct_trade_filled_from_the_slot(self):
        # b's round 2 pick (slot 2 = pick 6) was traded to c; c made pick 6 -> Pl2B
        rows = block([trade('5/1/2020', 2020, 'c', 'b', '2020 Round 2nd Pick')], draft(2020, 2, traded={(2, 'b'): 'c'}))
        found = pick_slots.infer_from_slots(rows, OWNER)
        self.assertEqual([(f['round'], f['orig'], f['team'], f['player'], f['confidence'], f['method']) for f in found],
                         [(2, 'b', 'c', 'Pl2B (WR)', 'high', 'draft-slot')])
        self.assertIn('2020 Round 2nd Pick -> Resulted in drafting: Pl2B (WR)', rows[2][4])

    def test_board_that_contradicts_itself_is_not_trusted(self):
        board = draft(2020, 2, traded={(2, 'b'): 'c'})
        board[5][6] = ''    # c's row now reads as c's own pick, at slot 2 although c's own slot is 3
        rows = block([trade('5/1/2020', 2020, 'c', 'b', '2020 Round 2nd Pick')], board)
        self.assertEqual(pick_slots.infer_from_slots(rows, OWNER), [])

    def test_pick_that_moved_on_is_followed_to_the_team_that_made_it(self):
        rows = block([trade('5/1/2020', 2020, 'c', 'b', '2020 Round 2nd Pick (originally from Team B (b))'),
                      trade('5/2/2020', 2020, 'd', 'c', '2020 Round 2nd Pick (originally from Team B (b))')],
                     draft(2020, 2, traded={(2, 'b'): 'd'}))
        found = pick_slots.infer_from_slots(rows, OWNER)
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]['dates'], ['5/1/2020', '5/2/2020'])
        self.assertEqual(sum('Resulted in drafting: Pl2B (WR)' in str(r[4:5]) for r in rows), 2)

    def test_pick_made_by_someone_else_is_not_filled(self):
        # the trade says c got b's pick, but the board has b making it: leave the trade alone
        rows = block([trade('5/1/2020', 2020, 'c', 'b', '2020 Round 2nd Pick')], draft(2020, 2))
        self.assertEqual(pick_slots.infer_from_slots(rows, OWNER), [])
        self.assertNotIn('Resulted', rows[2][4])

    def test_pick_already_named_is_left_alone(self):
        rows = block([trade('5/1/2020', 2020, 'c', 'b', '2020 Round 2nd Pick -> Resulted in drafting: Other (WR)')], draft(2020, 2, traded={(2, 'b'): 'c'}))
        self.assertEqual(pick_slots.infer_from_slots(rows, OWNER), [])

    def test_pick_that_left_the_team_after_the_draft_slot_is_skipped(self):
        # c made the pick, then a later trade shows c sending a b-originated round 2 pick away: can't tell which
        rows = block([trade('5/1/2020', 2020, 'c', 'b', '2020 Round 2nd Pick (originally from Team B (b))'),
                      trade('5/9/2020', 2020, 'a', 'c', '2020 Round 2nd Pick (originally from Team B (b))')],
                     draft(2020, 2, traded={(2, 'b'): 'c'}))
        self.assertEqual(pick_slots.infer_from_slots(rows, OWNER), [])

    def test_snake_board_falls_back_to_the_original_owner_column(self):
        board = draft(2020, 2, traded={(2, 'b'): 'c'})
        # round 2 runs in reverse: slots disagree between rounds, so slots are unusable
        for i, r in enumerate(board[4:]):
            r[3] = str(4 + (4 - i))
        rows = block([trade('5/1/2020', 2020, 'c', 'b', '2020 Round 2nd Pick')], board)
        found = pick_slots.infer_from_slots(rows, OWNER)
        self.assertEqual([(f['player'], f['confidence'], f['method']) for f in found], [('Pl2B (WR)', 'medium', 'board-original-owner')])

    def test_no_draft_rows_nothing_to_do(self):
        rows = block([trade('5/1/2018', 2018, 'c', 'b', '2018 Round 2nd Pick')], [])
        self.assertEqual(pick_slots.infer_from_slots(rows, OWNER), [])

    def test_manager_who_took_over_a_franchise(self):
        # old manager 'z' left, 'b' joined: a pick traded under z's name was b's at the draft
        lineups = [['2019', 'Week 17', 'Team Z (z)', '1', '1', '', ''], ['2019', 'Week 17', 'Team A (a)', '1', '1', '', ''],
                   ['2020', 'Week 1', 'Team B (b)', '1', '1', '', ''], ['2020', 'Week 1', 'Team A (a)', '1', '1', '', '']]
        trades = [trade('11/1/2019', 2020, 'c', 'z', '2020 Round 1st Pick')]
        rows = block(trades, draft(2020, 1, traded={(1, 'b'): 'c'}), lineups)
        found = pick_slots.infer_from_slots(rows, OWNER)
        self.assertEqual([(f['orig'], f['player']) for f in found], [('b', 'Pl1B (WR)')])


class MergeInferences(unittest.TestCase):
    def test_kept_across_runs_without_duplicates(self):
        f = {'year': 2020, 'round': 2, 'orig': 'b', 'team': 'c', 'player': 'X (WR)', 'confidence': 'high', 'method': 'draft-slot', 'reason': 'r', 'dates': ['5/1/2020']}
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, 'pick_inferences.json')
            self.assertEqual(pick_slots.merge_inferences(path, 'L', [f]), 1)
            self.assertEqual(pick_slots.merge_inferences(path, 'L', [f]), 1)
            self.assertEqual(pick_slots.merge_inferences(path, 'L', []), 1)
            g = dict(f, round=3)
            self.assertEqual(pick_slots.merge_inferences(path, 'L', [g]), 2)
            with open(path, encoding='utf-8') as fh:
                self.assertEqual(len(json.load(fh)['inferred']), 2)


if __name__ == '__main__':
    unittest.main()
