These MediaPipe model assets are used only for in-browser photo background
segmentation and approximate face-pose guidance:

- selfie_segmenter.tflite
  https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite
- face_landmarker.task
  https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task

The model assets are distributed under Apache License 2.0; see LICENSE.
Pose checks can be wrong and do not detect glasses or verify identity. Photos
are processed in the browser and are sent to the registration API only when
the member submits the form.
