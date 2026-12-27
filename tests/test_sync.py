"""Unit tests for the sync scripts' pure logic. Run with: python -m unittest discover tests"""
import json
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'scripts'))
import sync_fleaflicker  # noqa: E402
import sync_leagues  # noqa: E402
import sync_trade_values  # noqa: E402

SEC = lambda title: [f"--- {title} ---", "", "", "", "", "", ""]  # noqa: E731


class TradeDedupe(unittest.TestCase):
    def test_legacy_copy_dropped_and_lineage_kept(self):
        with_id = ["2025", "9/1/2025", "Week 1", "A & B", "A received: [X (WR), Y (RB)] <---> B received: [Z (QB)]", "tx1", ""]
        legacy = ["2025", "9/2/2025", "Week 1", "A & B",
                  "A received: [Y (RB), X (WR)] <---> B received: [Z (QB) -> Resulted in drafting: Rookie]", "", ""]
        kept, removed = sync_leagues.drop_duplicate_trades([with_id, legacy])
        self.assertEqual(removed, 1)
        self.assertEqual(kept, [with_id])
        self.assertIn("Resulted in drafting: Rookie", kept[0][4])

    def test_different_trades_kept(self):
        a = ["2025", "9/1/2025", "Week 1", "A & B", "A received: [X (WR)] <---> B received: [Z (QB)]", "tx1", ""]
        b = ["2025", "9/1/2025", "Week 1", "A & B", "A received: [Q (WR)] <---> B received: [Z (QB)]", "", ""]
        self.assertEqual(sync_leagues.drop_duplicate_trades([a, b]), ([a, b], 0))


class CountRows(unittest.TestCase):
    def test_counts_only_season_in_section(self):
        rows = [SEC("TRADE HISTORY"), ["Season"], ["2026", "", "", "", "", "tx", ""], ["2026", "", "", "", "", "", ""],
                ["2025", "", "", "", "", "tx2", ""], SEC("ALL-TIME MATCHUPS"), ["2026"]]
        self.assertEqual(sync_leagues.count_rows(rows, "TRADE", "2026"), 2)
        self.assertEqual(sync_leagues.count_rows(rows, "TRADE", "2026", with_tx_id=True), 1)
        self.assertEqual(sync_leagues.count_rows(rows, "MATCHUPS", "2026"), 1)

    def test_played_only_skips_zero_point_lineups(self):
        rows = [SEC("WEEKLY LINEUPS"), ["Season"], ["2026", "Week 1", "A", "101.50", "120.00", "", ""],
                ["2026", "Week 9", "A", "0.00", "0.00", "", ""]]
        self.assertEqual(sync_leagues.count_rows(rows, "LINEUPS", "2026"), 2)
        self.assertEqual(sync_leagues.count_rows(rows, "LINEUPS", "2026", played_only=True), 1)

    def test_played_only_skips_unplayed_matchups(self):
        # Playoff weeks start as 0-0 placeholders for every team; Sleeper later drops eliminated
        # teams, so only games with points count toward the shrink guard.
        rows = [SEC("ALL-TIME MATCHUPS"), ["Season"],
                ["2026", "Week 14", "1", "A", "120.10", "B", "99.00"],
                ["2026", "Week 15", "1", "A", "0.00", "B", "12.40"],
                ["2026", "Week 16", "1", "A", "0.00", "B", "0.00"]]
        self.assertEqual(sync_leagues.count_rows(rows, "MATCHUPS", "2026"), 3)
        self.assertEqual(sync_leagues.count_rows(rows, "MATCHUPS", "2026", played_only=True), 2)


class Placements(unittest.TestCase):
    labels = {1: "Alpha Dogs (alpha)", 2: "beta", 3: "Gamma (gamma)", 4: "Delta (delta)"}

    def bracket(self, games):
        with mock.patch.object(sync_leagues, 'fetch_json', return_value=games):
            return sync_leagues.bracket_placements("L", self.labels)

    def test_final_and_third_place(self):
        out = self.bracket([{"r": 1, "m": 1, "t1": 1, "t2": 4, "w": 1, "l": 4},
                            {"r": 2, "m": 3, "t1": 1, "t2": 2, "w": 2, "l": 1, "p": 1},
                            {"r": 2, "m": 4, "t1": 3, "t2": 4, "w": 3, "l": 4, "p": 3}])
        self.assertEqual(out, {"beta": "🏆 League Champion", "alpha": "🥈 Runner-Up", "gamma": "🥉 3rd Place"})

    def test_no_third_place_when_league_plays_none(self):
        games = [{"r": 2, "m": 3, "t1": 1, "t2": 2, "w": 2, "l": 1, "p": 1},
                 {"r": 2, "m": 4, "t1": 3, "t2": 4, "w": 3, "l": 4, "p": 3}]
        with mock.patch.object(sync_leagues, 'fetch_json', return_value=games):
            out = sync_leagues.bracket_placements("L", self.labels, third_place_game=False)
        self.assertEqual(out, {"beta": "🏆 League Champion", "alpha": "🥈 Runner-Up"})

    def test_nothing_until_final_is_decided(self):
        self.assertEqual(self.bracket([{"r": 2, "m": 3, "t1": 1, "t2": 2, "w": None, "l": None, "p": 1}]), {})
        self.assertEqual(self.bracket([]), {})

    def test_apply_matches_renamed_team_by_display_name(self):
        rows = [["2026", "New Team Name (alpha)", "9-5", "1700.00", "Regular Season", "", ""],
                ["2026", "beta", "5-9", "1600.00", "Regular Season", "", ""],
                ["2026", "Other (omega)", "4-10", "1500.00", "Regular Season", "", ""]]
        n = sync_leagues.apply_placements(rows, {"alpha": "🥈 Runner-Up", "beta": "🏆 League Champion"})
        self.assertEqual(n, 2)
        self.assertEqual([r[4] for r in rows], ["🥈 Runner-Up", "🏆 League Champion", "Regular Season"])


class Renewal(unittest.TestCase):
    def fake(self, responses):
        return lambda url, retries=4: responses.get(url.rsplit('/v1/', 1)[1])

    def test_finds_next_season_league(self):
        responses = {"league/OLD/users": [{"user_id": "u1"}, {"user_id": "u2"}],
                     "user/u1/leagues/nfl/2027": [{"league_id": "X", "previous_league_id": "OTHER"}],
                     "user/u2/leagues/nfl/2027": [{"league_id": "NEW", "previous_league_id": "OLD"}]}
        with mock.patch.object(sync_leagues, 'fetch_json', side_effect=self.fake(responses)):
            found = sync_leagues.find_renewed_league({"league_id": "OLD", "season": "2026"}, {"league_season": "2027"})
        self.assertEqual(found["league_id"], "NEW")

    def test_no_lookup_while_season_is_current(self):
        with mock.patch.object(sync_leagues, 'fetch_json', side_effect=AssertionError("no calls expected")):
            self.assertIsNone(sync_leagues.find_renewed_league({"league_id": "OLD", "season": "2026"}, {"league_season": "2026"}))
            self.assertIsNone(sync_leagues.find_renewed_league({"league_id": "OLD", "season": "2026"}, None))


class Profile(unittest.TestCase):
    def test_set_profile_updates_or_appends(self):
        rows = [["League ID", "1", "", "", "", "", ""]]
        sync_leagues.set_profile(rows, "League ID", "2")
        sync_leagues.set_profile(rows, "Current Season", "2027")
        self.assertEqual([r[:2] for r in rows], [["League ID", "2"], ["Current Season", "2027"]])


class OpenWeek(unittest.TestCase):
    def test_current_week_only_during_that_regular_season(self):
        self.assertEqual(sync_leagues.open_week({"season": "2026", "season_type": "regular", "week": 8}, "2026"), "8")
        self.assertEqual(sync_leagues.open_week({"season": "2026", "season_type": "regular", "week": 8}, "2025"), "")
        self.assertEqual(sync_leagues.open_week({"season": "2026", "season_type": "off", "week": 0}, "2026"), "")
        self.assertEqual(sync_leagues.open_week({"season": "2026", "season_type": "regular", "week": 18}, "2026"), "")
        self.assertEqual(sync_leagues.open_week(None, "2026"), "")


class PlayerMeta(unittest.TestCase):
    def test_injuries_and_defenses(self):
        players = {"1": {"full_name": "A Guy", "position": "RB", "active": True, "injury_status": "Q", "age": 24},
                   "2": {"full_name": "B Guy", "position": "WR", "active": True},
                   "KC": {"first_name": "Kansas City", "last_name": "Chiefs", "position": "DEF"}}
        meta, ids, injuries = sync_leagues.build_player_meta(players)
        self.assertEqual(ids, {"1": "A Guy (RB)", "2": "B Guy (WR)", "KC": "Kansas City Chiefs (DEF)"})
        self.assertEqual(injuries, {"1": "Q"})
        self.assertEqual(meta["A Guy"][0], 24)


class FleaflickerMoves(unittest.TestCase):
    def test_drop_joined_to_same_team_add_within_a_minute(self):
        from datetime import datetime, timezone
        t = datetime(2026, 10, 7, 10, 0, tzinfo=timezone.utc)
        row = ["2026", "Week 5", "10/7/2026", "Team", "Waiver", "New Guy (WR)", "", "5", (t, 7)]
        drops = [(t, 7, "Old Guy (RB)"), (t, 8, "Other Team Guy (TE)"),
                 (datetime(2026, 10, 8, 10, 0, tzinfo=timezone.utc), 7, "Later Drop (K)")]
        self.assertEqual(sync_fleaflicker.attach_drops(row, drops),
                         ["2026", "Week 5", "10/7/2026", "Team", "Waiver", "New Guy (WR)", "Old Guy (RB)", "5"])


