"""PhoRanker scores bounded, segmented windows while retaining passage identities."""
import os
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from apps.backend.integrations.providers import reranker


class WordTokenizer:
    def __init__(self):
        self.ids = {}
        self.words = {}

    def encode(self, text, add_special_tokens=False):
        result = []
        for word in text.split():
            if word not in self.ids:
                identity = len(self.ids) + 1
                self.ids[word] = identity
                self.words[identity] = word
            result.append(self.ids[word])
        return result

    def decode(self, ids, skip_special_tokens=True):
        return ' '.join(self.words[identity] for identity in ids)

    def num_special_tokens_to_add(self, pair=False):
        return 4 if pair else 2


class PhoRankerWindowTests(unittest.TestCase):
    def setUp(self):
        self.model = Mock(tokenizer=WordTokenizer())
        self.segmenter = Mock()
        self.segmenter.word_segment.side_effect = lambda text: [
            text.replace('Tự Đức', 'Tự_Đức').replace('đáp án', 'đáp_án')
        ]
        self.settings = reranker.RerankSettings(max_length=16)
        self.model.predict.side_effect = lambda pairs, **_: [
            0.95 if 'đáp_án' in passage else 0.1 for _, passage in pairs
        ]
        self.enterContext(patch.object(reranker, '_model', return_value=self.model))
        self.enterContext(patch.object(reranker, '_segmenter', return_value=self.segmenter))

    def test_short_passage_scores_once_with_word_segmentation(self):
        scores = reranker.score_passages('Tự Đức', ['Tự Đức có hồ.'], settings=self.settings)
        self.assertEqual(scores, [0.1])
        self.assertEqual(self.model.predict.call_args.args[0], [('Tự_Đức', 'Tự_Đức có hồ.')])

    def test_long_passage_scores_at_most_two_bounded_windows_and_keeps_middle_answer(self):
        words = ['nền'] * 22 + ['đáp_án'] + ['nền'] * 25
        scores = reranker.score_passages('đáp án', [' '.join(words)], settings=self.settings)
        pairs = self.model.predict.call_args.args[0]
        self.assertEqual(scores, [0.95])
        self.assertEqual(len(pairs), 2)
        self.assertTrue(any('đáp_án' in passage for _, passage in pairs))
        self.assertTrue(all(len(self.model.tokenizer.encode(query)) +
                            len(self.model.tokenizer.encode(passage)) + 4 <= 16
                            for query, passage in pairs))

    def test_no_query_match_covers_beginning_and_end_of_long_passage(self):
        words = ['đầu'] + ['nền'] * 40 + ['cuối']
        reranker.score_passages('khác', [' '.join(words)], settings=self.settings)
        passages = [passage for _, passage in self.model.predict.call_args.args[0]]
        self.assertEqual(len(passages), 2)
        self.assertIn('đầu', passages[0])
        self.assertIn('cuối', passages[1])

    def test_best_window_score_is_returned_per_original_passage(self):
        long = ' '.join(['nền'] * 20 + ['đáp_án'] + ['nền'] * 20)
        scores = reranker.score_passages('đáp án', ['ngắn', long, 'khác'], settings=self.settings)
        self.assertEqual(scores, [0.1, 0.95, 0.1])
        self.assertLessEqual(len(self.model.predict.call_args.args[0]), 5)

    def test_empty_batch_does_not_initialize_segmenter_or_model(self):
        with patch.object(reranker, '_model') as model, patch.object(reranker, '_segmenter') as segmenter:
            self.assertEqual(reranker.score_passages('câu hỏi', []), [])
        model.assert_not_called()
        segmenter.assert_not_called()

    def test_reencoded_window_does_not_exceed_pair_limit(self):
        class BoundaryTokenizer(WordTokenizer):
            def __init__(self):
                super().__init__()
                self.decoded = set()

            def decode(self, ids, skip_special_tokens=True):
                text = super().decode(ids, skip_special_tokens=skip_special_tokens)
                self.decoded.add(text)
                return text

            def encode(self, text, add_special_tokens=False):
                ids = super().encode(text, add_special_tokens=add_special_tokens)
                return [0, 0] + ids if text in self.decoded and len(text.split()) > 2 else ids

        self.model.tokenizer = BoundaryTokenizer()
        self.settings = reranker.RerankSettings(max_length=16)
        reranker.score_passages('edge', [' '.join(['filler'] * 10 + ['edge'] + ['filler'] * 10)],
                                settings=self.settings)
        for question, passage in self.model.predict.call_args.args[0]:
            self.assertLessEqual(len(self.model.tokenizer.encode(question)) +
                                 len(self.model.tokenizer.encode(passage)) + 4, 16)


class PhoRankerInitializationTests(unittest.TestCase):
    def test_segmenter_initialization_preserves_process_working_directory(self):
        previous = os.getcwd()
        with tempfile.TemporaryDirectory() as directory:
            def initialize(**_):
                os.chdir(directory)
                return Mock()

            try:
                reranker._segmenter.cache_clear()
                with patch.dict('sys.modules', {'py_vncorenlp': SimpleNamespace(VnCoreNLP=initialize)}), \
                        patch.object(reranker, '_segmenter_dir', return_value=reranker.Path(directory)):
                    reranker._segmenter(reranker.RerankSettings())
                self.assertEqual(os.getcwd(), previous)
            finally:
                os.chdir(previous)
                reranker._segmenter.cache_clear()


if __name__ == '__main__':
    unittest.main()
