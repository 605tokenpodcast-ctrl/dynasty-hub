"""scripts/gazette.py: what an article is written from, and how it is saved for the league bot."""
import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'scripts'))
import gazette  # noqa: E402

BRIEF = {
    'league': "Dante's league", 'season': 2026, 'week': 16, 'final': True, 'written': False, 'board': 'A 117.00 – 102.00 D',
    'system': 'Be rude.', 'prompt': 'Final scores:\nA 117.00 – 102.00 D', 'avoid': 'Do not reuse:',
    'earlier': ['Andys league, week 16:\nOn the site', "Dante's league, week 15:\nLast week"],
}


class GazetteTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        for name, value in (('FOLDER', self.root / 'gazette'), ('BRIEFS', self.root / 'briefs'), ('fetch', lambda league='', week=0: BRIEF)):
            patch = mock.patch.object(gazette, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def run_script(self, *args):
        out = io.StringIO()
        with mock.patch.object(sys, 'argv', ['gazette.py', *args]), contextlib.redirect_stdout(out):
            gazette.main()
        return out.getvalue()

    def test_the_prompt_lists_articles_from_the_file_and_from_the_site_once(self):
        issue = {'articles': {'Andys league': {'text': 'In the file too'}, 'Roundhouse': {'text': 'Only in the file'}, "Dante's league": {'text': 'Own'}}}
        self.assertEqual(gazette.prompt_text(BRIEF, issue).split('Do not reuse:\n\n')[1].split('\n\n---\n\n'),
                         ['Roundhouse, week 16:\nOnly in the file', *BRIEF['earlier']])

    def test_an_article_is_saved_with_the_scores_it_was_written_from(self):
        self.assertIn('Be rude.', self.run_script('brief', "Dante's league"))
        article = self.root / 'a.md'
        article.write_text('**Headline**\n\nA beat D – barely.\n')
        self.run_script('save', "Dante's league", str(article))
        self.assertEqual(json.loads((self.root / 'gazette' / '2026-week-16.json').read_text(encoding='utf-8')), {
            'season': 2026, 'week': 16, 'articles': {"Dante's league": {'board': BRIEF['board'], 'text': '**Headline**\n\nA beat D – barely.'}}})

    def test_an_article_without_a_brief_is_refused(self):
        with self.assertRaises(SystemExit):
            self.run_script('save', "Dante's league", 'a.md')

    def test_problems(self):
        self.assertEqual(gazette.problems(BRIEF, '**Headline**\n\n' + 'word ' * 250 + '117.00'), [])
        self.assertEqual(len(gazette.problems(BRIEF, 'Headline 98.60')), 3)


if __name__ == '__main__':
    unittest.main()
