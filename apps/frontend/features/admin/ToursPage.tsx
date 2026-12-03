"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  deleteTourScene,
  listHeritages,
  listTourScenes,
  reorderScenesList,
  reorderTourScenes,
  saveTourScene,
  type HeritageAdminItem,
  type TourSceneItem,
} from "@/features/admin/content-adapter";
import { uploadHeritageAsset } from "@/features/admin/heritages/asset-client";
import { adminApi, jsonBody } from "@/features/admin/api";
import TourActionBar from "@/features/admin/tours/TourActionBar";
import SceneStoryboard from "@/features/admin/tours/SceneStoryboard";
import SceneEditorScreen from "@/features/admin/tours/SceneEditorScreen";
import styles from "@/features/admin/tours/tours.module.css";

function formatDurationMmSs(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function errorMessage(error: unknown, fallback = "The operation failed.") {
  return error instanceof Error ? error.message : fallback;
}

export default function ToursPage() {
  const router = useRouter();
  const params = useSearchParams();
  const queryHeritageId = Number(params.get("heritage"));

  const [heritages, setHeritages] = useState<HeritageAdminItem[]>([]);
  const [selectedHeritageId, setSelectedHeritageId] = useState<number>(
    Number.isSafeInteger(queryHeritageId) && queryHeritageId > 0
      ? queryHeritageId
      : 1,
  );
  const [scenes, setScenes] = useState<TourSceneItem[]>([]);
  const [serverSceneIds, setServerSceneIds] = useState<number[]>([]);
  const [selectedSceneId, setSelectedSceneId] = useState<number | null>(null);
  const [orderDirty, setOrderDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [savedToast, setSavedToast] = useState("");

  // Local editor fields for the currently selected scene
  const [editTitle, setEditTitle] = useState("");
  const [editSlug, setEditSlug] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [modelSource, setModelSource] = useState<"exterior" | "interior">(
    "exterior",
  );
  const [ambientSource, setAmbientSource] = useState<"primary" | "alt">(
    "primary",
  );

  const loadWorkspace = useCallback(async (heritageId: number) => {
    const hRes = await listHeritages();
    setHeritages(hRes.items);
    const activeItem =
      hRes.items.find((h) => h.id === heritageId) ?? hRes.items[0];
    const activeId = activeItem?.id ?? 1;
    setSelectedHeritageId(activeId);
    const sRes = await listTourScenes(activeId, activeItem?.slug);
    setScenes(sRes.items);
    setServerSceneIds(sRes.items.map((s) => s.id));
    setOrderDirty(false);
    if (sRes.items.length > 0) {
      setSelectedSceneId((prev) =>
        sRes.items.some((s) => s.id === prev) ? prev : sRes.items[0].id,
      );
    } else {
      setSelectedSceneId(null);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace(selectedHeritageId).catch((error) => {
      setScenes([]);
      setSavedToast(errorMessage(error, "Cannot load tours."));
    });
  }, [loadWorkspace, selectedHeritageId]);

  const activeHeritage = useMemo(
    () =>
      heritages.find((h) => h.id === selectedHeritageId) ??
      heritages[0] ??
      null,
    [heritages, selectedHeritageId],
  );

  const activeScene = useMemo(
    () => scenes.find((s) => s.id === selectedSceneId) ?? scenes[0] ?? null,
    [scenes, selectedSceneId],
  );

  useEffect(() => {
    if (!activeScene) return;
    setEditTitle(activeScene.title);
    setEditSlug(`s${activeScene.sequence + 1}`);
    setEditDesc(activeScene.description);
    setModelSource(activeScene.use_interior_model ? "interior" : "exterior");
    setAmbientSource(activeScene.use_ambient_audio_alt ? "alt" : "primary");
    setSavedToast("");
  }, [activeScene]);

  const totalDuration = useMemo(
    () => scenes.reduce((sum, s) => sum + s.duration_seconds, 0),
    [scenes],
  );

  function moveScene(from: number, to: number) {
    if (from === to || to < 0 || to >= scenes.length) return;
    setScenes((prev) => reorderScenesList(prev, from, to));
    setOrderDirty(true);
  }

  async function handleSaveOrder() {
    if (!activeHeritage || busy) return;
    setBusy(true);
    try {
      const res = await reorderTourScenes(
        activeHeritage.id,
        scenes,
        serverSceneIds,
      );
      setScenes(res.items);
      setServerSceneIds(res.items.map((s) => s.id));
      setOrderDirty(false);
      setSavedToast(
        res.source === "api"
          ? "Scene order synced to the Backend API."
          : "Scene order saved (local draft).",
      );
    } catch (error) {
      setSavedToast(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleAddScene() {
    if (!activeHeritage || busy) return;
    setBusy(true);
    try {
      const res = await saveTourScene(activeHeritage.id, {
        title: `Scene ${scenes.length + 1} - New`,
        description: "Describe the narration for this scene.",
        duration_seconds: 30,
      });
      setScenes(res.items);
      const created = res.items[res.items.length - 1];
      if (created) setSelectedSceneId(created.id);
    } catch (error) {
      setSavedToast(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveScene() {
    if (!activeHeritage || !activeScene || !editTitle.trim() || busy) return;
    setBusy(true);
    try {
      const res = await saveTourScene(activeHeritage.id, {
        ...activeScene,
        title: editTitle.trim(),
        description: editDesc.trim(),
        use_interior_model: modelSource === "interior",
        use_ambient_audio_alt: ambientSource === "alt",
      });
      setScenes(res.items);
      setSavedToast("Scene changes saved.");
    } catch (error) {
      setSavedToast(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteScene(scene: TourSceneItem) {
    if (!activeHeritage || busy || scenes.length <= 1) return;
    setBusy(true);
    try {
      const res = await deleteTourScene(activeHeritage.id, scene);
      setScenes(res.items);
      setSelectedSceneId(res.items[0]?.id ?? null);
    } catch (error) {
      setSavedToast(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleAddMedia(file: File) {
    if (!activeScene || !activeHeritage || busy) return;
    setBusy(true);
    try {
      const receipt = await uploadHeritageAsset(
        file,
        /\.(mp4|webm)$/i.test(file.name) ? "video" : "image",
        new AbortController().signal,
        () => {},
      );
      await adminApi(`/scenes/${activeScene.id}/media`, {
        method: "POST",
        ...jsonBody({ upload_id: receipt.upload_id }),
      });
      await loadWorkspace(activeHeritage.id);
    } catch (error) {
      setSavedToast(errorMessage(error, "Media upload failed."));
    } finally {
      setBusy(false);
    }
  }

  async function removeMedia(id: number) {
    if (!activeScene || !activeHeritage || busy) return;
    setBusy(true);
    try {
      await adminApi(`/scenes/${activeScene.id}/media/${id}`, {
        method: "DELETE",
      });
      await loadWorkspace(activeHeritage.id);
    } catch (error) {
      setSavedToast(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const firstSceneId = scenes[0]?.id ?? null;

  return (
    <div className={styles["page"]}>
      <TourActionBar
        heritages={heritages}
        selectedHeritageId={selectedHeritageId}
        activeHeritageTitle={activeHeritage?.title}
        sceneCount={scenes.length}
        formattedTotalDuration={formatDurationMmSs(totalDuration)}
        orderDirty={orderDirty}
        busy={busy}
        firstSceneId={firstSceneId}
        onSelectHeritage={setSelectedHeritageId}
        onPreviewDraft={() =>
          router.push(`/admin/studio/${firstSceneId}?tab=preview`)
        }
        onSaveOrder={() => void handleSaveOrder()}
      />

      <div className={styles["workspace"]}>
        <SceneStoryboard
          heritageTitle={activeHeritage?.title}
          scenes={scenes}
          activeSceneId={activeScene?.id ?? null}
          busy={busy}
          onSelectScene={setSelectedSceneId}
          onAddScene={() => void handleAddScene()}
          onMoveScene={moveScene}
          onDeleteScene={(scene) => void handleDeleteScene(scene)}
        />

        {activeScene && (
          <SceneEditorScreen
            activeScene={activeScene}
            heritageSlug={activeHeritage?.slug}
            editTitle={editTitle}
            editSlug={editSlug}
            editDesc={editDesc}
            modelSource={modelSource}
            ambientSource={ambientSource}
            savedToast={savedToast}
            busy={busy}
            onChangeTitle={(title, slug) => {
              setEditTitle(title);
              setEditSlug(slug);
            }}
            onChangeDesc={setEditDesc}
            onChangeModelSource={setModelSource}
            onChangeAmbientSource={setAmbientSource}
            onOpenStudio={() => router.push(`/admin/studio/${activeScene.id}`)}
            onOpenHotspots={() =>
              router.push(`/admin/studio/${activeScene.id}?tab=hotspots`)
            }
            onAddMedia={(file) => void handleAddMedia(file)}
            onRemoveMedia={(mediaId) => void removeMedia(mediaId)}
            onSaveScene={() => void handleSaveScene()}
          />
        )}
      </div>
    </div>
  );
}