class FleaflickerDraftLineage(unittest.TestCase):
    BOARD = {
        "draftOrder": [{"id": 1}, {"id": 2}, {"id": 3}],
        "rows": [
            {"round": 1, "cells": [
                {"team": {"id": 1}, "slot": {"round": 1, "slot": 1}, "player": {"proPlayer": {"nameFull": "A One", "position": "RB"}}},
                {"team": {"id": 1}, "fromOtherTeam": True, "slot": {"round": 1, "slot": 2}, "player": {"proPlayer": {"nameFull": "B Two", "position": "WR"}}},
                {"team": {"id": 3}, "slot": {"round": 1, "slot": 3}, "player": {"proPlayer": {"nameFull": "C Three", "position": "QB"}}},
            ]},
            # snake round listed in pick order: team 3 picks first
            {"round": 2, "cells": [
                {"team": {"id": 3}, "descending": True, "slot": {"round": 2, "slot": 1}, "player": {"proPlayer": {"nameFull": "D Four", "position": "TE"}}},
                {"team": {"id": 2}, "descending": True, "slot": {"round": 2, "slot": 2}, "player": {"proPlayer": {"nameFull": "E Five", "position": "WR"}}},
                {"team": {"id": 1}, "descending": True, "slot": {"round": 2, "slot": 3}},
            ]},
        ],
    }

    def test_board_keys_picks_by_original_owner(self):
        got = sync_fleaflicker.parse_draft_board(self.BOARD, 2024)
        self.assertEqual(got[(2024, 1, "2")], "B Two (WR)")   # team 1 used team 2's pick
        self.assertEqual(got[(2024, 2, "3")], "D Four (TE)")
        self.assertNotIn((2024, 2, "1"), got)                  # not picked yet

    def test_ordered_selections_without_draft_order(self):
        def pick(rnd, slot, team, name, traded=False):
            c = {"slot": {"round": rnd, "slot": slot, "overall": (rnd - 1) * 3 + slot}, "team": {"id": team},
                 "player": {"proPlayer": {"nameFull": name, "position": "RB"}}}
            if traded:
                c["fromOtherTeam"] = True
            return c
        # linear draft, slots owned by 7, 8, 9; team 9 used team 7's 3rd-round pick
        data = {"draftIndex": 9, "orderedSelections": [
            pick(1, 1, 7, "A"), pick(1, 2, 8, "B"), pick(1, 3, 9, "C"),
            pick(2, 1, 7, "D"), pick(2, 2, 8, "E"), pick(2, 3, 9, "F"),
            pick(3, 1, 9, "G", traded=True), pick(3, 2, 8, "H"), pick(3, 3, 9, "I"),
        ]}
        got = sync_fleaflicker.parse_draft_board(data, 2019)
        self.assertEqual(got[(2019, 3, "7")], "G (RB)")
        self.assertEqual(got[(2019, 3, "9")], "I (RB)")
        self.assertEqual(len(got), 9)

    def test_own_pick_without_original_owner(self):
        # team 2 sends its own 1st (no originalOwner on it) to team 1
        trade = {"approvedOn": 1700000000000, "teams": [
            {"team": {"id": 1, "name": "One"}, "picksObtained": [{"season": 2024, "slot": {"round": 1}}]},
            {"team": {"id": 2, "name": "Two"}, "playersObtained": [{"proPlayer": {"nameFull": "Vet", "position": "QB"}}]},
        ]}
        drafted = sync_fleaflicker.parse_draft_board(self.BOARD, 2024)
        rows = sync_fleaflicker.build_trade_rows([trade], {}, {}, drafted)
        self.assertIn("2024 Round 1st Pick -> Resulted in drafting: B Two (WR)", rows[0][4])

    def test_team_that_traded_a_whole_round(self):
        # no draftOrder; team 7 traded both its picks, so its slot can't be read off the board
        def pick(rnd, slot, team, name, traded=False):
            return {"slot": {"round": rnd, "slot": slot}, "team": {"id": team}, "fromOtherTeam": traded,
                    "player": {"proPlayer": {"nameFull": name, "position": "WR"}}}
        data = {"orderedSelections": [
            pick(1, 1, 9, "A", True), pick(1, 2, 8, "B"), pick(1, 3, 9, "C"),
            pick(2, 1, 8, "D", True), pick(2, 2, 8, "E"), pick(2, 3, 9, "F"),
        ]}
        traded = {(2019, 1, "7"): "9", (2019, 2, "7"): "8"}
        got = sync_fleaflicker.parse_draft_board(data, 2019, traded)
        self.assertEqual(got[(2019, 1, "7")], "A (WR)")
        self.assertEqual(got[(2019, 2, "7")], "D (WR)")
        self.assertEqual(got[(2019, 1, "9")], "C (WR)")

    def test_passed_on_pick_keeps_its_original_owner(self):
        # Older Fleaflicker trades carry no originalOwner. A team sends its own pick while it has it,
        # then the one it picked up; with several picked up (and its own gone) the pick stays unknown.
        moves = [(2, 1), (1, 3), (1, 4), (3, 5), (3, 6), (5, 6), (6, 11), (6, 12)]   # (from, to), in time order
        trades = [{"approvedOn": n, "teams": [
            {"team": {"id": to}, "picksObtained": [{"season": 2024, "slot": {"round": 1}}]},
            {"team": {"id": frm}}]} for n, (frm, to) in enumerate(moves, 1)]
        sync_fleaflicker.resolve_pick_origins(list(reversed(trades)))   # input order doesn't matter
        origins = [sync_fleaflicker.traded_pick_key(t["teams"][0]["picksObtained"][0], t["teams"][0], t["teams"])[2]
                   for t in trades]
        self.assertEqual(origins, ["2", "1", "2", "3", "1", "5", "6", None])

    def test_draft_board_picker_decides_which_pick_was_sent(self):
        # Team 1 picks up team 2's 1st, then sends "a 1st" to team 3. Without the board that's its own;
        # the board shows team 3 made the pick in team 2's slot, so it was team 2's.
        trades = [{"approvedOn": n, "teams": [{"team": {"id": to}, "picksObtained": [{"season": 2024, "slot": {"round": 1}}]},
                                              {"team": {"id": frm}}]} for n, (frm, to) in enumerate([(2, 1), (1, 3)], 1)]
        key = lambda t: sync_fleaflicker.traded_pick_key(t["teams"][0]["picksObtained"][0], t["teams"][0], t["teams"])  # noqa: E731
        sync_fleaflicker.resolve_pick_origins(trades)
        self.assertEqual(key(trades[1]), (2024, 1, "1"))
        sync_fleaflicker.resolve_pick_origins(trades, {(2024, 1, "2"): "3", (2024, 1, "1"): "1"})
        self.assertEqual(key(trades[1]), (2024, 1, "2"))

    def test_board_naming_slot_owners_says_nothing_about_pickers(self):
        def pick(rnd, slot, team, name):
            return {"slot": {"round": rnd, "slot": slot}, "team": {"id": team}, "player": {"proPlayer": {"nameFull": name, "position": "WR"}}}
        data = {"draftOrder": [{"id": 1}, {"id": 2}], "orderedSelections": [pick(1, 1, 1, "A"), pick(1, 2, 2, "B")]}
        pickers = {}
        self.assertEqual(sync_fleaflicker.parse_draft_board(data, 2025, {(2025, 1, "1"): "2"}, pickers)[(2025, 1, "1")], "A (WR)")
        self.assertEqual(pickers, {})   # team 1's pick was traded to team 2, yet "team 1" made it
        sync_fleaflicker.parse_draft_board(data, 2025, {}, pickers)
        self.assertEqual(pickers, {(2025, 1, "1"): "1", (2025, 1, "2"): "2"})

    def test_board_without_trade_flags_reads_order_from_who_held_each_pick(self):
        # Slots run 1, 2, 3 every round. Team 1's 1st went to team 3, which made two picks in round 1;
        # the board flags nothing, so "most often picking there" would hand slot 1 to team 3.
        def pick(rnd, slot, team, name):
            return {"slot": {"round": rnd, "slot": slot}, "team": {"id": team}, "player": {"proPlayer": {"nameFull": name, "position": "WR"}}}
        data = {"orderedSelections": [pick(1, 1, 3, "A"), pick(1, 2, 2, "B"), pick(1, 3, 3, "C"),
                                      pick(2, 1, 3, "D"), pick(2, 2, 2, "E"), pick(2, 3, 1, "F")]}
        # team 1's 2nd also went to team 3, and team 3's 2nd to team 1
        traded = {(2026, 1, "1"): "3", (2026, 2, "1"): "3", (2026, 2, "3"): "1"}
        got = sync_fleaflicker.parse_draft_board(data, 2026, traded)
        self.assertEqual(got[(2026, 1, "1")], "A (WR)")
        self.assertEqual(got[(2026, 1, "3")], "C (WR)")
        self.assertEqual(got[(2026, 2, "3")], "F (WR)")

    def test_round_one_pick_short_puts_the_gap_where_it_fits(self):
        def pick(rnd, slot, team, name):
            return {"slot": {"round": rnd, "slot": slot}, "team": {"id": team}, "player": {"proPlayer": {"nameFull": name, "position": "WR"}}}
        # round 2: team 2 made no pick, so team 3's pick is numbered slot 2
        data = {"orderedSelections": [pick(1, 1, 1, "A"), pick(1, 2, 2, "B"), pick(1, 3, 3, "C"),
                                      pick(2, 1, 1, "D"), pick(2, 2, 3, "E")]}
        got = sync_fleaflicker.parse_draft_board(data, 2026, {})
        self.assertEqual(got[(2026, 2, "3")], "E (WR)")
        self.assertNotIn((2026, 2, "2"), got)

    def test_pick_whose_path_cannot_end_with_its_drafter_stays_blank(self):
        # Team 2 sends a 1st to team 1, which never makes a pick in team 2's slot (team 3 does)
        # and sends no 1st on: a trade is missing, so the pick isn't named
        trades = [{"approvedOn": 1, "teams": [{"team": {"id": 1}, "picksObtained": [{"season": 2019, "slot": {"round": 1}}]},
                                              {"team": {"id": 2}}]}]
        board = {(2019, 1, "1"): "1", (2019, 1, "2"): "3", (2019, 1, "3"): "3"}
        sync_fleaflicker.resolve_pick_origins(trades, board)
        side = trades[0]["teams"][0]
        self.assertEqual(sync_fleaflicker.traded_pick_key(side["picksObtained"][0], side, trades[0]["teams"]), (2019, 1, None))
        # ...unless a later trade (on Sleeper, say) sent it on to team 3
        sync_fleaflicker.resolve_pick_origins(trades, board, later_moves=[(5, "3", 2019, 1, "2")])
        self.assertEqual(sync_fleaflicker.traded_pick_key(side["picksObtained"][0], side, trades[0]["teams"]), (2019, 1, "2"))

    def test_kept_pick_someone_else_drafted_with(self):
        # The feed misses the trade that sent team 2's 1st to team 1. Teams 1 and 2 swap 1sts: tracking
        # says each sent its own, but the board shows each made only the pick in its own slot.
        trades = [{"approvedOn": 1, "teams": [{"team": {"id": 2}, "picksObtained": [{"season": 2019, "slot": {"round": 1}}]},
                                              {"team": {"id": 1}, "picksObtained": [{"season": 2019, "slot": {"round": 1}}]}]}]
        board = {(2019, 1, "1"): "1", (2019, 1, "2"): "2", (2019, 1, "3"): "1"}
        key = lambda side: sync_fleaflicker.traded_pick_key(side["picksObtained"][0], side, trades[0]["teams"])  # noqa: E731
        sync_fleaflicker.resolve_pick_origins(trades, board)
        self.assertEqual(key(trades[0]["teams"][0]), (2019, 1, "2"))   # its own slot, the only pick it made
        self.assertEqual(key(trades[0]["teams"][1]), (2019, 1, "3"))   # the pick it made that isn't its own
        # A year whose later trades may be missing (drafted on Sleeper) keeps the tracked answer
        sync_fleaflicker.resolve_pick_origins(trades, board, board_years=())
        self.assertEqual(key(trades[0]["teams"][0]), (2019, 1, "1"))
        # Passed on later: who drafted with it says nothing about this trade
        trades.append({"approvedOn": 2, "teams": [{"team": {"id": 4}, "picksObtained": [{"season": 2019, "slot": {"round": 1}}]},
                                                  {"team": {"id": 2}}]})
        sync_fleaflicker.resolve_pick_origins(trades, board)
        self.assertEqual(key(trades[0]["teams"][0]), (2019, 1, "1"))

    def test_fresh_lineage_replaces_stored(self):
        fresh = [["2020", "7/7/2020", "Week 1", "A & B", "A received: [2021 Round 2nd Pick -> Resulted in drafting: Right (QB)] <---> B received: [X (WR)]", "", ""]]
        old = ["2020", "7/7/2020", "Week 1", "A & B", "Old A received: [2021 Round 2nd Pick -> Resulted in drafting: Wrong (QB)] <---> Old B received: [X (WR)]", "", ""]
        self.assertIn("Right (QB)", sync_fleaflicker.copy_lineage([old], fresh)[0][4])
        none = [[*fresh[0][:4], "A received: [2021 Round 2nd Pick] <---> B received: [X (WR)]", "", ""]]
        self.assertNotIn("Resulted", sync_fleaflicker.copy_lineage([old], none)[0][4])
        self.assertIn("Wrong (QB)", sync_fleaflicker.copy_lineage([old], none, {2021})[0][4])   # draft unreadable this run

    def test_empty_board(self):
        self.assertEqual(sync_fleaflicker.parse_draft_board({}, 2017), {})

    def test_trade_rows_and_kept_rows_get_lineage(self):
        trade = {"approvedOn": 1700000000000, "teams": [
            {"team": {"id": 1, "name": "One"}, "picksObtained": [{"season": 2024, "slot": {"round": 1}, "originalOwner": {"id": 2}}]},
            {"team": {"id": 2, "name": "Two"}, "playersObtained": [{"proPlayer": {"nameFull": "Vet", "position": "QB"}}]},
        ]}
        drafted = sync_fleaflicker.parse_draft_board(self.BOARD, 2024)
        fresh = sync_fleaflicker.build_trade_rows([trade], {}, {}, drafted)
        self.assertIn("2024 Round 1st Pick (originally from Team 2) -> Resulted in drafting: B Two (WR)", fresh[0][4])
        old = [*fresh[0][:3], "Old & Names", "Old One received: [2024 Round 1st Pick (originally from Old Two)] <---> Old Two received: [Vet (QB)]", "", ""]
        kept = sync_fleaflicker.copy_lineage([old], fresh)
        self.assertEqual(kept[0][4], "Old One received: [2024 Round 1st Pick (originally from Old Two) -> Resulted in drafting: B Two (WR)] <---> Old Two received: [Vet (QB)]")


