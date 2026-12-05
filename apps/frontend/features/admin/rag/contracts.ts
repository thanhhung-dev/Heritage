import type { DocumentRecord } from '../types';

export interface ChunkingConfig {
  max_chars: number;
  overlap_chars: number;
}

export interface EmbeddingConfig {
  model: string;
  dimensions: 1024;
}

export interface RetrievalConfig {
  strategy: 'opensearch-hybrid';
  top_k: number;
  min_similarity: number;
}

export interface RagPipelineOut {
  id: string;
  name: string;
  revision: number;
  chunking: ChunkingConfig;
  embedding: EmbeddingConfig;
  retrieval: RetrievalConfig;
  created_at: string;
  updated_at: string;
}

export interface RagPipelineList {
  items: RagPipelineOut[];
  next_cursor: string | null;
}

export interface RagPipelineCreate {
  name: string;
  chunking: ChunkingConfig;
  embedding?: EmbeddingConfig;
  retrieval: RetrievalConfig;
}

export interface RagPipelineUpdate {
  expected_revision: number;
  name?: string;
  chunking?: ChunkingConfig;
  retrieval?: RetrievalConfig;
}

export type RagJobStatus = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';

export interface RagJobOut {
  id: string;
  pipeline_id: string;
  pipeline_revision: number;
  status: RagJobStatus;
  document_ids: string[];
  processed_documents: number;
  indexed_passages: number;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface AdminDocumentsPage {
  items: DocumentRecord[];
  next_cursor: string | null;
}

export interface RagJobList { items: RagJobOut[]; next_cursor: string | null }
