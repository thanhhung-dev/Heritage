"use client";

import { useState } from "react";
import { Button, Popconfirm, Space, Tag } from "antd";
import type { TourSceneItem } from "@/features/admin/content-adapter";
import styles from "@/features/admin/tours/SceneStoryboard.module.css";

function formatDurationMmSs(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export interface SceneStoryboardProps {
  heritageTitle?: string;
  scenes: TourSceneItem[];
  activeSceneId: number | null;
  busy: boolean;
  onSelectScene: (sceneId: number) => void;
  onAddScene: () => void;
  onMoveScene: (from: number, to: number) => void;
  onDeleteScene: (scene: TourSceneItem) => void;
}

export default function SceneStoryboard({
  heritageTitle,
  scenes,
  activeSceneId,
  busy,
  onSelectScene,
  onAddScene,
  onMoveScene,
  onDeleteScene,
}: SceneStoryboardProps) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  return (
    <aside className={styles["storyboardPanel"]}>
      <div className={styles["panelHead"]}>
        <div>
          <h2 className={styles["panelTitle"]}>Scene storyboard</h2>
          <p className={styles["panelSub"]}>
            Overview pinned · {scenes.length} scenes
          </p>
        </div>
        <Button size="small" disabled={busy} onClick={onAddScene}>
          + Add scene
        </Button>
      </div>

      <div className={styles["dragHint"]}>
        Drag to reorder · Overview is pinned
      </div>

      <div className={styles["sceneList"]}>
        <div
          className={`${styles["sceneCard"]} ${styles["sceneCardPinned"]}`}
        >
          <div className={styles["sceneCardTop"]}>
            <span className={styles["sceneCode"]}>OVERVIEW · PINNED</span>
            <Tag color="success" bordered={false}>
              Opening
            </Tag>
          </div>
          <div className={styles["sceneName"]}>Heritage overview</div>
          <div className={styles["sceneMetaRow"]}>
            <span>{heritageTitle}</span>
            <span>· Overview camera</span>
          </div>
        </div>

        {scenes.map((scene, index) => {
          const isSelected = activeSceneId === scene.id;
          return (
            <div
              key={scene.id}
              draggable
              onDragStart={() => setDragIndex(index)}
              onDragOver={(event) => {
                event.preventDefault();
                setDropIndex(index);
              }}
              onDragLeave={() => setDropIndex(null)}
              onDrop={() => {
                if (dragIndex !== null) onMoveScene(dragIndex, index);
                setDragIndex(null);
                setDropIndex(null);
              }}
              onClick={() => onSelectScene(scene.id)}
              className={`${styles["sceneCard"]} ${
                isSelected ? styles["sceneCardActive"] : ""
              } ${
                dropIndex === index && dragIndex !== index
                  ? styles["sceneCardDrop"]
                  : ""
              }`}
            >
              <div className={styles["sceneCardTop"]}>
                <span className={styles["sceneCode"]}>
                  SCENE {String(index + 1).padStart(2, "0")}
                </span>
                <Space
                  size={2}
                  className={styles["sceneReorderActions"]}
                  onClick={(event) => event.stopPropagation()}
                >
                  <Button
                    size="small"
                    type="text"
                    disabled={index === 0 || busy}
                    aria-label={`Move ${scene.title} up`}
                    onClick={() => onMoveScene(index, index - 1)}
                  >
                    Up
                  </Button>
                  <Button
                    size="small"
                    type="text"
                    disabled={index === scenes.length - 1 || busy}
                    aria-label={`Move ${scene.title} down`}
                    onClick={() => onMoveScene(index, index + 1)}
                  >
                    Down
                  </Button>
                  <Popconfirm
                    title={`Delete scene "${scene.title}"?`}
                    okText="Delete"
                    okButtonProps={{ danger: true }}
                    disabled={scenes.length <= 1 || busy}
                    onConfirm={() => onDeleteScene(scene)}
                  >
                    <Button
                      size="small"
                      type="text"
                      danger
                      disabled={scenes.length <= 1 || busy}
                      aria-label={`Delete ${scene.title}`}
                    >
                      Delete
                    </Button>
                  </Popconfirm>
                </Space>
              </div>
              <div className={styles["sceneName"]}>{scene.title}</div>
              <div className={styles["sceneMetaRow"]}>
                <Tag bordered={false}>
                  {formatDurationMmSs(scene.duration_seconds)}
                </Tag>
                <Tag
                  color={scene.camera_path_url ? "success" : "warning"}
                  bordered={false}
                >
                  {scene.camera_path_url ? "Camera ready" : "No camera"}
                </Tag>
                <Tag bordered={false}>{scene.hotspot_count} hotspots</Tag>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