class FleaflickerFinishedSeasons(unittest.TestCase):
    def test_only_seasons_with_a_champion_are_reused(self):
        rows = [SEC("PAST SEASONS STANDINGS & CHAMPIONS"), ["Season"],
                ["2025", "A", "9-5", "1", "🏆 League Champion", "", ""], ["2025", "B", "5-9", "1", "Regular Season", "", ""],
                ["2024", "A", "9-5", "1", "Regular Season", "", ""],
                SEC("ALL-TIME MATCHUPS & SCHEDULE (ALL SEASONS)"), ["Season"],
                ["2025", "Week 1", "1", "A", "100", "B", "90"], ["2024", "Week 1", "1", "A", "100", "B", "90"]]
        out = sync_fleaflicker.finished_seasons(rows, 2023, 2025)
        self.assertEqual(sorted(out), [2025])
        self.assertEqual(len(out[2025][0]), 2)
        self.assertEqual(len(out[2025][1]), 1)
        self.assertEqual(sync_fleaflicker.finished_seasons(None, 2023, 2025), {})


class PastSleeperTrades(unittest.TestCase):
    def row(self, date, breakdown, tx=""):
        return ["2022", date, "Week 3", "A & B", breakdown, tx, ""]

    def test_legacy_row_gets_id_instead_of_a_copy(self):
        legacy = self.row("9/20/2022", "Old A received: [X (WR), 2023 Round 1st Pick (originally from Old B)] <---> Old B received: [Y (RB)]")
        trades = [legacy]
        found = [self.row("9/21/2022", "A received: [2023 Round 1st Pick (originally from B), X (WR)] <---> B received: [Y (RB)]", "t1"),
                 self.row("10/1/2022", "A received: [Z (QB)] <---> B received: [Nothing]", "t2")]
        self.assertEqual(sync_leagues.merge_past_trades(trades, found), 1)
        self.assertEqual(len(trades), 2)
        self.assertEqual(legacy[5], "t1")
        self.assertIn("Old A", legacy[4])      # stored text (old team names) kept
        self.assertEqual(trades[1][5], "t2")
        self.assertEqual(sync_leagues.merge_past_trades(trades, found), 0)   # nothing added twice

    def test_mostly_same_items_match_far_dates_do_not(self):
        legacy = self.row("9/20/2022", "A received: [Kenneth Walker (RB), X (WR)] <---> B received: [Y (RB)]")
        far = self.row("12/20/2022", "A received: [X (WR)] <---> B received: [Y (RB)]")
        trades = [legacy, far]
        found = [self.row("9/20/2022", "A received: [Kenneth Walker III (RB), X (WR)] <---> B received: [Y (RB)]", "t1")]
        self.assertEqual(sync_leagues.merge_past_trades(trades, found), 0)
        self.assertEqual((legacy[5], far[5]), ("t1", ""))


