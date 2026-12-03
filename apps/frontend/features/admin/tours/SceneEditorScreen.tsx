"use client";

import { Button, Input, Segmented, Upload } from "antd";
import {
  slugifyVietnamese,
  type TourSceneItem,
} from "@/features/admin/content-adapter";
import styles from "@/features/admin/tours/SceneEditorScreen.module.css";

const { TextArea } = Input;

export interface SceneEditorScreenProps {
  activeScene: TourSceneItem;
  heritageSlug?: string;
  editTitle: string;
  editSlug: string;
  editDesc: string;
  modelSource: "exterior" | "interior";
  ambientSource: "primary" | "alt";
  savedToast: string;
  busy: boolean;
  onChangeTitle: (title: string, slug: string) => void;
  onChangeDesc: (desc: string) => void;
  onChangeModelSource: (value: "exterior" | "interior") => void;
  onChangeAmbientSource: (value: "primary" | "alt") => void;
  onOpenStudio: () => void;
  onOpenHotspots: () => void;
  onAddMedia: (file: File) => void;
  onRemoveMedia: (mediaId: number) => void;
  onSaveScene: () => void;
}

export default function SceneEditorScreen({
  activeScene,
  heritageSlug,
  editTitle,
  editSlug,
  editDesc,
  modelSource,
  ambientSource,
  savedToast,
  busy,
  onChangeTitle,
  onChangeDesc,
  onChangeModelSource,
  onChangeAmbientSource,
  onOpenStudio,
  onOpenHotspots,
  onAddMedia,
  onRemoveMedia,
  onSaveScene,
}: SceneEditorScreenProps) {
  return (
    <section className={styles["editorPanel"]}>
      <div className={styles["panelHead"]}>
        <div>
          <div className={styles["eyebrow"]}>
            SCENE {String(activeScene.sequence + 1).padStart(2, "0")} / SCENE
            INFORMATION
          </div>
          <h2 className={styles["title"]}>
            {editTitle || activeScene.title}
          </h2>
          <p className={styles["panelSub"]}>
            Configure content, model source, and the AI Guide story for this
            scene.
          </p>
        </div>
        <Button type="primary" onClick={onOpenStudio}>
          Open in 3D Studio
        </Button>
      </div>

      <div className={styles["formGrid"]}>
        <div className={styles["fieldGroup"]}>
          <label className={styles["fieldLabel"]} htmlFor="scene-title">
            Scene title *
          </label>
          <Input
            id="scene-title"
            value={editTitle}
            onChange={(event) => {
              const nextTitle = event.target.value;
              onChangeTitle(nextTitle, slugifyVietnamese(nextTitle));
            }}
          />
        </div>

        <div className={styles["fieldGroup"]}>
          <label className={styles["fieldLabel"]} htmlFor="scene-slug">
            Slug *
          </label>
          <Input
            id="scene-slug"
            value={`s${activeScene.sequence + 1}`}
            readOnly
          />
          <span className={styles["hintOk"]}>
            Valid slug · /{heritageSlug ?? "di-san"}/{editSlug || "scene"}
          </span>
        </div>
      </div>

      <div className={styles["fieldGroup"]}>
        <label className={styles["fieldLabel"]} htmlFor="scene-desc">
          Scene description
        </label>
        <TextArea
          id="scene-desc"
          rows={4}
          value={editDesc}
          onChange={(event) => onChangeDesc(event.target.value)}
        />
      </div>

      <div className={styles["formGrid"]}>
        <div className={styles["optionBox"]}>
          <div className={styles["optionTitle"]}>Model source</div>
          <Segmented<"exterior" | "interior">
            block
            value={modelSource}
            onChange={onChangeModelSource}
            options={[
              { value: "exterior", label: "Exterior World" },
              { value: "interior", label: "Use Interior Model" },
            ]}
          />
        </div>

        <div className={styles["optionBox"]}>
          <div className={styles["optionTitle"]}>Ambient audio</div>
          <Segmented<"primary" | "alt">
            block
            value={ambientSource}
            onChange={onChangeAmbientSource}
            options={[
              { value: "primary", label: "Primary ambient" },
              { value: "alt", label: "Alt ambient" },
            ]}
          />
        </div>
      </div>

      <div className={styles["subHeader"]}>
        <h3 className={styles["subTitle"]}>AI Guide stories</h3>
        <Button size="small" onClick={onOpenHotspots}>
          + Add question
        </Button>
      </div>

      <div className={styles["storyGrid"]}>
        {(activeScene.guide_stories ?? []).map((story) => (
          <div key={story.id} className={styles["storyCard"]}>
            <div className={styles["storyQuestion"]}>{story.question}</div>
            <div className={styles["storyRef"]}>
              <span>Linked sources · {story.source_ids.join(", ")}</span>
            </div>
          </div>
        ))}
      </div>

      <div className={styles["subHeader"]}>
        <h3 className={styles["subTitle"]}>Scene media</h3>
        <Upload
          accept=".png,.jpg,.jpeg,.webp,.mp4,.webm"
          showUploadList={false}
          disabled={busy}
          beforeUpload={(file) => {
            onAddMedia(file);
            return false;
          }}
        >
          <Button size="small" disabled={busy}>
            + Add media
          </Button>
        </Upload>
      </div>

      <div className={styles["mediaGrid"]}>
        {(activeScene.media ?? []).map((media) => (
          <div key={media.id} className={styles["mediaCard"]}>
            <div className={styles["mediaThumb"]}>
              {media.type === "video" ? (
                <video
                  src={media.asset_url}
                  controls
                  preload="metadata"
                  style={{ maxWidth: "100%" }}
                />
              ) : (
                <img
                  src={media.asset_url}
                  alt={media.title ?? ""}
                  style={{
                    maxWidth: "100%",
                    maxHeight: 160,
                    objectFit: "cover",
                  }}
                />
              )}
            </div>
            <div className={styles["mediaCaption"]}>
              {media.title}
              <Button
                size="small"
                type="link"
                danger
                disabled={busy}
                onClick={() => onRemoveMedia(media.id)}
              >
                Remove
              </Button>
            </div>
          </div>
        ))}
      </div>

      <div className={styles["saveFooter"]}>
        <span className={styles["saveStatus"]}>
          {savedToast ||
            `3D configured · ${activeScene.hotspot_count} highlights · ${
              activeScene.audio_ready
                ? "Audio + Transcript ready"
                : "No audio"
            }`}
        </span>
        <Button
          type="primary"
          disabled={busy || !editTitle.trim()}
          onClick={onSaveScene}
        >
          {busy ? "Saving..." : "Save scene"}
        </Button>
      </div>
    </section>
  );
}
