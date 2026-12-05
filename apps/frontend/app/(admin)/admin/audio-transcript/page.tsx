import { Suspense } from 'react';
import AudioTranscriptPage from '@/features/admin/AudioTranscriptPage';

export default function AdminAudioTranscriptRoute() {
  return (
    <Suspense>
      <AudioTranscriptPage />
    </Suspense>
  );
}
