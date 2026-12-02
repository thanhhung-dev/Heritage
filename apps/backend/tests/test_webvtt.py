import unittest
from apps.backend.services.webvtt import seconds, validate_vtt


class WebVttTests(unittest.TestCase):
    def test_timestamps_preserve_milliseconds_and_hours(self):
        self.assertEqual(seconds('01:02:03.456'), 3723.456)
        self.assertEqual(seconds('02:03.456'), 123.456)
        for value in ('1:02', '00:60.000', '-00:01.000', 'nan', '00:01.00'):
            with self.assertRaises(ValueError): seconds(value)

    def test_captions_are_normalized_without_changing_text_or_timing(self):
        content = '\ufeffWEBVTT\r\n\r\n1\r\n00:00.125 --> 00:01.875\r\nDi sản Huế\r\n'
        result = validate_vtt(content)
        self.assertIn('00:00.125 --> 00:01.875\nDi sản Huế', result)
        self.assertNotIn('\r', result)
        self.assertEqual(validate_vtt('WEBVTT\n\n'), 'WEBVTT\n')

    def test_reversed_empty_and_unordered_cues_are_rejected(self):
        for content in (
            'not a caption',
            'WEBVTT\n\n00:02.000 --> 00:01.000\nInvalid',
            'WEBVTT\n\n00:01.000 --> 00:02.000',
            'WEBVTT\n\n00:02.000 --> 00:03.000\nA\n\n00:00.000 --> 00:01.000\nB',
        ):
            with self.assertRaises(ValueError): validate_vtt(content)
