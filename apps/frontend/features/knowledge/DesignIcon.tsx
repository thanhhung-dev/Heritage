/* eslint-disable @next/next/no-img-element -- Keep exported SVG intrinsic dimensions, including fractional sizes. */
import { designAssets, type DesignAssetName } from "./design-assets";
import styles from "./knowledge.module.css";
import type { CSSProperties } from "react";
import { AdminIcon, type AdminIconName } from '@/features/admin/AdminIcon';

const functionalIcons: Partial<Record<DesignAssetName, AdminIconName>> = {
  'library-CircleUserRound': 'account', 'library-ArrowLeft': 'back', 'library-Eye': 'eye',
  'library-Users': 'members', 'library-Hash': 'ingestion', 'library-ClipboardCheck': 'review',
  'library-Files': 'document', 'library-DashboardIcon': 'dashboard', 'library-SearchIcon': 'search',
  'library-CollapseSidebar': 'collapse', 'library-Database': 'storage', 'library-FolderOpen': 'folder',
  'library-Folder': 'folder', 'library-ChevronRight': 'chevron', 'library-ChevronDown': 'dropdown',
  'library-Check': 'check', 'library-FileText': 'document', 'library-Info': 'info',
  'upload-modal-X': 'close', 'upload-modal-X1': 'close', 'upload-modal-FolderOpen': 'folder',
  'upload-modal-CloudUpload': 'upload', 'upload-modal-FileText': 'document', 'upload-modal-Info': 'info',
  'upload-page-FolderOpen1': 'folder', 'upload-page-CloudUpload': 'upload', 'upload-page-FileText': 'document',
  'upload-page-CircleCheck': 'check', 'upload-page-LoaderCircle': 'loading', 'upload-page-CircleAlert': 'alert',
  'upload-page-Info': 'info',
};

export function DesignIcon({ name, className, style }: { name: DesignAssetName; className?: string; style?: CSSProperties }) {
  const icon = functionalIcons[name];
  return <span aria-hidden="true" className={[styles.icon, className].filter(Boolean).join(" ")} style={style}>
    {icon ? <AdminIcon name={icon} size={16} /> : <img src={designAssets[name].src} alt="" />}
  </span>;
}

export function KnowledgeBrand({ large = false }: { large?: boolean } = {}) {
  return <span className={`${styles.brand} ${large ? styles.brandLarge : ''}`}>
    <span className={styles.logoSlot} aria-hidden="true"><span className={styles.logoNative}>
      <img src={designAssets["library-Group1"].src} alt="" />
    </span></span>
    <strong>HERITAGE</strong>
  </span>;
}
