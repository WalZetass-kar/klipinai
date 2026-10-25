"""
Klipin AI — Smart Speaker & Face Tracking Reframing Module
Reverse-Engineered & Independent Implementation for Dynamic Vertical Reframing.

Analyzes horizontal speaker positions across video segments and computes smooth
crop trajectories for 9:16 vertical video conversion. If CV2/MediaPipe is unavailable
or no faces are detected, gracefully falls back to rule-based center-crop or thirds-crop
without interrupting the video pipeline.
"""

import json
import logging
import math
import os
import subprocess
from typing import Dict, List, Optional, Tuple

logger = logging.getLogger("klipinai.tracking")
if not logger.handlers:
    logging.basicConfig(level=logging.INFO)

CV2_AVAILABLE = False
try:
    import cv2  # type: ignore
    CV2_AVAILABLE = True
except ImportError:
    CV2_AVAILABLE = False


class SpeakerTrackingEngine:
    def __init__(self, smoothing_alpha: float = 0.25):
        self.smoothing_alpha = smoothing_alpha
        self.cascade_classifier = None
        if CV2_AVAILABLE:
            try:
                cascade_path = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
                if os.path.exists(cascade_path):
                    self.cascade_classifier = cv2.CascadeClassifier(cascade_path)
            except Exception as e:
                logger.warning(f"Could not load Haar cascade: {e}")

    def analyze_speaker_trajectory(
        self,
        video_path: str,
        start_time: float,
        end_time: float,
        target_aspect_ratio: str = "9:16",
        sample_fps: float = 2.0,
    ) -> Dict:
        """
        Analyzes the video file between [start_time, end_time] and computes
        the horizontal center coordinates (normalized 0.0 to 1.0) of the active speaker.
        Returns trajectory keyframes with temporal smoothing to prevent camera jitter.
        """
        duration = max(0.5, end_time - start_time)

        # Fallback trajectory if OpenCV is missing or failed
        if not CV2_AVAILABLE or not self.cascade_classifier or not os.path.exists(video_path):
            return self._build_fallback_trajectory(duration, default_x=0.5)

        cap = None
        try:
            cap = cv2.VideoCapture(video_path)
            if not cap.isOpened():
                return self._build_fallback_trajectory(duration, default_x=0.5)

            fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
            width = cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 1920.0
            height = cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 1080.0

            step_frames = max(1, int(fps / sample_fps))
            start_frame = int(start_time * fps)
            end_frame = int(end_time * fps)

            cap.set(cv2.CAP_PROP_POS_FRAMES, start_frame)

            raw_centers: List[Tuple[float, float]] = []  # (rel_time, normalized_x)
            current_frame = start_frame

            while current_frame <= end_frame and cap.isOpened():
                ret, frame = cap.read()
                if not ret:
                    break

                if (current_frame - start_frame) % step_frames == 0:
                    rel_time = round((current_frame - start_frame) / fps, 2)
                    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                    faces = self.cascade_classifier.detectMultiScale(
                        gray, scaleFactor=1.15, minNeighbors=4, minSize=(60, 60)
                    )

                    if len(faces) > 0:
                        # Pick largest detected face (closest speaker)
                        largest_face = max(faces, key=lambda f: f[2] * f[3])
                        fx, fy, fw, fh = largest_face
                        face_center_x = (fx + fw / 2.0) / width
                        raw_centers.append((rel_time, face_center_x))
                    else:
                        # No face detected in this sample: use previous or center
                        prev_x = raw_centers[-1][1] if raw_centers else 0.5
                        raw_centers.append((rel_time, prev_x))

                current_frame += 1

            if not raw_centers:
                return self._build_fallback_trajectory(duration, default_x=0.5)

            # Apply Exponential Moving Average (EMA) smoothing to eliminate camera jitter
            smoothed_keyframes = []
            smoothed_x = raw_centers[0][1]
            for rel_time, x in raw_centers:
                smoothed_x = self.smoothing_alpha * x + (1.0 - self.smoothing_alpha) * smoothed_x
                smoothed_keyframes.append({
                    "time": rel_time,
                    "normalized_x": round(smoothed_x, 3),
                    "confidence": 0.85,
                })

            mean_x = sum(k["normalized_x"] for k in smoothed_keyframes) / len(smoothed_keyframes)

            return {
                "success": True,
                "mode": "smart_speaker_track",
                "keyframes": smoothed_keyframes,
                "average_center_x": round(mean_x, 3),
                "duration": duration,
                "cv_backend": "opencv_haar",
            }

        except Exception as e:
            logger.warning(f"Error during speaker tracking analysis: {e}")
            return self._build_fallback_trajectory(duration, default_x=0.5)
        finally:
            if cap is not None:
                cap.release()

    def _build_fallback_trajectory(self, duration: float, default_x: float = 0.5) -> Dict:
        """Rule-based center crop trajectory when tracking is disabled or unavailable."""
        return {
            "success": True,
            "mode": "center_crop",
            "keyframes": [
                {"time": 0.0, "normalized_x": default_x, "confidence": 1.0},
                {"time": round(duration, 2), "normalized_x": default_x, "confidence": 1.0},
            ],
            "average_center_x": default_x,
            "duration": duration,
            "cv_backend": "rule_based_fallback",
        }

    def generate_ffmpeg_reframe_filter(
        self,
        trajectory: Dict,
        source_w: int,
        source_h: int,
        out_w: int = 720,
        out_h: int = 1280,
    ) -> str:
        """
        Builds a high-performance FFmpeg video filter for reframing.
        Centers the 9:16 crop window on average_center_x with padding bounds.
        """
        avg_x = trajectory.get("average_center_x", 0.5)
        # Target crop width in source coordinates
        crop_w = int(source_h * (9 / 16))
        if crop_w > source_w:
            crop_w = source_w

        # Compute horizontal offset based on speaker tracking
        target_center_px = int(avg_x * source_w)
        crop_x = target_center_px - (crop_w // 2)

        # Clamping within source boundaries
        max_x = max(0, source_w - crop_w)
        crop_x = max(0, min(max_x, crop_x))

        return f"[0:v]crop={crop_w}:{source_h}:{crop_x}:0,scale={out_w}:{out_h}[vbase]"


# Global singleton instance
tracker = SpeakerTrackingEngine()