class SleeperDraftLineage(unittest.TestCase):
    def test_traded_pick_gets_player_from_original_slot(self):
        api = {
            "https://api.sleeper.app/v1/league/L26/users": [{"user_id": "u1", "display_name": "alpha"}, {"user_id": "u2", "display_name": "beta"}],
            "https://api.sleeper.app/v1/league/L26/drafts": [{"draft_id": "d1", "season": "2026", "status": "complete", "draft_order": {"u2": 1, "u1": 2}}],
            # beta (slot 1) traded its 1st to alpha, who made both picks
            "https://api.sleeper.app/v1/draft/d1/picks": [{"round": 1, "draft_slot": 1, "roster_id": 1, "player_id": "p1"},
                                                          {"round": 1, "draft_slot": 2, "roster_id": 1, "player_id": "p2"}],
        }
        players = {"p1": {"full_name": "Rookie One", "position": "WR"}, "p2": {"full_name": "Rookie Two", "position": "RB"}}
        with mock.patch.object(sync_leagues, 'fetch_json', side_effect=lambda url: api.get(url)):
            drafted, done = sync_leagues.draft_results({"league_id": "L26", "season": "2026", "previous_league_id": None}, {"2026"}, players)
        self.assertEqual(done, {"2026"})
        trades = [["2025", "9/1/2025", "Week 1", "A & B",
                   "Team A (alpha) received: [2026 Round 1st Pick (originally from Old Name (beta))] <---> Team B (beta) received: [Vet (QB), "
                   "2027 Round 2nd Pick (originally from Team A (alpha))]", "t1", ""]]
        self.assertEqual(sync_leagues.open_pick_years(trades, "2026"), {"2026"})
        self.assertEqual(sync_leagues.add_draft_lineage(trades, drafted), 1)
        self.assertIn("2026 Round 1st Pick (originally from Old Name (beta)) -> Resulted in drafting: Rookie One (WR)]", trades[0][4])
        self.assertEqual(sync_leagues.open_pick_years(trades, "2026"), set())
        self.assertEqual(sync_leagues.add_draft_lineage(trades, drafted), 0)   # never added twice


    def test_voided_picks_are_not_waiting_on_a_draft(self):
        trades = [["2025", "7/23/2025", "Week 1", "A & B",
                   "A received: [Nothing] <---> B received: [2025 Round 4th Pick (originally from B)]", "t1", ""]]
        cfg = {"max_rookie_rounds": {"2025": 3}}
        self.assertEqual(sync_leagues.open_pick_years(trades, "2025"), {"2025"})
        self.assertEqual(sync_leagues.open_pick_years(trades, "2025", cfg), set())
        # After the annotation, the regex itself no longer treats the pick as open
        self.assertEqual(sync_leagues.league_config.mark_removed_picks(trades, cfg), 1)
        self.assertEqual(sync_leagues.open_pick_years(trades, "2025"), set())
        self.assertIn("pick removed (league moved to 3 rounds)", trades[0][4])


class SleeperDraftHistory(unittest.TestCase):
    S = "https://api.sleeper.app/v1"

    def api(self):
        S = self.S
        users = [{"user_id": "u1", "display_name": "alpha", "metadata": {"team_name": "Team A"}}, {"user_id": "u2", "display_name": "beta"}]
        rosters = [{"roster_id": 1, "owner_id": "u1"}, {"roster_id": 2, "owner_id": "u2"}]
        pick = lambda no, rnd, slot, rid, first, last: {"pick_no": no, "round": rnd, "draft_slot": slot, "roster_id": rid,  # noqa: E731
                                                       "player_id": f"p{no}", "metadata": {"first_name": first, "last_name": last, "position": "RB"}}
        return {
            f"{S}/league/L26": {"league_id": "L26", "season": "2026", "previous_league_id": "L25"},
            f"{S}/league/L25": {"league_id": "L25", "season": "2025", "previous_league_id": "L24"},
            f"{S}/league/L24": {"league_id": "L24", "season": "2024", "previous_league_id": None},
            **{f"{S}/league/{lg}/users": users for lg in ("L26", "L25", "L24")},
            **{f"{S}/league/{lg}/rosters": rosters for lg in ("L26", "L25", "L24")},
            f"{S}/league/L26/drafts": [{"draft_id": "d26", "season": "2026", "status": "pre_draft", "settings": {"rounds": 4}}],
            f"{S}/league/L25/drafts": [{"draft_id": "d25", "season": "2025", "status": "complete", "type": "snake",
                                        "settings": {"rounds": 4}, "draft_order": {"u1": 1, "u2": 2}}],
            f"{S}/league/L24/drafts": [],
            f"{S}/draft/d25/picks": [pick(2, 1, 2, 2, "Rook", "Two"), pick(1, 1, 1, 1, "Rook", "One"),
                                     pick(3, 2, 2, 2, "Rook", "Three"), pick(4, 2, 1, 2, "Rook", "Four")],
        }

    def test_finished_drafts_saved_once_and_upcoming_one_waits(self):
        api = self.api()
        sync_leagues._LEAGUES.clear()
        with mock.patch.object(sync_leagues, 'fetch_json', side_effect=lambda url: api.get(url)):
            found, done = sync_leagues.backfill_drafts(api[f"{self.S}/league/L26"], set(), False, {})
        sync_leagues._LEAGUES.clear()
        self.assertEqual(done, {"2025", "2024"})   # 2026's draft hasn't happened yet
        self.assertEqual(found["2025"], [
            ["2025", "Rookie", "1", "1", "Team A (alpha)", "Rook One (RB)", "", ""],
            ["2025", "Rookie", "1", "2", "beta", "Rook Two (RB)", "", ""],
            ["2025", "Rookie", "2", "3", "beta", "Rook Three (RB)", "", ""],
            ["2025", "Rookie", "2", "4", "beta", "Rook Four (RB)", "Team A (alpha)", ""]])   # beta used alpha's slot
        with mock.patch.object(sync_leagues, 'fetch_json', side_effect=lambda url: api.get(url) if not url.endswith('/drafts') else 1 / 0):
            self.assertEqual(sync_leagues.backfill_drafts(api[f"{self.S}/league/L26"], {"2025", "2024", "2026"}, False, {}), ({}, set()))
        sync_leagues._LEAGUES.clear()

    def test_startup_and_redraft_kinds(self):
        self.assertEqual(sync_leagues.draft_kind(25, False), "Startup")
        self.assertEqual(sync_leagues.draft_kind(4, False), "Rookie")
        self.assertEqual(sync_leagues.draft_kind(15, True), "Redraft")


class DraftCacheIsolated(unittest.TestCase):
    """Each test gets its own empty fleaflicker_drafts.json in a temp folder."""
    def setUp(self):
        import tempfile
        self._tmp = tempfile.TemporaryDirectory()
        self._file = mock.patch.object(sync_fleaflicker, "DRAFT_CACHE_FILE", os.path.join(self._tmp.name, "drafts.json"))
        self._file.start()
        sync_fleaflicker.reset_draft_cache()

    def tearDown(self):
        self._file.stop()
        sync_fleaflicker.reset_draft_cache()
        self._tmp.cleanup()

    def new_run(self):
        """End this run (save the file) and start the next one."""
        sync_fleaflicker.save_draft_cache()
        sync_fleaflicker.reset_draft_cache()


class FleaflickerPicksUsedOnSleeper(DraftCacheIsolated):
    def test_pick_traded_on_fleaflicker_gets_sleeper_draft_result(self):
        target = next(lg for lg in sync_fleaflicker.league_config.leagues("sleeper") if lg["name"] == "Hail Mary Jane Congregation")
        S = "https://api.sleeper.app/v1"
        api = {
            f"{S}/league/{target['id']}": {"league_id": target["id"], "season": "2022", "previous_league_id": "L21"},
            f"{S}/league/{target['id']}/users": [{"user_id": "u1", "display_name": "jarvisevans"}, {"user_id": "u2", "display_name": "Kronik"}],
            f"{S}/league/{target['id']}/drafts": [{"draft_id": "d22", "season": "2022", "status": "complete",
                                                  "settings": {"rounds": 5}, "draft_order": {"u1": 1, "u2": 2}}],
            f"{S}/draft/d22/picks": [{"round": 1, "draft_slot": 1, "picked_by": "u2", "player_id": "p1", "metadata": {"first_name": "Rook", "last_name": "Ie", "position": "WR"}},
                                     {"round": 1, "draft_slot": 2, "picked_by": "u2", "player_id": "p2", "metadata": {"first_name": "Other", "last_name": "Guy", "position": "RB"}}],
        }
        # Jarvis1983 (Fleaflicker team 7) sent its own 2022 1st to team 8 in 2020
        trades = [{"approvedOn": 1, "teams": [{"team": {"id": 8, "name": "Eight"}, "picksObtained": [{"season": 2022, "slot": {"round": 1}}]},
                                              {"team": {"id": 7, "name": "Beats by J"}}]}]
        sync_fleaflicker.resolve_pick_origins(trades)
        standings = {"teams": [{"id": 7, "name": "Beats by J", "owners": [{"displayName": "Jarvis1983"}]},
                               {"id": 8, "name": "Eight", "owners": [{"displayName": "andylang1031"}]}]}
        sync_leagues._LEAGUES.clear()
        with mock.patch.object(sync_leagues, 'fetch_json', side_effect=lambda url: api.get(url)), \
                mock.patch.object(sync_fleaflicker, 'api', return_value=standings):
            # back on Sleeper, Kronik sent that pick back to jarvisevans
            history = [SEC("TRADE HISTORY"), ["Season"],
                       ["2021", "8/1/2021", "Week 1", "A & B", "Beats (jarvisevans) received: [2022 Round 1st Pick (originally from Beats (jarvisevans))]"
                        " <---> Kro (Kronik) received: [Vet (QB)]", "t1", ""],
                       ["2020", "8/1/2020", "Week 1", "A & B", "Beats (Jarvis1983) received: [2022 Round 1st Pick] <---> Eight received: [Vet (QB)]", "", ""]]
            out, failed, pickers, later = sync_fleaflicker.sleeper_draft_results(
                {"id": "181202", "merge_into": "Hail Mary Jane Congregation"}, trades, 2020, history)
        sync_leagues._LEAGUES.clear()
        self.assertEqual([m[1:] for m in later], [("7", 2022, 1, "7")])
        # andylang1031 is Kronik (managers_config.json), who made both picks
        self.assertEqual(out, {(2022, 1, "7"): "Rook Ie (WR)", (2022, 1, "8"): "Other Guy (RB)"})
        self.assertEqual(pickers, {(2022, 1, "7"): "8", (2022, 1, "8"): "8"})
        self.assertEqual(failed, set())

        # The finished 2022 draft is saved: the next run doesn't ask Sleeper again
        self.new_run()
        with mock.patch.object(sync_leagues, 'fetch_json', side_effect=AssertionError("Sleeper re-read")), \
                mock.patch.object(sync_fleaflicker, 'api', return_value=standings):
            out2, failed2, pickers2, _ = sync_fleaflicker.sleeper_draft_results(
                {"id": "181202", "merge_into": "Hail Mary Jane Congregation"}, trades, 2020, history)
        self.assertEqual((out2, failed2, pickers2), (out, failed, pickers))


