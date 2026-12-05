'use client';

import React, { useEffect, useState } from 'react';
import {
  App,
  Button,
  Col,
  Row,
  Space,
  Typography,
  Upload,
} from 'antd';
import type { UploadProps } from 'antd';
import {
  CheckCircleOutlined,
  CloudUploadOutlined,
  DeleteOutlined,
  FolderOutlined,
  InfoCircleOutlined,
  ReloadOutlined,
  RightOutlined,
  SoundOutlined,
} from '@ant-design/icons';
import styles from './AudioUploadPreview.module.css';

const { Title, Text } = Typography;
const { Dragger } = Upload;

interface AudioPreviewItem {
  uid: string;
  name: string;
  size: number;
  type: string;
  previewUrl: string;
  duration: number | null;
  uploadedAt: string;
}

const ACCEPTED_TYPES = ['audio/mpeg', 'audio/wav', 'audio/mp4', 'audio/x-m4a', 'audio/ogg'];
const MAX_SIZE_MB = 50;

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

function formatDuration(seconds: number | null): string {
  if (seconds === null || Number.isNaN(seconds)) return '--:--';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function AudioUploadPreview() {
  const { message } = App.useApp();
  const [audioItem, setAudioItem] = useState<AudioPreviewItem | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    return () => {
      if (audioItem?.previewUrl) {
        URL.revokeObjectURL(audioItem.previewUrl);
      }
    };
  }, [audioItem]);

  const handleFileSelect = (file: File) => {
    const isValidExt = /\.(mp3|wav|m4a|ogg)$/i.test(file.name);
    if (!ACCEPTED_TYPES.includes(file.type) && !isValidExt) {
      message.error('Chỉ hỗ trợ định dạng âm thanh MP3, WAV, M4A hoặc OGG.');
      return Upload.LIST_IGNORE;
    }

    if (file.size / 1024 / 1024 > MAX_SIZE_MB) {
      message.error(`Dung lượng file không được vượt quá ${MAX_SIZE_MB}MB.`);
      return Upload.LIST_IGNORE;
    }

    if (audioItem?.previewUrl) {
      URL.revokeObjectURL(audioItem.previewUrl);
    }

    const previewUrl = URL.createObjectURL(file);
    const newItem: AudioPreviewItem = {
      uid: `${Date.now()}`,
      name: file.name,
      size: file.size,
      type: file.type || 'audio/mpeg',
      previewUrl,
      duration: null,
      uploadedAt: new Date().toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
      }),
    };

    setAudioItem(newItem);
    message.success(`Đã tải "${file.name}" lên trình xem trước.`);
    return false;
  };

  const handleRemove = () => {
    if (audioItem?.previewUrl) {
      URL.revokeObjectURL(audioItem.previewUrl);
    }
    setAudioItem(null);
    message.info('Đã xóa file âm thanh khỏi hàng đợi.');
  };

  const handleMockSave = () => {
    if (!audioItem) return;
    setSaving(true);
    setTimeout(() => {
      setSaving(false);
      message.success('Đã xác nhận bản ghi âm. Sẵn sàng chuyển sang bước gắn transcript (HER-310).');
    }, 450);
  };

  const uploadProps: UploadProps = {
    name: 'audio',
    multiple: false,
    showUploadList: false,
    accept: '.mp3,.wav,.m4a,.ogg,audio/*',
    beforeUpload: handleFileSelect,
  };

  return (
    <div className={styles.container}>
      <div className={styles.breadcrumb}>
        Audio &amp; Transcript <span className={styles.breadcrumbSep}>/</span>
        Cloudflare R2 <span className={styles.breadcrumbSep}>/</span>
        Drafts <span className={styles.breadcrumbSep}>/</span>
        <span className={styles.breadcrumbCurrent}>Upload audio</span>
      </div>

      <div className={styles.header}>
        <div>
          <Title level={3} className={styles.title}>
            Upload audio
          </Title>
          <Text className={styles.subtitle}>
            Store original narration audio in Cloudflare R2, then verify playback before attaching timestamped transcripts.
          </Text>
        </div>

        <Button
          icon={
            <ReloadOutlined
              className={audioItem ? styles.resetIconActive : styles.resetIconDisabled}
            />
          }
          onClick={handleRemove}
          disabled={!audioItem}
          className={styles.resetBtn}
        >
          <span className={audioItem ? styles.resetTextActive : styles.resetTextDisabled}>
            Reset queue
          </span>
        </Button>
      </div>

      <div className={styles.previewBanner}>
        <Text strong className={styles.previewBadge}>
          PREVIEW MODE
        </Text>
        <span>
          Client-side playback only • Supported formats: MP3, WAV, M4A, OGG (up to {MAX_SIZE_MB}MB) • Ready for R2 storage integration.
        </span>
      </div>

      <div className={styles.bucketBar}>
        <Space size={6} className={styles.bucketPath}>
          <FolderOutlined className={styles.bucketFolderIcon} />
          <Text strong className={styles.bucketStrong}>
            Cloudflare R2
          </Text>
          <RightOutlined className={styles.bucketArrow} />
          <span className={styles.bucketName}>heritage-audio-demo</span>
          <RightOutlined className={styles.bucketArrow} />
          <Text strong className={styles.bucketStrong}>
            Drafts
          </Text>
        </Space>

        <span className={styles.bucketDest}>
          Destination bucket: <strong className={styles.bucketDestStrong}>Drafts</strong>
        </span>
      </div>

      <div className={styles.uploadSection}>
        <Dragger {...uploadProps} className={styles.dragger}>
          <p className={styles.draggerIconWrap}>
            <CloudUploadOutlined className={styles.draggerIcon} />
          </p>
          <p className={styles.draggerTitle}>
            Drag and drop audio file here
          </p>
          <p className={styles.draggerHint}>
            Select MP3, WAV, M4A, or OGG files (max {MAX_SIZE_MB}MB).
          </p>
          <Button type="primary" className={styles.chooseBtn}>
            <span className={styles.chooseBtnText}>Choose file</span>
          </Button>
        </Dragger>
      </div>

      <div className={styles.queueSection}>
        <div className={styles.queueHeader}>
          <Text strong className={styles.queueTitle}>
            Upload queue &amp; Player preview
          </Text>
          <Text className={styles.queueCount}>
            {audioItem
              ? '1 file • 1 completed • Ready to play'
              : '0 files • Waiting for audio upload'}
          </Text>
        </div>

        <div className={styles.tableHeader}>
          <span>File</span>
          <span>Upload status</span>
          <span className={styles.alignRight}>Actions</span>
        </div>

        {!audioItem ? (
          <div className={styles.emptyState}>
            No audio file in queue. Drag and drop or click <strong>Choose file</strong> above to preview playback.
          </div>
        ) : (
          <div className={styles.queueRowWrap}>
            <div className={styles.queueRow}>
              <Space size={12}>
                <SoundOutlined className={styles.soundIcon} />
                <div>
                  <div className={styles.fileName}>{audioItem.name}</div>
                  <div className={styles.fileMeta}>
                    {audioItem.type.split('/')[1]?.toUpperCase() || 'AUDIO'} •{' '}
                    {formatBytes(audioItem.size)} • Duration {formatDuration(audioItem.duration)}
                  </div>
                </div>
              </Space>

              <div>
                <div className={styles.statusTitle}>
                  <CheckCircleOutlined className={styles.statusIcon} />
                  Completed
                </div>
                <div className={styles.progressBar} />
                <div className={styles.statusSub}>
                  Loaded in browser • Draft ({audioItem.uploadedAt})
                </div>
              </div>

              <div className={styles.alignRight}>
                <Button
                  icon={<DeleteOutlined className={styles.removeIcon} />}
                  onClick={handleRemove}
                  className={styles.removeBtn}
                >
                  <span className={styles.removeText}>Remove</span>
                </Button>
              </div>
            </div>

            <div className={styles.playerBox}>
              <audio
                controls
                src={audioItem.previewUrl}
                className={styles.audioPlayer}
                onLoadedMetadata={(e) => {
                  const dur = e.currentTarget.duration;
                  setAudioItem((prev) => (prev ? { ...prev, duration: dur } : null));
                }}
              />
            </div>
          </div>
        )}
      </div>

      <Row gutter={[16, 16]} align="stretch">
        <Col xs={24} lg={16}>
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div className={styles.cardTitle}>
                Confirm audio track for transcript editing
              </div>
              <div className={styles.cardSubtitle}>
                {audioItem
                  ? `${audioItem.name} • Revision 1`
                  : 'No audio file selected yet • Revision 1'}
              </div>
            </div>

            <Row gutter={[16, 12]} className={styles.metaGrid}>
              <Col xs={24} sm={12}>
                <div className={styles.metaLabel}>Audio title</div>
                <div className={styles.metaValue}>
                  {audioItem ? audioItem.name.replace(/\.[^/.]+$/, '') : 'Waiting for audio upload'}
                </div>
              </Col>
              <Col xs={24} sm={12}>
                <div className={styles.metaLabel}>Transcript / Publication</div>
                <div className={styles.metaValue}>
                  {audioItem ? 'Draft - Audio verified' : 'Draft - Not uploaded'}
                </div>
              </Col>
            </Row>

            <div className={styles.cardFooter}>
              <span className={styles.footerNote}>
                Verify sound quality and duration before attaching timestamped captions (HER-310).
              </span>
              <Button
                type="primary"
                loading={saving}
                disabled={!audioItem}
                onClick={handleMockSave}
                className={audioItem ? styles.submitBtnActive : styles.submitBtnDisabled}
              >
                <span className={audioItem ? styles.submitTextActive : styles.submitTextDisabled}>
                  Continue to transcript
                </span>
              </Button>
            </div>
          </div>
        </Col>

        <Col xs={24} lg={8}>
          <div className={styles.infoCard}>
            <Space align="start" size={10}>
              <InfoCircleOutlined className={styles.infoIcon} />
              <div>
                <div className={styles.infoTitle}>Audio upload → published</div>
                <div className={styles.infoDesc}>
                  Previewing confirms local audio playback and duration. Timestamped transcript attachment and admin approval are required before tour guides can play this narration.
                </div>
              </div>
            </Space>
          </div>
        </Col>
      </Row>
    </div>
  );
}
