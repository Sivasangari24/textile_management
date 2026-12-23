import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Shared React hook for requesting device camera access via getUserMedia,
 * capturing a JPEG snapshot from a <video> preview, and surfacing clear
 * permission or device-unavailability errors while keeping file upload usable.
 */
export function useCameraCapture({ onCaptureFile, filenamePrefix = 'inspection-capture' }) {
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const fallbackInputRef = useRef(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraOpen(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  useEffect(() => {
    if (cameraOpen && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [cameraOpen]);

  const startCamera = useCallback(async () => {
    setCameraError('');
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setCameraError('Browser live camera API unavailable; opening device camera picker instead.');
      fallbackInputRef.current?.click();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
    } catch (err) {
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError(
          'Camera permission was denied. Allow camera access in your browser settings or use Upload photo instead.'
        );
        return;
      }
      setCameraError(
        'Camera device is unavailable right now. You can still select an image using Upload photo.'
      );
      fallbackInputRef.current?.click();
    }
  }, []);

  const captureSnapshot = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError('Camera stream is not ready yet. Please wait a moment and try again.');
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setCameraError('Unable to capture frame from camera.');
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setCameraError('Failed to capture image from camera.');
          return;
        }
        const capturedFile = new File([blob], `${filenamePrefix}-${Date.now()}.jpg`, {
          type: 'image/jpeg',
        });
        stopCamera();
        onCaptureFile(capturedFile);
      },
      'image/jpeg',
      0.92
    );
  }, [filenamePrefix, onCaptureFile, stopCamera]);

  return {
    cameraOpen,
    cameraError,
    setCameraError,
    videoRef,
    fallbackInputRef,
    startCamera,
    stopCamera,
    captureSnapshot,
  };
}

export function CameraPreviewBox({ cameraOpen, videoRef, onCapture, onClose }) {
  if (!cameraOpen) return null;

  return (
    <div className="yarn-camera-box" role="region" aria-label="Device Camera Capture">
      <video ref={videoRef} autoPlay playsInline muted className="yarn-camera-video" />
      <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.6rem', flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-primary btn-sm" onClick={onCapture}>
          Take Photo
        </button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
          Cancel Camera
        </button>
      </div>
    </div>
  );
}
