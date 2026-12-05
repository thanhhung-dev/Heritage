"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Breadcrumb,
  Button,
  Checkbox,
  Input,
  InputNumber,
  Progress,
  Select,
  Space,
  Tabs,
  Tag,
  Typography,
  Upload,
} from "antd";
import type { ReactNode } from "react";
import {
  buildMediaAssetSlots,
  slugifyVietnamese,
  validateHeritageForPublish,
  type HeritageAdminItem,
  type MediaAssetSlot,
  type PublishState,
} from "@/features/admin/content-adapter";
import { uploadHeritageAsset } from "@/features/admin/heritages/asset-client";
import styles from "@/features/admin/heritages/heritages.module.css";

const { Text } = Typography;
const { TextArea } = Input;

// Values are stored data (Vietnamese), labels are shown in English.
const REGION_OPTIONS = [
  { value: "Miền Bắc", label: "Northern Vietnam" },
  { value: "Miền Trung", label: "Central Vietnam" },
  { value: "Miền Nam", label: "Southern Vietnam" },
];

const STATE_TAG: Record<PublishState, { label: string; color: string }> = {
  published: { label: "Published", color: "success" },
  pending_review: { label: "Pending Review", color: "warning" },
  draft: { label: "Draft", color: "default" },
};

function formatSaved(value: string | Date) {
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return "Not saved";
  return `Saved ${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
}

interface HeritageEditorViewProps {
  mode: "create" | "edit";
  initial: HeritageAdminItem;
  busy: boolean;
  onCancel: () => void;
  onSaveDraft: (item: HeritageAdminItem) => Promise<void>;
  onPublish: (item: HeritageAdminItem) => Promise<void>;
}

export default function HeritageEditorView({
  mode,
  initial,
  busy,
  onCancel,
  onSaveDraft,
  onPublish,
}: HeritageEditorViewProps) {
  const uploadController = useRef<AbortController | null>(null);
  useEffect(() => () => uploadController.current?.abort(), []);

  const [tab, setTab] = useState<"general" | "media">("general");
  const [draft, setDraft] = useState<HeritageAdminItem>(initial);
  const [slugTouched, setSlugTouched] = useState(mode === "edit");
  const [savedLabel, setSavedLabel] = useState(() =>
    formatSaved(initial.updated_at),
  );
  const [saveError, setSaveError] = useState("");
  const [slotErrors, setSlotErrors] = useState<Record<string, string>>({});
  const [uploadingSlot, setUploadingSlot] = useState<{
    key: string;
    progress: number;
    filename: string;
  } | null>(null);

  const validation = useMemo(() => validateHeritageForPublish(draft), [draft]);
  const mediaSlots = useMemo(() => buildMediaAssetSlots(draft), [draft]);

  const regionOptions = useMemo(
    () =>
      draft.region && !REGION_OPTIONS.some((o) => o.value === draft.region)
        ? [...REGION_OPTIONS, { value: draft.region, label: draft.region }]
        : REGION_OPTIONS,
    [draft.region],
  );

  const mediaCounts = useMemo(() => {
    let ready = 0;
    let missing = 0;
    let errors = 0;
    for (const slot of mediaSlots) {
      if (slotErrors[slot.key]) errors += 1;
      else if (uploadingSlot?.key === slot.key) continue;
      else if (slot.url) ready += 1;
      else missing += 1;
    }
    return { ready, uploading: uploadingSlot ? 1 : 0, errors, missing };
  }, [mediaSlots, slotErrors, uploadingSlot]);

  function updateField<K extends keyof HeritageAdminItem>(
    key: K,
    value: HeritageAdminItem[K],
  ) {
    setDraft((prev) => {
      const next = { ...prev, [key]: value };
      if (key === "title" && !slugTouched && typeof value === "string") {
        next.slug = slugifyVietnamese(value);
      }
      return next;
    });
  }

  async function handlePickFile(slot: MediaAssetSlot, file: File | undefined) {
    if (!file || uploadController.current) return;
    const controller = new AbortController();
    uploadController.current = controller;
    setSlotErrors((previous) => ({ ...previous, [slot.key]: "" }));
    setUploadingSlot({ key: slot.key, progress: 0, filename: file.name });
    try {
      const stored = await uploadHeritageAsset(
        file,
        slot.kind,
        controller.signal,
        (progress) =>
          setUploadingSlot({ key: slot.key, progress, filename: file.name }),
      );
      if (!controller.signal.aborted) updateField(slot.key, stored.public_url);
    } catch (failure) {
      if (!controller.signal.aborted) {
        setSlotErrors((previous) => ({
          ...previous,
          [slot.key]:
            failure instanceof Error ? failure.message : "Upload failed.",
        }));
      }
    } finally {
      if (uploadController.current === controller) {
        uploadController.current = null;
        if (!controller.signal.aborted) setUploadingSlot(null);
      }
    }
  }

  function cancelUpload() {
    // Abort the real request, not just hide the progress UI.
    uploadController.current?.abort();
    uploadController.current = null;
    setUploadingSlot(null);
  }

  function clearSlot(slot: MediaAssetSlot) {
    setSlotErrors((prev) => {
      const copy = { ...prev };
      delete copy[slot.key];
      return copy;
    });
    updateField(slot.key, null);
  }

  async function handleSaveDraft() {
    setSaveError("");
    try {
      await onSaveDraft(draft);
      setSavedLabel(formatSaved(new Date()));
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : "Unable to save heritage.",
      );
    }
  }

  async function handlePublish() {
    setSaveError("");
    try {
      await onPublish({ ...draft, publish_state: "published" });
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : "Unable to publish heritage.",
      );
    }
  }

  // Wraps any trigger (usually a Button) so clicking it opens the file picker.
  function renderPicker(slot: MediaAssetSlot, trigger: ReactNode) {
    return (
      <Upload
        accept={slot.accept}
        showUploadList={false}
        disabled={Boolean(uploadingSlot)}
        beforeUpload={(file) => {
          void handlePickFile(slot, file);
          return false;
        }}
      >
        {trigger}
      </Upload>
    );
  }

  const leftSlots = mediaSlots.slice(0, 4);
  const rightSlots = mediaSlots.slice(4);

  function renderAssetCard(slot: MediaAssetSlot) {
    const err = slotErrors[slot.key];
    const isUploading = uploadingSlot?.key === slot.key;
    const hasFile = Boolean(slot.url);

    const tag = err
      ? { color: "error", text: "Invalid format" }
      : isUploading
        ? { color: "processing", text: `Uploading ${uploadingSlot.progress}%` }
        : slot.status === "optimized"
          ? { color: "success", text: "Optimized" }
          : hasFile
            ? { color: "success", text: "Uploaded" }
            : slot.required
              ? { color: "warning", text: "Missing file" }
              : { color: "default", text: "No file" };

    const actions = (
      <div className={styles["asset-actions"]}>
        {renderPicker(slot, <Button size="small">Replace file</Button>)}
        <Button size="small" onClick={() => clearSlot(slot)}>
          Remove
        </Button>
      </div>
    );

    return (
      <div className={styles["asset-card"]} key={slot.key}>
        <div className={styles["asset-header"]}>
          <h3 className={styles["asset-title"]}>
            {slot.label}
            {slot.required ? " *" : ""}
          </h3>
          <Tag color={tag.color} bordered={false}>
            {tag.text}
          </Tag>
        </div>

        {isUploading ? (
          <div className={styles["asset-info"]}>
            <div className={styles["asset-filename"]}>
              {uploadingSlot.filename}
            </div>
            <div className={styles["asset-meta"]}>{slot.maxSizeLabel}</div>
            <Progress percent={uploadingSlot.progress} size="small" />
            <div className={styles["asset-actions"]}>
              <Button size="small" onClick={cancelUpload}>
                Cancel upload
              </Button>
            </div>
          </div>
        ) : hasFile && !err ? (
          <>
            {slot.kind === "audio" ? (
              <>
                <div className={styles["asset-filename"]}>{slot.filename}</div>
                <div className={styles["asset-meta"]}>{slot.meta}</div>
                {slot.url?.startsWith("http") ? (
                  <audio
                    controls
                    preload="none"
                    src={slot.url}
                    style={{ width: "100%" }}
                  />
                ) : (
                  <Text type="secondary">
                    Preview unavailable for R2 object keys.
                  </Text>
                )}
                {actions}
              </>
            ) : (
              <div className={styles["asset-body"]}>
                <div className={styles["asset-preview-box"]}>
                  {slot.url?.startsWith("http") && slot.kind === "image" ? (
                    <img src={slot.url} alt={slot.label} />
                  ) : (
                    <span>
                      {slot.kind === "model"
                        ? "GLB 3D"
                        : slot.kind.toUpperCase()}
                    </span>
                  )}
                </div>
                <div className={styles["asset-info"]}>
                  <div className={styles["asset-filename"]}>
                    {slot.filename}
                  </div>
                  <div className={styles["asset-meta"]}>{slot.meta}</div>
                  {slot.worldSize && (
                    <div className={styles["asset-meta"]}>
                      World size: {slot.worldSize}
                    </div>
                  )}
                  {slot.badges && slot.badges.length > 0 && (
                    <div className={styles["tech-badges"]}>
                      {slot.badges.map((b) => (
                        <Tag key={b}>{b}</Tag>
                      ))}
                    </div>
                  )}
                  {actions}
                </div>
              </div>
            )}
            <div className={styles["field-hint"]}>{slot.hint}</div>
          </>
        ) : (
          <>
            {err && <Alert type="error" showIcon message={err} />}
            <Upload.Dragger
              accept={slot.accept}
              showUploadList={false}
              multiple={false}
              disabled={Boolean(uploadingSlot)}
              beforeUpload={(file) => {
                void handlePickFile(slot, file);
                return false;
              }}
            >
              <div className={styles["asset-filename"]}>
                ↑ Drag and drop a file here
              </div>
              <div className={styles["asset-meta"]}>{slot.maxSizeLabel}</div>
              <Button size="small" style={{ marginTop: 8 }}>
                {slot.kind === "model" ? "Choose GLB" : "Choose file"}
              </Button>
            </Upload.Dragger>
            <div className={styles["field-group"]}>
              <label
                className={styles["field-label"]}
                htmlFor={`url-${slot.key}`}
              >
                Or enter a URL / R2 object key
              </label>
              <Input
                id={`url-${slot.key}`}
                placeholder="https://... or r2://heritage/..."
                value={slot.url ?? ""}
                onChange={(event) =>
                  updateField(slot.key, event.target.value.trim() || null)
                }
              />
            </div>
            {slot.required && !hasFile && (
              <Text type="warning">
                {slot.code} is required before publishing the experience.
              </Text>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className={styles["page"]}>
      <header className={styles["action-bar"]}>
        <div>
          <Breadcrumb
            items={[
              { title: <a onClick={onCancel}>Heritage Tours</a> },
              { title: "Module 1" },
              {
                title:
                  mode === "create"
                    ? "New"
                    : tab === "media"
                      ? "Media & 3D"
                      : "Edit",
              },
            ]}
          />
          <div className={styles["title-row"]}>
            <h1 className={styles["title"]}>
              {mode === "create"
                ? "Create new heritage"
                : draft.headline || draft.title || "Edit heritage"}
            </h1>
            <Tag color={STATE_TAG[draft.publish_state].color} bordered={false}>
              {STATE_TAG[draft.publish_state].label}
            </Tag>
          </div>
        </div>

        <Space wrap>
          <Text
            type={saveError ? "danger" : "secondary"}
            role={saveError ? "alert" : undefined}
          >
            {saveError || savedLabel}
          </Text>
          <Button disabled={busy || Boolean(uploadingSlot)} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            disabled={busy || !draft.title.trim() || !draft.slug.trim()}
            onClick={() => void handleSaveDraft()}
          >
            {busy ? "Saving…" : "Save draft"}
          </Button>
          <Button
            type="primary"
            disabled={busy || !validation.canPublish}
            title={
              validation.canPublish
                ? "Publish heritage"
                : validation.missingItems.join(" · ")
            }
            onClick={() => void handlePublish()}
          >
            Publish
          </Button>
        </Space>
      </header>

      {!validation.canPublish && (
        <Alert
          type="warning"
          showIcon
          message={`Cannot publish yet: ${validation.missingItems.join(", ")}. You can still save a draft and finish later.`}
        />
      )}

      {mode === "edit" && (
        <div className={styles["tabs-bar"]}>
          <Tabs
            activeKey={tab}
            onChange={(key) => setTab(key as "general" | "media")}
            items={[
              { key: "general", label: "General info" },
              {
                key: "media",
                label: `Media & 3D · ${mediaSlots.length} assets`,
              },
            ]}
            tabBarExtraContent={
              <Text type="secondary">
                {tab === "general"
                  ? "Fields marked * are required"
                  : `${mediaCounts.ready} files ready · ${mediaCounts.uploading} uploading · ${mediaCounts.errors} errors · ${mediaCounts.missing} missing`}
              </Text>
            }
            style={{ flex: 1 }}
          />
        </div>
      )}

      {tab === "general" || mode === "create" ? (
        <div className={styles["editor-grid"]}>
          <div className={styles["editor-col"]}>
            <section className={styles["section-card"]}>
              <h2 className={styles["section-title"]}>
                {mode === "create"
                  ? "Start with the heritage story"
                  : "Heritage information"}
              </h2>
              <p className={styles["section-desc"]}>
                {mode === "create"
                  ? "Fill in the introduction. You can finish the rest later in the draft."
                  : "Content shown on the intro page and in the experience."}
              </p>

              <div className={styles["field-group"]}>
                <label
                  className={styles["field-label"]}
                  htmlFor="heritage-title"
                >
                  Title *
                </label>
                <Input
                  id="heritage-title"
                  maxLength={120}
                  placeholder="e.g. Imperial Citadel of Huế"
                  value={draft.title}
                  onChange={(event) => updateField("title", event.target.value)}
                />
                <span className={styles["field-hint"]}>
                  Required · Clear name, max 120 characters.
                </span>
              </div>

              <div className={styles["field-group"]}>
                <label
                  className={styles["field-label"]}
                  htmlFor="heritage-slug"
                >
                  Slug *
                </label>
                <Input
                  id="heritage-slug"
                  placeholder="imperial-citadel-hue"
                  value={draft.slug}
                  onChange={(event) => {
                    setSlugTouched(true);
                    updateField("slug", slugifyVietnamese(event.target.value));
                  }}
                />
                <span
                  className={`${styles["field-hint"]} ${draft.slug ? styles["field-hint-ok"] : ""}`}
                >
                  {draft.slug
                    ? `✓ Slug available · Preview: /di-san/${draft.slug}`
                    : "Preview: /di-san/[slug-from-title] · Editable"}
                </span>
              </div>

              <div className={styles["field-group"]}>
                <label
                  className={styles["field-label"]}
                  htmlFor="heritage-tagline"
                >
                  Tagline
                </label>
                <Input
                  id="heritage-tagline"
                  placeholder="Short line shown on the heritage card"
                  value={draft.tagline}
                  onChange={(event) =>
                    updateField("tagline", event.target.value)
                  }
                />
              </div>

              <div className={styles["field-group"]}>
                <label
                  className={styles["field-label"]}
                  htmlFor="heritage-headline"
                >
                  Headline *
                </label>
                <Input
                  id="heritage-headline"
                  placeholder="Imperial Citadel of Huế · Mark of the Capital"
                  value={draft.headline}
                  onChange={(event) =>
                    updateField("headline", event.target.value)
                  }
                />
              </div>

              <div className={styles["field-group"]}>
                <label
                  className={styles["field-label"]}
                  htmlFor="heritage-desc"
                >
                  Description *
                </label>
                <TextArea
                  id="heritage-desc"
                  rows={5}
                  placeholder="Introduce the historical context, architecture, and cultural value of the heritage site..."
                  value={draft.description}
                  onChange={(event) =>
                    updateField("description", event.target.value)
                  }
                />
              </div>
            </section>

            <section className={styles["section-card"]}>
              <h2 className={styles["section-title"]}>
                {mode === "create"
                  ? "Before publishing"
                  : "Editorial guidelines"}
              </h2>
              {mode === "create" ? (
                <>
                  <div className={styles["checklist"]}>
                    {validation.checklist.map((item) => (
                      <div
                        key={item.id}
                        className={
                          item.done
                            ? styles["check-done"]
                            : styles["check-todo"]
                        }
                      >
                        {item.done ? "✓" : "○"} {item.label}
                      </div>
                    ))}
                  </div>
                  <p className={styles["field-hint"]}>
                    A new heritage is not public yet. Save a draft to keep
                    working.
                  </p>
                </>
              ) : (
                <div className={styles["field-hint"]}>
                  <div>• Keep content concise, accurate, and well-sourced.</div>
                  <div>
                    • Illustrative images and models do not replace historical
                    records.
                  </div>
                  <div>• Drafts are only visible to the admin team.</div>
                </div>
              )}
            </section>
          </div>

          <div className={styles["editor-col"]}>
            <section className={styles["section-card"]}>
              <h2 className={styles["section-title"]}>
                {mode === "create"
                  ? "Heritage location"
                  : "Location & languages"}
              </h2>
              <div className={styles["field-group"]}>
                <label className={styles["field-label"]}>Region *</label>
                <Select
                  value={draft.region || undefined}
                  placeholder="Select a region"
                  options={regionOptions}
                  onChange={(value) => updateField("region", value)}
                />
              </div>

              <div className={styles["coord-row"]}>
                <div className={styles["field-group"]}>
                  <label
                    className={styles["field-label"]}
                    htmlFor="heritage-lat"
                  >
                    Latitude *
                  </label>
                  <InputNumber
                    id="heritage-lat"
                    step={0.0001}
                    style={{ width: "100%" }}
                    value={draft.lat}
                    onChange={(value) => updateField("lat", value)}
                  />
                </div>
                <div className={styles["field-group"]}>
                  <label
                    className={styles["field-label"]}
                    htmlFor="heritage-lng"
                  >
                    Longitude *
                  </label>
                  <InputNumber
                    id="heritage-lng"
                    step={0.0001}
                    style={{ width: "100%" }}
                    value={draft.lng}
                    onChange={(value) => updateField("lng", value)}
                  />
                </div>
                <div className={styles["field-group"]}>
                  <label
                    className={styles["field-label"]}
                    htmlFor="heritage-zoom"
                  >
                    Map Zoom
                  </label>
                  <InputNumber
                    id="heritage-zoom"
                    min={4}
                    max={20}
                    style={{ width: "100%" }}
                    value={draft.map_zoom}
                    onChange={(value) => updateField("map_zoom", value ?? 16)}
                  />
                </div>
              </div>

              {mode === "edit" && (
                <>
                  <div className={styles["minimap"]}>
                    <div className={styles["minimap-pin"]}>
                      <span className={styles["pin-dot"]}>●</span>
                      <span className={styles["pin-label"]}>
                        {draft.title || "Heritage location"}
                      </span>
                    </div>
                    <div className={styles["minimap-footer"]}>
                      <span className={styles["field-hint"]}>
                        Illustrative map
                      </span>
                      <Button
                        size="small"
                        onClick={() => {
                          if (draft.lat === null || draft.lng === null) {
                            updateField("lat", 16.4698);
                            updateField("lng", 107.5793);
                          }
                        }}
                      >
                        Pick on map
                      </Button>
                    </div>
                  </div>
                  <div className={styles["field-hint"]}>
                    Pin coordinates: {draft.lat ?? "—"}, {draft.lng ?? "—"} ·
                    Zoom {draft.map_zoom}
                  </div>
                </>
              )}
              {mode === "create" && (
                <div className={styles["field-hint"]}>
                  Enter coordinates to show the map and preview the pin.
                </div>
              )}
            </section>

            <section className={styles["section-card"]}>
              <h2 className={styles["section-title"]}>
                {mode === "create"
                  ? "Languages & publishing"
                  : "Publishing settings"}
              </h2>
              <div className={styles["field-group"]}>
                <span className={styles["field-label"]}>Languages *</span>
                <Checkbox.Group
                  value={draft.languages}
                  options={[
                    { label: "Vietnamese", value: "vi" },
                    { label: "English", value: "en" },
                  ]}
                  onChange={(values) =>
                    updateField(
                      "languages",
                      values as HeritageAdminItem["languages"],
                    )
                  }
                />
              </div>

              <div className={styles["two-col-row"]}>
                <div className={styles["field-group"]}>
                  <label className={styles["field-label"]}>Publish State</label>
                  <Select
                    value={draft.publish_state}
                    onChange={(value) =>
                      updateField("publish_state", value as PublishState)
                    }
                    options={[
                      { value: "draft", label: "Draft" },
                      { value: "pending_review", label: "Pending Review" },
                      {
                        value: "published",
                        label: "Published",
                        disabled: !validation.canPublish,
                      },
                    ]}
                  />
                </div>

                <div className={styles["field-group"]}>
                  <label
                    className={styles["field-label"]}
                    htmlFor="heritage-launch"
                  >
                    Launch Date *
                  </label>
                  <Input
                    id="heritage-launch"
                    type="date"
                    value={draft.launch_date}
                    onChange={(event) =>
                      updateField("launch_date", event.target.value)
                    }
                  />
                </div>
              </div>

              {!draft.launch_date && (
                <Text type="warning">
                  Please choose a launch date before publishing.
                </Text>
              )}

              {!validation.canPublish && (
                <div className={styles["publish-blocked"]}>
                  Publishing is disabled · You can still save a draft.
                </div>
              )}
            </section>

            {mode === "create" && (
              <section className={styles["section-card"]}>
                <h2 className={styles["section-title"]}>
                  Prepare cover image &amp; model
                </h2>
                <p className={styles["section-desc"]}>
                  Add the first files here; other assets are in the Media &amp;
                  3D tab after saving.
                </p>
                <div className={styles["two-col-row"]}>
                  {[mediaSlots[0], mediaSlots[7]].map((slot) => (
                    <div
                      key={slot.key}
                      className={styles["dropzone"]}
                      style={{ flexDirection: "column", alignItems: "stretch" }}
                    >
                      <div className={styles["asset-filename"]}>
                        ↑{" "}
                        {slot.code === "CardImage"
                          ? "Cover image (CardImage) *"
                          : "Exterior (ExteriorGLB) *"}
                      </div>
                      <div className={styles["asset-meta"]}>
                        {slot.maxSizeLabel}
                      </div>
                      {slot.filename && (
                        <div className={styles["field-hint-ok"]}>
                          ✓ {slot.filename}
                        </div>
                      )}
                      {renderPicker(
                        slot,
                        <Button size="small">
                          {slot.code === "CardImage"
                            ? "Choose image"
                            : "Choose model"}
                        </Button>,
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      ) : (
        <div className={styles["editor-grid"]}>
          <div className={styles["editor-col"]}>
            {leftSlots.map(renderAssetCard)}
            <section className={styles["section-card"]}>
              <h2 className={styles["section-title"]}>
                Well-sourced materials, lighter experience
              </h2>
              <div className={styles["field-hint"]}>
                <div>
                  • All preview images are illustrations from existing heritage
                  models.
                </div>
                <div>• Check copyright and captions before publishing.</div>
                <div>
                  • Optimize images as WebP, models with Draco, and textures
                  with KTX2 for mobile.
                </div>
              </div>
            </section>
          </div>
          <div className={styles["editor-col"]}>
            {rightSlots.map(renderAssetCard)}
          </div>
        </div>
      )}
    </div>
  );
}
