"use client";

import Link from "next/link";
import { Breadcrumb, Button, Select } from "antd";
import type { HeritageAdminItem } from "@/features/admin/content-adapter";
import styles from "@/features/admin/tours/TourActionBar.module.css";

export interface TourActionBarProps {
  heritages: HeritageAdminItem[];
  selectedHeritageId: number;
  activeHeritageTitle?: string;
  sceneCount: number;
  formattedTotalDuration: string;
  orderDirty: boolean;
  busy: boolean;
  firstSceneId: number | null;
  onSelectHeritage: (heritageId: number) => void;
  onPreviewDraft: () => void;
  onSaveOrder: () => void;
}

export default function TourActionBar({
  heritages,
  selectedHeritageId,
  activeHeritageTitle,
  sceneCount,
  formattedTotalDuration,
  orderDirty,
  busy,
  firstSceneId,
  onSelectHeritage,
  onPreviewDraft,
  onSaveOrder,
}: TourActionBarProps) {
  return (
    <header className={styles["actionBar"]}>
      <div>
        <Breadcrumb
          items={[
            { title: <Link href="/admin/heritages">Heritage</Link> },
            {
              title: (
                <Select
                  aria-label="Select heritage"
                  value={selectedHeritageId}
                  onChange={onSelectHeritage}
                  options={heritages.map((h) => ({
                    value: h.id,
                    label: h.title,
                  }))}
                  style={{ minWidth: 220 }}
                  size="small"
                />
              ),
            },
            { title: "Tour workspace" },
          ]}
        />
        <h1 className={styles["title"]}>
          Tour script · {activeHeritageTitle ?? "Loading..."}
        </h1>
      </div>

      <div className={styles["barRight"]}>
        <div className={styles["metaStack"]}>
          <span>
            {sceneCount} scenes · {formattedTotalDuration} estimated
          </span>
          {orderDirty && (
            <span className={styles["dirtyDot"]}>Order changed</span>
          )}
        </div>
        <Button disabled={firstSceneId == null} onClick={onPreviewDraft}>
          Preview Draft
        </Button>
        <Button
          type="primary"
          disabled={!orderDirty || busy}
          onClick={onSaveOrder}
        >
          {busy ? "Saving..." : "Save order"}
        </Button>
      </div>
    </header>
  );
}