class FleaflickerProfileMarkers(unittest.TestCase):
    def test_set_and_read_checked_seasons(self):
        rows = [SEC("LEAGUE PROFILE"), ["League ID", "1", "", "", "", "", ""], ["", "", "", "", "", "", ""],
                SEC("PAST SEASONS STANDINGS & CHAMPIONS")]
        sync_fleaflicker.set_checked(rows, "Fleaflicker Moves Checked", {2017, 2016})
        self.assertEqual(rows[2][:2], ["Fleaflicker Moves Checked", "2016, 2017"])
        sync_fleaflicker.set_checked(rows, "Fleaflicker Moves Checked", {2018})
        self.assertEqual(sync_fleaflicker.checked_seasons(rows, "Fleaflicker Moves Checked"), {2016, 2017, 2018})
        self.assertEqual(len(rows), 5)


def fake_fleaflicker(endpoint, **p):
    """A two-team Fleaflicker league that ran 2019-2020: one game a week, weeks 1-2."""
    season = p.get("season")
    team = lambda i: {"id": i, "name": f"T{i}", "owners": [{"displayName": f"o{i}"}]}  # noqa: E731
    if endpoint == "FetchLeagueStandings":
        return {"divisions": [{"teams": [dict(team(1), recordOverall={"wins": 2, "losses": 0}, pointsFor=200),
                                         dict(team(2), recordOverall={"wins": 0, "losses": 2}, pointsFor=150)]}]}
    if endpoint == "FetchLeagueScoreboard":
        if p["scoring_period"] > 2:
            return {"games": []}
        return {"eligibleSchedulePeriods": [{"ordinal": 1}, {"ordinal": 2}], "games": [{
            "id": f"{season}{p['scoring_period']}", "home": team(1), "away": team(2), "isFinalScore": True,
            "isChampionshipGame": p["scoring_period"] == 2, "homeScore": {"score": {"value": 100}}, "awayScore": {"score": {"value": 75}}}]}
    if endpoint == "FetchLeagueBoxscore":
        slot = lambda pos, a, b: {"position": {"label": pos, "eligibility": [pos]},  # noqa: E731
                                  "home": {"proPlayer": {"nameFull": a, "position": pos}, "viewingActualPoints": {"value": 100}},
                                  "away": {"proPlayer": {"nameFull": b, "position": pos}, "viewingActualPoints": {"value": 75}}}
        return {"lineups": [{"group": "START", "slots": [slot("QB", "Home QB", "Away QB")]}]}
    if endpoint == "FetchLeagueTransactions":
        ms = lambda y, m, d: int(__import__("datetime").datetime(y, m, d, 12).timestamp() * 1000)  # noqa: E731
        return {"items": [
            {"timeEpochMilli": ms(2021, 9, 20), "transaction": {"type": "TRANSACTION_ADD", "team": team(1), "player": {"proPlayer": {"nameFull": "Too New", "position": "WR"}}}},
            {"timeEpochMilli": ms(2020, 10, 1), "transaction": {"type": "TRANSACTION_CLAIM", "team": team(2), "bidAmount": 4, "player": {"proPlayer": {"nameFull": "Waiver Guy", "position": "RB"}}}},
            {"timeEpochMilli": ms(2019, 10, 1), "transaction": {"type": "TRANSACTION_ADD", "team": team(1), "player": {"proPlayer": {"nameFull": "Old Add", "position": "TE"}}}},
            {"timeEpochMilli": ms(2018, 10, 1), "transaction": {"type": "TRANSACTION_ADD", "team": team(1), "player": {"proPlayer": {"nameFull": "Before", "position": "K"}}}},
        ]}
    if endpoint == "FetchTrades":
        return {"trades": []}
    if endpoint == "FetchLeagueDraftBoard":
        if season != 2019:
            return {}   # no board (drafted elsewhere)
        pick = lambda rnd, slot, tid, name: {"slot": {"round": rnd, "slot": slot}, "team": {"id": tid},  # noqa: E731
                                             "player": {"proPlayer": {"nameFull": name, "position": "WR"}}}
        # snake: team 2 used team 1's 2nd-round pick (and its own)
        return {"draftOrder": [{"id": 1}, {"id": 2}], "orderedSelections": [
            pick(1, 1, 1, "First"), pick(1, 2, 2, "Second"), pick(2, 1, 2, "Third"), pick(2, 2, 2, "Fourth")]}
    return None


class FleaflickerMergedLeagueHistory(DraftCacheIsolated):
    """A league's Fleaflicker years (merge_into) get lineups and waiver moves in the Sleeper block."""
    LEAGUE = {"name": "Old (Fleaflicker era)", "platform": "fleaflicker", "id": "9", "type": "dynasty",
              "start_season": 2019, "end_season": 2020, "merge_into": "Main"}

    def sleeper_block(self):
        return [SEC("LEAGUE PROFILE"), ["League ID", "S1", "", "", "", "", ""], ["", "", "", "", "", "", ""],
                SEC("PAST SEASONS STANDINGS & CHAMPIONS"), ["Season"], ["2021", "T1 (o1)", "9-5", "1", "Regular Season", "", ""],
                ["", "", "", "", "", "", ""], SEC("TRADE HISTORY (ALL-TIME & ALL SEASONS)"), ["Season"],
                ["", "", "", "", "", "", ""], SEC("ALL-TIME MATCHUPS & SCHEDULE (ALL SEASONS)"), ["Season"],
                ["2021", "Week 1", "1", "T1 (o1)", "1", "T2 (o2)", "2"], ["", "", "", "", "", "", ""],
                [sync_fleaflicker.LINEUPS_HEADER, "", "", "", "", "", ""], ["Season"],
                ["2021", "Week 1", "T1 (o1)", "1", "1", "", ""], ["", "", "", "", "", "", ""],
                [sync_fleaflicker.MOVES_HEADER, "", "", "", "", "", "", ""], ["Season"],
                ["2021", "Week 2", "9/20/2021", "T1 (o1)", "Free Agent", "Sleeper Add (WR)", "", ""]]

    def run_sync(self, block):
        with mock.patch.object(sync_fleaflicker, "api", side_effect=fake_fleaflicker), \
                mock.patch.object(sync_fleaflicker, "current_season", return_value=2026):
            data = sync_fleaflicker.collect_league(self.LEAGUE, None, block)
        return sync_fleaflicker.merge_into_existing(block, data, 2019, data["last"])

    def test_lineups_and_moves_spliced_into_sleeper_block(self):
        merged = self.run_sync(self.sleeper_block())
        lineups = sync_fleaflicker.existing_section_rows(merged, "LINEUPS")
        self.assertEqual(sorted({r[0] for r in lineups}), ["2019", "2020", "2021"])
        self.assertEqual(len([r for r in lineups if r[0] == "2020"]), 4)   # 2 teams x 2 weeks
        self.assertIn("Home QB (QB) 100.00", next(r for r in lineups if r[0] == "2020")[5])
        moves = sync_fleaflicker.existing_section_rows(merged, "FREE AGENT")
        self.assertEqual([(r[0], r[5]) for r in moves],
                         [("2021", "Sleeper Add (WR)"), ("2020", "Waiver Guy (RB)"), ("2019", "Old Add (TE)")])
        self.assertEqual(sync_fleaflicker.checked_seasons(merged, sync_fleaflicker.MOVES_CHECKED), {2019, 2020})

        # A second run reuses what is stored: no duplicate rows, no more box score calls
        with mock.patch.object(sync_fleaflicker, "fetch_lineup_rows", side_effect=AssertionError("refetched")):
            again = self.run_sync(merged)
        for word in ("LINEUPS", "FREE AGENT", "MATCHUPS", "STANDINGS"):
            self.assertEqual(sync_fleaflicker.existing_section_rows(again, word),
                             sync_fleaflicker.existing_section_rows(merged, word), word)

    def test_draft_boards_spliced_and_read_once(self):
        merged = self.run_sync(self.sleeper_block())
        drafts = sync_fleaflicker.existing_section_rows(merged, "DRAFT HISTORY")
        self.assertEqual([r[:6] for r in drafts], [
            ["2019", "Rookie", "1", "1", "T1 (o1)", "First (WR)"], ["2019", "Rookie", "1", "2", "T2 (o2)", "Second (WR)"],
            ["2019", "Rookie", "2", "3", "T2 (o2)", "Third (WR)"], ["2019", "Rookie", "2", "4", "T2 (o2)", "Fourth (WR)"]])
        self.assertEqual(sync_fleaflicker.checked_seasons(merged, sync_fleaflicker.DRAFTS_CHECKED), {2019, 2020})
        # Team 2 made both round-2 picks: one of them was team 1's
        self.assertEqual(sorted((r[2], r[4], r[6]) for r in drafts if r[6]), [("2", "T2 (o2)", "T1 (o1)")])

        def no_boards(endpoint, **p):
            if endpoint == "FetchLeagueDraftBoard":
                raise AssertionError("board re-read")
            return fake_fleaflicker(endpoint, **p)
        with mock.patch.object(sync_fleaflicker, "api", side_effect=no_boards), \
                mock.patch.object(sync_fleaflicker, "current_season", return_value=2026):
            data = sync_fleaflicker.collect_league(self.LEAGUE, None, merged)
        again = sync_fleaflicker.merge_into_existing(merged, data, 2019, data["last"])
        self.assertEqual(sync_fleaflicker.existing_section_rows(again, "DRAFT HISTORY"), drafts)

    def test_finished_boards_are_read_from_the_saved_file(self):
        calls = []

        def counting(endpoint, **p):
            if endpoint == "FetchLeagueDraftBoard":
                calls.append(p["season"])
            return fake_fleaflicker(endpoint, **p)
        trades = [{"approvedOn": 1, "teams": [{"team": {"id": 2}, "picksObtained": [{"season": 2019, "slot": {"round": 2}, "originalOwner": {"id": 1}}]},
                                              {"team": {"id": 1}}]}]
        run = lambda: sync_fleaflicker.fetch_draft_results("9", trades, 2019, 2026)  # noqa: E731
        with mock.patch.object(sync_fleaflicker, "api", side_effect=counting), \
                mock.patch.object(sync_fleaflicker, "current_season", return_value=2026):
            first = run()
            self.assertEqual(calls, [2019])
            self.new_run()
            self.assertEqual(run(), first)          # same picks, read from the file
            self.assertEqual(calls, [2019])
            self.new_run()
            with mock.patch.object(sync_fleaflicker, "FULL_REFRESH", True):
                self.assertEqual(run(), first)      # full refresh reads Fleaflicker again
            self.assertEqual(calls, [2019, 2019])

    def test_this_seasons_board_is_saved_only_after_kickoff(self):
        with mock.patch.object(sync_fleaflicker, "api", return_value={}), \
                mock.patch.object(sync_fleaflicker, "current_season", return_value=2026):
            self.assertFalse(sync_fleaflicker.draft_finished(2026, sync_fleaflicker.date(2026, 6, 1)))
            self.assertTrue(sync_fleaflicker.draft_finished(2026, sync_fleaflicker.date(2026, 9, 11)))
            self.assertTrue(sync_fleaflicker.draft_finished(2025, sync_fleaflicker.date(2026, 6, 1)))
            with mock.patch.object(sync_fleaflicker, "draft_finished", side_effect=lambda y: y < 2026):
                sync_fleaflicker.draft_board("9", 2026)
                sync_fleaflicker.draft_board("9", 2018)   # no board that year: saved as empty
            self.assertEqual(sync_fleaflicker.draft_cache()["boards"], {"9:2018": {}})

    def test_trimmed_board_parses_the_same(self):
        board = fake_fleaflicker("FetchLeagueDraftBoard", season=2019)
        board["orderedSelections"][0]["player"]["proPlayer"]["headshotUrl"] = "x"   # dropped when saved
        board["orderedSelections"][0]["team"].update(name="T1", owners=[{"displayName": "o1", "id": 5}], logoUrl="y")
        trimmed = sync_fleaflicker.trim_board(board)
        self.assertEqual(sync_fleaflicker.parse_draft_board(trimmed, 2019), sync_fleaflicker.parse_draft_board(board, 2019))
        self.assertEqual(sync_fleaflicker.draft_board_rows(trimmed, 2019, {}), sync_fleaflicker.draft_board_rows(board, 2019, {}))
        self.assertNotIn("headshotUrl", json.dumps(trimmed))

    def test_season_with_a_missing_box_score_is_retried(self):
        def flaky(endpoint, **p):
            if endpoint == "FetchLeagueBoxscore" and str(p.get("fantasy_game_id")) == "20192":
                return None
            return fake_fleaflicker(endpoint, **p)
        with mock.patch.object(sync_fleaflicker, "api", side_effect=flaky), \
                mock.patch.object(sync_fleaflicker, "current_season", return_value=2026):
            data = sync_fleaflicker.collect_league(self.LEAGUE, None, self.sleeper_block())
        self.assertEqual(sorted({r[0] for r in data["lineups"]}), ["2020"])
        self.assertEqual(data["checked"][sync_fleaflicker.LINEUPS_CHECKED], {2020})


