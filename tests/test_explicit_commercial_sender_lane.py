import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import commercial_mail_draft_v1 as mail

class SenderLaneTests(unittest.TestCase):
    def test_explicit_routes(self):
        self.assertEqual(mail.lane_from("TF")[1], "hello@trustfield.ca")
        self.assertEqual(mail.lane_from("NF")[1], "operations@noetfield.com")
        self.assertEqual(mail.lane_from("NW1")[1], "operations@noetfield.com")

    def test_no_implicit_sender(self):
        for lane in ("", "unknown", "independent"):
            with self.assertRaises(SystemExit):
                mail.lane_from(lane)

    def test_sender_matches_lane(self):
        with patch.object(mail, "mail_configured_addresses", return_value=list(mail.OFFICIAL_FROM)):
            self.assertEqual(mail.assert_official_from_configured("hello@sourcea.app", lane="AB1"), "hello@sourcea.app")
            with self.assertRaises(SystemExit):
                mail.assert_official_from_configured("hello@sourcea.app", lane="TF")

if __name__ == "__main__":
    unittest.main()
