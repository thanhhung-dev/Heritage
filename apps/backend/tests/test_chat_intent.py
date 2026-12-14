"""Recognize advice that needs both internal context and web research."""
import unittest

from apps.backend.services.chat_intent import (
    has_visitor_info,
    is_visit_advice,
    is_visitor_ops,
)


class VisitIntentTests(unittest.TestCase):
    def test_pure_advice_is_recognized(self):
        for question in (
            'Tôi có 45 phút tham quan, nên ưu tiên xem gì?',
            'Mình thích lịch sử, nên xem gì ở Lăng Tự Đức?',
            'Gợi ý lịch trình tham quan 30 phút cho mình.',
            'Tư vấn cho tôi một lộ trình tham quan phù hợp.',
            'Tôi đi với bố mẹ, tham quan thế nào cho hợp lý?',
            'Tư vấn giúp mình chuyến đi Huế.',
            'Toi co 45 phut, nen uu tien xem gi?',
        ):
            with self.subTest(question=question):
                self.assertTrue(is_visit_advice(question))

    def test_mixed_advice_and_facts_are_still_advice(self):
        for question in (
            'Nên xem bia nào và ai trực tiếp khắc tấm bia này?',
            'Gợi ý lịch trình và cho biết lăng xây năm nào?',
            'Nên xem gì và giá vé hiện nay bao nhiêu?',
            'Nên xem gì và hôm nay mở cửa đến mấy giờ?',
            'Nên xem gì và giải thích lịch sử của lăng?',
            'Nên xem gì, tháp cao bao nhiêu mét?',
            'Nên xem gì và bia này làm bằng gì?',
            'Nên xem gì, nơi này có phải di sản UNESCO không?',
            'Nên xem gì, vì sao xây lăng ở đây?',
        ):
            with self.subTest(question=question):
                self.assertTrue(is_visit_advice(question))

    def test_factual_questions_are_not_advice(self):
        for question in (
            'Ai trực tiếp khắc tấm bia này?',
            'Lăng Tự Đức có gì?',
            'Vua Tự Đức có con không?',
            'Ý nghĩa kiến trúc ở đây là gì?',
            'Đây là gì?',
        ):
            with self.subTest(question=question):
                self.assertFalse(is_visit_advice(question))

    def test_current_visitor_info_is_recognized_without_visit_advice(self):
        for question in (
            'Hôm nay mở cửa đến mấy giờ?',
            'Giá vé Lăng Tự Đức hiện nay là bao nhiêu?',
            'Quy định tham quan ở đây là gì?',
            'Ở đây mở mấy giờ?',
            'Mấy giờ thì đóng?',
            'Tôi nên mua vé ở đâu?',
            'gia ve noi day',
            'giá vé ở nơi đây',
            'ở đây mở từ mấy h tới mấy h',
            'o day dong cua luc may h?',
        ):
            with self.subTest(question=question):
                self.assertTrue(is_visitor_ops(question))
                self.assertFalse(is_visit_advice(question))

    def test_mixed_history_and_current_info_stays_factual(self):
        for question in (
            'Lăng Tự Đức có lịch sử thế nào và giá vé hôm nay bao nhiêu?',
            'Ai khắc tấm bia này và giá vé hiện nay bao nhiêu?',
            'Bia này làm bằng gì và hôm nay mở cửa đến mấy giờ?',
        ):
            with self.subTest(question=question):
                self.assertFalse(is_visitor_ops(question))
                self.assertFalse(is_visit_advice(question))
                self.assertTrue(has_visitor_info(question))


if __name__ == '__main__':
    unittest.main()
