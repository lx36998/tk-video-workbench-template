#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ai_video_composer


class TestAiVideoComposer(unittest.TestCase):
    def test_validate_shot_timeline_ok_and_errors(self):
        shots_ok = [
            {"startFrame": 6, "keepFrames": 72},
            {"startFrame": 6, "keepFrames": 72},
            {"startFrame": 6, "keepFrames": 72},
            {"startFrame": 6, "keepFrames": 72},
            {"startFrame": 6, "keepFrames": 72},
        ]
        self.assertEqual(ai_video_composer.validate_shot_timeline(shots_ok, 15), [])
        bad = [{"startFrame": 20, "keepFrames": 80}, {"startFrame": 0, "keepFrames": 40}]
        errs = ai_video_composer.validate_shot_timeline(bad, 15)
        self.assertGreaterEqual(len(errs), 2)

    def test_build_srt_and_ffmpeg_compose(self):
        with tempfile.TemporaryDirectory() as tmp:
            clip1 = os.path.join(tmp, "c1.mp4")
            clip2 = os.path.join(tmp, "c2.mp4")
            for c, col in ((clip1, "blue"), (clip2, "green")):
                subprocess.run(
                    ["ffmpeg", "-y", "-f", "lavfi", "-i", f"color=c={col}:s=486x864:r=24:d=4", "-c:v", "libx264", c],
                    check=True,
                    capture_output=True,
                )
            job = {
                "targetDurationSec": 8,
                "resolution": "480p",
                "shots": [
                    {"startFrame": 0, "keepFrames": 96, "selectedVideoUrl": clip1, "subtitleEn": "Wide toe box comfort."},
                    {"startFrame": 0, "keepFrames": 96, "selectedVideoUrl": clip2, "subtitleEn": "Try your pair today."},
                ],
            }
            out_dir = os.path.join(tmp, "out")
            res = ai_video_composer.compose_video_from_job(job, out_dir, burn_subtitles=True)
            self.assertTrue(res["ok"])
            self.assertTrue(os.path.isfile(res["out_mp4"]))
            self.assertTrue(os.path.isfile(res["srt_path"]))
            self.assertTrue(os.path.isfile(res["cover_jpg"]))


if __name__ == "__main__":
    unittest.main()