if __name__ == '__main__':
    unittest.main()


class TradeValuesAtGrade(unittest.TestCase):
    PLAYERS = '"player","pos","ecr_1qb","ecr_2qb","value_1qb","value_2qb"\n"Star Guy Jr.","WR",1,2,10000,9000\n"Mid Guy","RB",50,40,4000,4500\n"Deep Guy","TE",150,150,500,400\n'
    PICKS = '"player","pos","ecr_1qb","ecr_2qb"\n"2027 Early 1st","PICK",50,40\n"2027 Late 1st","PICK",150,150\n"2026 Pick 1.01","PICK",1,2\n'

    def setUp(self):
        self.snap = sync_trade_values.Snapshot(self.PLAYERS, self.PICKS)

    def test_players_and_drafted_picks(self):
        d = sync_trade_values.dt.date(2026, 10, 1)
        self.assertEqual(sync_trade_values.item_value("Star Guy (WR)", self.snap, d), 10000)
        self.assertEqual(sync_trade_values.item_value("2024 Round 1st Pick (originally from A (a)) -> Resulted in drafting: Mid Guy (RB)", self.snap, d), 4000)
        self.assertEqual(sync_trade_values.item_value("Unknown Guy (K)", self.snap, d), 0)

    def test_picks_by_draft_state(self):
        d = sync_trade_values.dt.date(2026, 10, 1)
        # 2027 1st: average of Early (ECR 50 -> 4000) and Late (ECR 150 -> 500)
        self.assertEqual(sync_trade_values.item_value("2027 Round 1st Pick (originally from A (a))", self.snap, d), 2250)
        # 2026 draft is done by October and no player was recorded
        self.assertEqual(sync_trade_values.item_value("2026 Round 1st Pick", self.snap, d), 0)

    def test_superflex_columns(self):
        snap = sync_trade_values.Snapshot(self.PLAYERS, self.PICKS, superflex=True)
        self.assertEqual(snap.player("Mid Guy"), 4500)

    def test_items_and_marks(self):
        bd = "A received: [X (WR), 2027 Round 1st Pick (originally from B (b))] <---> B received: [Y (RB)]"
        self.assertEqual(sync_trade_values.trade_items(bd), ["X (WR)", "2027 Round 1st Pick (originally from B (b))", "Y (RB)"])
        master = {"L": [SEC("TRADE HISTORY"), ["Season"], ["2023", "10/1/2023", "Week 5", "A & B", bd, "", ""],
                        ["2024", "10/1/2024", "Week 5", "A & B", bd, "", ""]]}
        with mock.patch.object(sync_trade_values.league_config, 'leagues', return_value=[]):
            due = list(sync_trade_values.due_trades(master, sync_trade_values.dt.date(2026, 10, 26)))
        self.assertEqual([(k.split('||')[2], m.isoformat()) for k, _, _, m in due], [("10/1/2023", "2026-10-01")])

    def test_2019_ranking_only_snapshot(self):
        players = 'mergename,pos,dynoECR,dyno2QBECR\nOld Star,WR,1,3\nOld Mid,RB,100,90\n'
        picks = 'mergename,pos,dynoECR,dyno2QBECR\n2019 Pick 14,PICK,50,40\n2020 1st,PICK,150,150\n'
        snap = sync_trade_values.Snapshot(players, picks, reference_curve=self.snap.curve)
        self.assertEqual(snap.player("Old Star"), 10000)
        self.assertEqual(snap.player("Old Mid"), 2250)  # ECR 100 halfway between 50 (4000) and 150 (500)
        self.assertEqual(snap.pick(2019, 2), 4000)  # overall pick 14 is a 2nd-rounder
        self.assertEqual(snap.pick(2020, 1), 500)

    def test_picks_only_trade_waits_for_rookie_seasons(self):
        r = ["2023", "3/1/2023", "Week 1", "A & B", "A received: [2024 Round 1st Pick] <---> B received: [2025 Round 2nd Pick -> Resulted in drafting: Z (WR)]", "", ""]
        self.assertEqual(sync_trade_values.grading_date(r), sync_trade_values.dt.date(2028, 6, 1))
        r[4] = "A received: [X (WR)] <---> B received: [2025 Round 2nd Pick]"
        self.assertEqual(sync_trade_values.grading_date(r), sync_trade_values.dt.date(2026, 3, 1))

    def test_main_saves_trade_day_and_grade_values(self):
        import json, tempfile
        bd = "A received: [Star Guy (WR)] <---> B received: [2027 Round 1st Pick]"
        master = {"L": [SEC("TRADE HISTORY"), ["Season"], ["2023", "10/1/2023", "Week 5", "A & B", bd, "", ""],
                        ["2026", "10/20/2026", "Week 7", "A & B", bd, "", ""]]}
        raw = lambda self, date, today, exact=False: (date, TradeValuesAtGrade.PLAYERS, TradeValuesAtGrade.PICKS)  # noqa: E731
        with tempfile.TemporaryDirectory() as d, mock.patch.object(sync_trade_values.History, 'raw', raw), \
                mock.patch.object(sync_trade_values.league_config, 'leagues', return_value=[]), \
                mock.patch.object(sync_trade_values, 'load_aliases', return_value={}), \
                mock.patch.multiple(sync_trade_values, MASTER=os.path.join(d, 'm.json'), KTC=os.path.join(d, 'k.json'),
                                    RSO=os.path.join(d, 'r.json'), OUTPUT=os.path.join(d, 'o.json')):
            json.dump(master, open(sync_trade_values.MASTER, 'w'))
            sync_trade_values.main(today=sync_trade_values.dt.date(2026, 10, 26))
            out = json.load(open(sync_trade_values.OUTPUT))['trades']
        old, new = out["L||2023||10/1/2023||" + bd], out["L||2026||10/20/2026||" + bd]
        self.assertEqual(old['trade_day']['as_of'], "2023-10-01")
        self.assertEqual(old['grade']['mark'], "2026-10-01")
        self.assertEqual(old['grade']['values']["Star Guy (WR)"], 10000)
        self.assertNotIn('grade', new)
        self.assertEqual(new['trade_day']['values']["2027 Round 1st Pick"], 2250)
        # Deal values for both; today's values only for the pending one
        self.assertEqual(old['deal']['v'], sync_trade_values.DEAL_VERSION)
        self.assertEqual(old['deal']['values']["Star Guy (WR)"], 10000)
        self.assertEqual(new['deal']['values']["2027 Round 1st Pick"], 2250)  # no standings -> round average
        self.assertNotIn('now', old)
        self.assertEqual(new['now']['as_of'], "2026-10-26")
        # Final values (outcome grade's value held) only once the grading date has passed
        self.assertEqual(old['final']['mark'], "2026-10-01")
        self.assertEqual(old['final']['values']["Star Guy (WR)"], 10000)
        self.assertNotIn('final', new)

    def test_todays_files_are_fetched_once(self):
        # Every pending trade asks for them, and GitHub turns away a run that fetches them hundreds of times
        today = sync_trade_values.dt.date(2026, 10, 26)
        with mock.patch.object(sync_trade_values, 'fetch_text', side_effect=lambda url: url.rsplit('/', 1)[-1]) as fetch:
            history = sync_trade_values.History()
            got = [history.raw(today, today), history.raw(today - sync_trade_values.dt.timedelta(days=3), today)]
        self.assertEqual(got, [(today, 'values-players.csv', 'values-picks.csv')] * 2)
        self.assertEqual(fetch.call_count, 2)

    def trade_values(self, date, pick, raw, saved=None, file='RSO'):
        """What a run saves for one trade on that date, Star Guy for the pick, in a league of that file"""
        import json, pathlib, tempfile
        bd = f"A received: [Star Guy (WR)] <---> B received: [{pick}]"
        league = {"R": [SEC("TRADE HISTORY"), ["Season"], ["2026", date, "Week 7", "A & B", bd, "Star Guy (WR): $9 through 2027", ""]]}
        with tempfile.TemporaryDirectory() as d, mock.patch.object(sync_trade_values.History, 'raw', raw), \
                mock.patch.object(sync_trade_values.league_config, 'leagues', return_value=[]), \
                mock.patch.object(sync_trade_values, 'load_aliases', return_value={}), \
                mock.patch.multiple(sync_trade_values, MASTER=os.path.join(d, 'm.json'), KTC=os.path.join(d, 'k.json'),
                                    RSO=os.path.join(d, 'r.json'), OUTPUT=os.path.join(d, 'o.json')):
            key = f"R||2026||{date}||{bd}"
            for name, data in (('MASTER', {}), ('RSO', {}), (file, league), ('OUTPUT', {'trades': {key: saved} if saved else {}})):
                pathlib.Path(getattr(sync_trade_values, name)).write_text(json.dumps(data))
            sync_trade_values.main(today=sync_trade_values.dt.date(2026, 10, 26))
            return json.loads(pathlib.Path(sync_trade_values.OUTPUT).read_text(encoding='utf-8'))['trades'][key]

    def test_rso_trades_get_superflex_values_for_the_deal_only(self):
        # Their deal grade counts contracts, and RSO has no lineups for an outcome grade
        raw = lambda self, date, today, exact=False: (date, TradeValuesAtGrade.PLAYERS, TradeValuesAtGrade.PICKS)  # noqa: E731
        got = self.trade_values("10/20/2026", "2027 Round 1st Pick", raw)
        self.assertEqual(list(got), ['deal'])
        self.assertEqual(got['deal']['values']["Star Guy (WR)"], 9000)
        # Saved values are kept
        saved = {'deal': {**got['deal'], 'values': {"Star Guy (WR)": 1}}}
        self.assertEqual(self.trade_values("10/20/2026", "2027 Round 1st Pick", raw, saved), saved)

    def test_picks_skip_the_weeks_with_flat_pick_values(self):
        # Every February the source has ranked 3rd-round picks nearly like 1sts: those weeks use the last normal pick values
        date = sync_trade_values.dt.date
        normal = '"player","pos","ecr_1qb","ecr_2qb"\n"2027 1st","PICK",50,40\n"2027 3rd","PICK",150,150\n'
        flat = '"player","pos","ecr_1qb","ecr_2qb"\n"2027 1st","PICK",50,40\n"2027 3rd","PICK",60,50\n'
        old = TradeValuesAtGrade.PLAYERS.replace('9000', '8000')

        def raw(self, day, today, exact=False):
            if day < date(2026, 1, 30):
                return None
            return (date(2026, 2, 13), TradeValuesAtGrade.PLAYERS, flat) if day >= date(2026, 2, 13) else \
                (date(2026, 2, 6), old, flat) if day >= date(2026, 2, 6) else (date(2026, 1, 30), old, normal)
        for file, star, third in (('RSO', 9000, 400), ('MASTER', 10000, 500)):   # superflex, one quarterback
            with self.subTest(file):
                got = self.trade_values("2/15/2026", "2027 Round 3rd Pick", raw, file=file)['deal']
                self.assertEqual(got['values'], {"Star Guy (WR)": star, "2027 Round 3rd Pick": third})
                self.assertEqual(got['as_of'], "2026-02-13")


