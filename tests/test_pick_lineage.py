"""Tests for scripts/pick_lineage.py (traded picks settled from a league's draft history)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'scripts'))
import pick_lineage  # noqa: E402

OWNER = lambda label: (label.split('(')[-1].rstrip(')') if '(' in label else label).strip().lower()  # noqa: E731


def block(trades, drafts):
    return ([['--- TRADE HISTORY (ALL-TIME & ALL SEASONS) ---'], ['Season', 'Date', 'Week', 'Teams', 'Trade Breakdown']]
            + trades + [['--- DRAFT HISTORY (ALL SEASONS) ---'], ['Season', 'Draft', 'Round', 'Pick', 'Team / Manager', 'Player', 'Original Owner', 'Notes']]
            + drafts)


class FillFromDraftHistory(unittest.TestCase):
    def test_swap_fills_the_other_side(self):
        # A and B swap 1sts; A's side is known, B made two 1sts and one is already another trade's lineage
        rows = block([
            ['2019', '8/4/2019', 'Week 1', 'A & B', 'Team A (a) received: [2019 Round 1st Pick -> Resulted in drafting: Star (TE)] <---> Team B (b) received: [2019 Round 1st Pick]'],
            ['2018', '8/6/2018', 'Week 1', 'B & C', 'Team B (b) received: [2019 Round 1st Pick (originally from Team C (c)) -> Resulted in drafting: Other (WR)] <---> Team C (c) received: [Nothing]'],
        ], [['2019', 'Rookie', '1', '3', 'Team A (a)', 'Star (TE)', '', ''],
            ['2019', 'Rookie', '1', '8', 'Team B (b)', 'Swapped (RB)', '', ''],
            ['2019', 'Rookie', '1', '10', 'Team B (b)', 'Other (WR)', 'Team C (c)', '']])
        filled = pick_lineage.fill_from_draft_history(rows, OWNER)
        self.assertEqual(filled, [('8/4/2019', '2019 Round 1', 'Swapped (RB)')])
        self.assertIn('Team B (b) received: [2019 Round 1st Pick -> Resulted in drafting: Swapped (RB)]', rows[2][4])

    def test_own_pick_kept_and_no_credit_is_left_alone(self):
        rows = block([['2019', '5/1/2019', 'Week 1', 'A & B', 'Team A (a) received: [2019 Round 2nd Pick] <---> Team B (b) received: [Guy (WR)]']],
                     [['2019', 'Rookie', '2', '1', 'Team A (a)', 'One (RB)', '', ''], ['2019', 'Rookie', '2', '5', 'Team A (a)', 'Two (RB)', '', '']])
        self.assertEqual(pick_lineage.fill_from_draft_history(rows, OWNER), [])

    def test_own_pick_kept_uses_the_original_owner_column(self):
        rows = block([['2019', '5/1/2019', 'Week 1', 'A & B', 'Team A (a) received: [2019 Round 2nd Pick] <---> Team B (b) received: [Guy (WR)]']],
                     [['2019', 'Rookie', '2', '1', 'Team A (a)', 'One (RB)', '', ''], ['2019', 'Rookie', '2', '5', 'Team A (a)', 'Two (RB)', 'Team B (b)', '']])
        self.assertEqual(pick_lineage.fill_from_draft_history(rows, OWNER), [('5/1/2019', '2019 Round 2', 'Two (RB)')])

    def test_pick_that_moved_on_is_left_alone(self):
        rows = block([
            ['2019', '5/1/2019', 'Week 1', 'A & B', 'Team A (a) received: [2019 Round 2nd Pick] <---> Team B (b) received: [Guy (WR)]'],
            ['2019', '5/2/2019', 'Week 1', 'A & C', 'Team C (c) received: [2019 Round 2nd Pick] <---> Team A (a) received: [Pal (WR)]'],
        ], [['2019', 'Rookie', '2', '1', 'Team A (a)', 'One (RB)', 'Team B (b)', '']])
        self.assertEqual(pick_lineage.fill_from_draft_history(rows, OWNER), [])

    def test_no_draft_rows_no_fill(self):
        rows = block([['2018', '5/1/2018', 'Week 1', 'A & B', 'Team A (a) received: [2018 Round 1st Pick] <---> Team B (b) received: [Guy (WR)]']], [])
        self.assertEqual(pick_lineage.fill_from_draft_history(rows, OWNER), [])

    def test_removed_picks_past_the_round_cap_are_not_filled(self):
        # Same setup as test_own_pick_kept_uses_the_original_owner_column: unique credited candidate.
        # The league cap leaves the 2025 4th alone; without the cap it fills.
        trade = ['2024', '5/1/2024', 'Week 1', 'A & B',
                 'Team A (a) received: [2025 Round 4th Pick] <---> Team B (b) received: [Guy (WR)]']
        drafts = [['2025', 'Rookie', '4', '1', 'Team A (a)', 'One (RB)', '', ''],
                  ['2025', 'Rookie', '4', '5', 'Team A (a)', 'Late Guy (WR)', 'Team B (b)', '']]
        cfg = {'max_rookie_rounds': {'2025': 3}}
        rows = block([trade], drafts)
        self.assertEqual(pick_lineage.fill_from_draft_history(rows, OWNER, cfg), [])
        self.assertNotIn('Resulted in drafting', rows[2][4])
        rows = block([list(trade)], [list(d) for d in drafts])
        self.assertEqual(pick_lineage.fill_from_draft_history(rows, OWNER),
                         [('5/1/2024', '2025 Round 4', 'Late Guy (WR)')])

    def test_already_labeled_removed_pick_is_not_open(self):
        rows = block([['2025', '7/23/2025', 'Week 1', 'A & B',
                       'Team A (a) received: [Nothing] <---> Team B (b) received: [2025 Round 4th Pick -> pick removed (league moved to 3 rounds)]']],
                     [['2025', 'Rookie', '4', '1', 'Team B (b)', 'Late Guy (WR)', '', '']])
        self.assertEqual(pick_lineage.fill_from_draft_history(rows, OWNER), [])


    def test_already_labeled_unused_pick_is_not_open(self):
        rows = block([['2021', '8/15/2021', 'Week 1', 'A & B',
                       'Team A (a) received: [Nothing] <---> Team B (b) received: [2021 Round 5th Pick -> pick unused]']],
                     [['2021', 'Rookie', '5', '1', 'Team B (b)', 'Late Guy (WR)', '', '']])
        self.assertEqual(pick_lineage.fill_from_draft_history(rows, OWNER), [])
        self.assertIn('-> pick unused', rows[2][4])
        self.assertNotIn('Resulted in drafting', rows[2][4])




if __name__ == '__main__':
    unittest.main()
