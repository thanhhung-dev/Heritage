"""Validation for independent Metaverse authoring data; no database required."""
import unittest

from pydantic import ValidationError

from apps.backend.schemas.heritage import MetaverseConfigOut


class MetaverseConfigTests(unittest.TestCase):
    def test_invalid_camera_coordinates_are_rejected(self):
        for position, target in [
            ([1, 2], [0, 0, 0]),
            ([float("nan"), 2, 3], [0, 0, 0]),
            ([1, 2, 3], [1, 2, 3]),
        ]:
            with self.subTest(position=position), self.assertRaises(ValidationError):
                MetaverseConfigOut.model_validate({"spawn": {"position": position, "target": target}})

    def test_duplicate_exhibit_ids_are_rejected(self):
        with self.assertRaises(ValidationError):
            MetaverseConfigOut.model_validate({"highlights": [{"id": 1, "sort_order": 0}] * 2})

    def test_missing_config_fields_have_safe_defaults(self):
        config = MetaverseConfigOut.model_validate({})
        self.assertIsNone(config.spawn)
        self.assertEqual(config.highlights, [])