class DealValues(unittest.TestCase):
    PICKS = ('"player","pos","ecr_1qb","ecr_2qb"\n"2027 Early 1st","PICK",50,40\n"2027 Late 1st","PICK",150,150\n'
             '"2026 Pick 1.02","PICK",50,40\n"2026 Pick 1.11","PICK",150,150\n')

    def setUp(self):
        self.snap = sync_trade_values.Snapshot(TradeValuesAtGrade.PLAYERS, self.PICKS)

    def test_pick_tiers_from_names_and_slots(self):
        self.assertEqual(self.snap.pick_tier(2027, 1, 'Early'), 4000)
        self.assertEqual(self.snap.pick_tier(2027, 1, 'Late'), 500)
        self.assertEqual(self.snap.pick_tier(2027, 1, None), 2250)   # no tier: round average
        self.assertEqual(self.snap.pick_tier(2027, 1, 'Mid'), 2250)  # tier not listed: round average
        self.assertEqual(self.snap.pick_tier(2026, 1, 'Early'), 4000)  # slot 1.02 is an Early 1st

    def test_deal_item_rules(self):
        d = sync_trade_values.dt.date
        v = sync_trade_values.deal_item_value
        drafted = "2027 Round 1st Pick -> Resulted in drafting: Mid Guy (RB)"
        # On the trade date a pick is always a pick, even if the draft (and who it became) came later
        self.assertEqual(v(drafted, self.snap, d(2027, 3, 1), 'Late'), 500)
        self.assertEqual(v(drafted, self.snap, d(2027, 7, 1), 'Late'), 500)
        self.assertEqual(v("2027 Round 1st Pick", self.snap, d(2027, 9, 15), 'Early'), 4000)
        # Later (final/now values): an unused pick stays a pick through the summer (item_value says 0 from June 1)
        self.assertEqual(v("2027 Round 1st Pick", self.snap, d(2027, 7, 15), 'Early', at_trade=False), 4000)
        self.assertEqual(sync_trade_values.item_value("2027 Round 1st Pick", self.snap, d(2027, 7, 15)), 0)
        self.assertEqual(v("2027 Round 1st Pick", self.snap, d(2027, 9, 15), at_trade=False), 0)
        # ...a pick is a pick before June 1 even when its player is known, and the player after
        self.assertEqual(v(drafted, self.snap, d(2027, 3, 1), 'Late', at_trade=False), 500)
        self.assertEqual(v(drafted, self.snap, d(2027, 7, 1), at_trade=False), 4000)
        # A name DynastyProcess lists differently is found through the Sleeper-id aliases
        self.assertEqual(v("William Mid (RB)", self.snap, d(2026, 1, 1)), 0)
        self.snap.aliases = {"william mid": ["mid guy"]}
        self.assertEqual(v("William Mid (RB)", self.snap, d(2026, 1, 1)), 4000)

    def test_side_item_keys_split_a_same_label_swap(self):
        sides = [('A', ['2025 Round 1st Pick', 'Mid Guy (RB)']), ('B', ['2025 Round 1st Pick'])]
        keys = sync_trade_values.side_item_keys(sides)
        self.assertEqual(keys[(0, '2025 Round 1st Pick')], '0|2025 Round 1st Pick')
        self.assertEqual(keys[(1, '2025 Round 1st Pick')], '1|2025 Round 1st Pick')
        self.assertEqual(keys[(0, 'Mid Guy (RB)')], 'Mid Guy (RB)')

    def test_tier_from_record_at_the_time(self):
        d = sync_trade_values.dt.date
        games = []
        # 6 teams, 5 weeks of 2026: a beats everyone, f loses every game
        teams = ['a', 'b', 'c', 'd', 'e', 'f']
        for wk in range(1, 6):
            for i in range(0, 6, 2):
                games.append((2026, wk, teams[i], teams[i + 1], 100 - i, 90 - i))
        # owner records: a, c, e win every week; b, d, f lose -> ranked by points for among equals
        cfg = {'playoff_start_week': {'2015': 15}}
        self.assertEqual(sync_trade_values.tier_at(games, cfg, 'f', 2027, d(2026, 12, 1)), 'Early')
        self.assertEqual(sync_trade_values.tier_at(games, cfg, 'a', 2027, d(2026, 12, 1)), 'Late')
        # Only 3 weeks played by mid-September-ish: too early to tell
        self.assertIsNone(sync_trade_values.tier_at(games, cfg, 'f', 2027, d(2026, 9, 28)))
        self.assertIsNone(sync_trade_values.tier_at(games, cfg, 'zz', 2027, d(2026, 12, 1)))

    def test_pick_original_owner(self):
        sides = [("Team A (a)", ["2027 Round 1st Pick"]), ("Team B (b)", ["2027 Round 2nd Pick (originally from Team C (c))"])]
        al = ({}, {})
        self.assertEqual(sync_trade_values.pick_original_owner("2027 Round 1st Pick", "Team A (a)", sides, al), "b")
        self.assertEqual(sync_trade_values.pick_original_owner("2027 Round 2nd Pick (originally from Team C (c))", "Team B (b)", sides, al), "c")


    def test_removed_picks_use_the_league_cap(self):
        d = sync_trade_values.dt.date
        v = sync_trade_values.deal_item_value
        cfg = {'max_rookie_rounds': {'2025': 3}}
        snap = sync_trade_values.Snapshot(TradeValuesAtGrade.PLAYERS, self.PICKS +
                                         '"2025 3rd","PICK",100,100\n"2025 4th","PICK",200,200\n')
        late = "2025 Round 4th Pick (originally from Kickass (rprichards1973))"
        fourth = snap.pick_tier(2025, 4, None)
        third = snap.pick_tier(2025, 3, None)
        self.assertGreater(fourth, 0)
        self.assertGreater(third, 0)
        # Before the cap: a 2022 trade still values the 2025 4th as a pick
        self.assertEqual(v(late, snap, d(2022, 10, 4), None, True, cfg), fourth)
        # After the cap takes effect (January 1 of the first capped season): deal value is 0
        self.assertEqual(v(late, snap, d(2025, 7, 23), None, True, cfg), 0)
        # Outcome value is always 0, even in the summer when an unused pick would otherwise stay a pick
        self.assertEqual(v(late, snap, d(2025, 5, 1), None, False, cfg), 0)
        # A 3rd in the same year is unaffected
        self.assertEqual(v("2025 Round 3rd Pick", snap, d(2025, 7, 23), None, True, cfg), third)

    def test_unused_pick_is_a_pick_on_the_deal_and_zero_later(self):
        d = sync_trade_values.dt.date
        v = sync_trade_values.deal_item_value
        unused = "2027 Round 1st Pick (originally from Team A (a)) -> pick unused"
        early = self.snap.pick_tier(2027, 1, 'Early')
        self.assertGreater(early, 0)
        # Deal: the pick existed when it was traded
        self.assertEqual(v(unused, self.snap, d(2026, 11, 1), 'Early', True), early)
        # Outcome / later values: no player was drafted
        self.assertEqual(v(unused, self.snap, d(2027, 7, 15), 'Early', False), 0)
        self.assertEqual(v(unused, self.snap, d(2027, 10, 1), None, False), 0)
        # An unlabeled open pick is still a pick through the summer
        self.assertEqual(v("2027 Round 1st Pick", self.snap, d(2027, 7, 15), 'Early', False), early)


class MaxRookieRounds(unittest.TestCase):
    def setUp(self):
        import league_config
        self.lc = league_config
        self.cfg = {'max_rookie_rounds': {'2025': 3}}

    def test_latest_key_on_or_before_the_year_wins(self):
        d = __import__('datetime').date
        self.assertIsNone(self.lc.max_rookie_rounds(self.cfg, 2024))
        self.assertEqual(self.lc.max_rookie_rounds(self.cfg, 2025), 3)
        self.assertEqual(self.lc.max_rookie_rounds(self.cfg, 2029), 3)
        self.assertEqual(self.lc.max_rookie_rounds({'max_rookie_rounds': {'2025': 3, '2030': 2}}, 2029), 3)
        self.assertEqual(self.lc.max_rookie_rounds({'max_rookie_rounds': {'2025': 3, '2030': 2}}, 2030), 2)
        self.assertFalse(self.lc.pick_is_removed(self.cfg, 2024, 5))
        self.assertFalse(self.lc.pick_is_removed(self.cfg, 2025, 3))
        self.assertTrue(self.lc.pick_is_removed(self.cfg, 2025, 4))
        self.assertTrue(self.lc.pick_is_removed(self.cfg, 2027, 5))
        self.assertFalse(self.lc.pick_removed_as_of(self.cfg, 2025, 4, d(2024, 12, 31)))
        self.assertTrue(self.lc.pick_removed_as_of(self.cfg, 2025, 4, d(2025, 1, 1)))
        self.assertEqual(self.lc.removed_pick_note(self.cfg, 2025), 'pick removed (league moved to 3 rounds)')

    def test_mark_removed_picks_is_idempotent_and_skips_used_picks(self):
        rows = [
            ['2025', '7/23/2025', 'Week 1', 'A & B',
             'A received: [Nothing] <---> B received: [2025 Round 4th Pick (originally from B), 2025 Round 5th Pick (originally from B)]', '', ''],
            ['2022', '10/4/2022', 'Week 4', 'A & B',
             'A received: [2025 Round 1st Pick (originally from B) -> Resulted in drafting: RJ Harvey (RB), 2025 Round 4th Pick (originally from B)] <---> B received: [Chris Godwin Jr. (WR)]', '', ''],
            ['2022', '10/18/2022', 'Week 6', 'A & B',
             'A received: [Mark Ingram (RB)] <---> B received: [2024 Round 4th Pick (originally from A) -> Resulted in drafting: Jalen McMillan (WR), 2025 Round 5th Pick (originally from A)]', '', ''],
        ]
        self.assertEqual(self.lc.mark_removed_picks(rows, self.cfg), 4)
        self.assertIn('2025 Round 4th Pick (originally from B) -> pick removed (league moved to 3 rounds)', rows[0][4])
        self.assertIn('2025 Round 5th Pick (originally from B) -> pick removed (league moved to 3 rounds)', rows[0][4])
        # The 2025 1st that was used, and the 2024 4th (before the cap), stay as they were
        self.assertIn('2025 Round 1st Pick (originally from B) -> Resulted in drafting: RJ Harvey (RB)', rows[1][4])
        self.assertIn('2024 Round 4th Pick (originally from A) -> Resulted in drafting: Jalen McMillan (WR)', rows[2][4])
        self.assertIn('2025 Round 4th Pick (originally from B) -> pick removed (league moved to 3 rounds)', rows[1][4])
        self.assertIn('2025 Round 5th Pick (originally from A) -> pick removed (league moved to 3 rounds)', rows[2][4])
        self.assertEqual(self.lc.mark_removed_picks(rows, self.cfg), 0)
        self.assertEqual(self.lc.mark_removed_picks(rows, {}), 0)


class CentralDatesAndTies(unittest.TestCase):

    def test_evening_trade_keeps_its_central_date(self):
        import league_config
        # 2025-11-10 02:30 UTC is 8:30pm on 11/9 in Chicago
        self.assertEqual(league_config.central_date(1762741800000), "11/9/2025")
        self.assertEqual(league_config.central_date(1762741800), "11/9/2025")
        self.assertEqual(league_config.central_date(None), "")
        self.assertEqual(sync_leagues.trade_row("2025", 10, {"type": "trade", "status": "complete", "created": 1762741800000,
                                                             "roster_ids": [1, 2], "adds": {}, "transaction_id": "t"},
                                                {1: "A", 2: "B"}, {})[1], "11/9/2025")

    def test_record_with_ties(self):
        import league_config
        self.assertEqual(league_config.record_str(5, 4), "5-4")
        self.assertEqual(league_config.record_str(5, 4, 1), "5-4-1")

    def test_frozen_values_follow_a_trade_whose_date_moved(self):
        import datetime as dt
        r = ["2024", "11/9/2024", "Week 10", "A & B", "A received: [X (WR)] <---> B received: [Y (RB)]", "t", ""]
        frozen = {"L||2024||11/10/2024||" + r[4]: {"trade_day": {"as_of": "2024-11-08", "values": {"X (WR)": 5}},
                                                 "grade": {"mark": "2027-11-10", "as_of": "2027-11-06", "values": {}}}}
        got = sync_trade_values.moved_entry(sync_trade_values.frozen_by_trade(frozen), "L", r,
                                            dt.date(2024, 11, 9), dt.date(2027, 11, 9))
        self.assertEqual(got["trade_day"]["values"], {"X (WR)": 5})
        self.assertEqual(got["grade"]["mark"], "2027-11-09")
        far = sync_trade_values.moved_entry(sync_trade_values.frozen_by_trade(frozen), "L", r,
                                            dt.date(2024, 11, 1), dt.date(2027, 11, 1))
        self.assertEqual(far, {})


class FleaflickerAcquiredPicks(unittest.TestCase):
    def test_acquired_picks_name_the_original_team(self):
        raw = {
            "1": [{"yr": 2027, "rnd": 1, "orig": None, "owner": None},
                  {"yr": 2027, "rnd": 1, "orig": "2", "owner": "1"}],
            "2": [{"yr": 2027, "rnd": 2, "orig": None, "owner": None}],
        }
        acquired = {}
        picks = sync_fleaflicker.resolve_pick_strings(raw, {}, {"1": "A (a)", "2": "B (b)"}, acquired)
        self.assertEqual(picks["1"], "2027 Mid Round 1, 2027 Mid Round 1")
        self.assertEqual(acquired, {"1": "2027 Round 1 from B (b)", "2": ""})
        # Old callers that pass no labels still get the same pick strings
        self.assertEqual(sync_fleaflicker.resolve_pick_strings(raw, {}), picks)
