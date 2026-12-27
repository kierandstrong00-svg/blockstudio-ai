import { openDB, type IDBPDatabase } from 'idb';
import type { JobSpec, RawDecoderConfig } from './protocol';

/**
 * Durable store for encoded chunks.
 *
 * Chunks are written as they are produced rather than held in memory, so a tab
 * kill loses at most one checkpoint window (~1s at 30fps) instead of the whole
 * render. This is the mechanism the interruption test exercises.
 */

const DB_NAME = 'blockstudio-proof';
const DB_VERSION = 1;

export interface StoredChunk {
  jobId: string;
  /** Monotonic per-job sequence, used to restore encode order. */
  seq: number;
  kind: 'video' | 'audio';
  chunkType: 'key' | 'delta';
  timestamp: number;
  duration: number;
  data: ArrayBuffer;
}

export interface JobRecord {
  jobId: string;
  spec: JobSpec;
  /** Frames [0, lastCompletedFrame) are encoded and durably stored. */
  lastCompletedFrame: number;
  status: 'running' | 'paused' | 'done' | 'failed';
  videoDecoderConfig: RawDecoderConfig | null;
  audioDecoderConfig: RawDecoderConfig | null;
  updatedAt: number;
}

interface ProofDB {
  chunks: StoredChunk;
  jobs: JobRecord;
}

let dbPromise: Promise<IDBPDatabase<ProofDB>> | null = null;

function getDB(): Promise<IDBPDatabase<ProofDB>> {
  if (!dbPromise) {
    dbPromise = openDB<ProofDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('chunks')) {
          const store = db.createObjectStore('chunks', { keyPath: ['jobId', 'seq'] });
          store.createIndex('byJob', 'jobId');
        }
        if (!db.objectStoreNames.contains('jobs')) {
          db.createObjectStore('jobs', { keyPath: 'jobId' });
        }
      },
    });
  }
  return dbPromise;
}

export class ChunkStore {
  private seq = 0;

  private videoConfig: RawDecoderConfig | null = null;

  private audioConfig: RawDecoderConfig | null = null;

  private constructor(
    private readonly db: IDBPDatabase<ProofDB>,
    private readonly jobId: string,
  ) {}

  static async open(jobId: string): Promise<ChunkStore> {
    const db = await getDB();
    const store = new ChunkStore(db, jobId);
    // Continue the sequence after anything already persisted for this job.
    const existing = await db.getAllFromIndex('chunks', 'byJob', jobId);
    store.seq = existing.reduce((max, chunk) => Math.max(max, chunk.seq + 1), 0);
    return store;
  }

  async reset(): Promise<void> {
    const tx = this.db.transaction(['chunks', 'jobs'], 'readwrite');
    const index = tx.objectStore('chunks').index('byJob');
    let cursor = await index.openCursor(this.jobId);
    while (cursor) {
      await cursor.delete();
      cursor = await cursor.continue();
    }
    await tx.objectStore('jobs').delete(this.jobId);
    await tx.done;
    this.seq = 0;
  }

  setVideoConfig(config: RawDecoderConfig | null): void {
    this.videoConfig = config;
  }

  setAudioConfig(config: RawDecoderConfig | null): void {
    this.audioConfig = config;
  }

  async addChunk(chunk: Omit<StoredChunk, 'jobId' | 'seq'>): Promise<void> {
    const record: StoredChunk = { ...chunk, jobId: this.jobId, seq: this.seq++ };
    await this.db.put('chunks', record);
  }

  async commitJob(
    record: Omit<JobRecord, 'jobId' | 'updatedAt' | 'videoDecoderConfig' | 'audioDecoderConfig'>,
  ): Promise<void> {
    await this.db.put('jobs', {
      ...record,
      jobId: this.jobId,
      videoDecoderConfig: this.videoConfig,
      audioDecoderConfig: this.audioConfig,
      updatedAt: Date.now(),
    });
  }

  async loadAll(): Promise<StoredChunk[]> {
    const chunks = await this.db.getAllFromIndex('chunks', 'byJob', this.jobId);
    return chunks.sort((a, b) => a.seq - b.seq);
  }

  static async loadJob(jobId: string): Promise<JobRecord | undefined> {
    const db = await getDB();
    return db.get('jobs', jobId);
  }

  static async deleteJob(jobId: string): Promise<void> {
    const db = await getDB();
    const tx = db.transaction(['chunks', 'jobs'], 'readwrite');
    const index = tx.objectStore('chunks').index('byJob');
    let cursor = await index.openCursor(jobId);
    while (cursor) {
      await cursor.delete();
      cursor = await cursor.continue();
    }
    await tx.objectStore('jobs').delete(jobId);
    await tx.done;
  }

  static async estimateUsage(): Promise<{ chunkCount: number; bytes: number }> {
    const db = await getDB();
    const chunks = await db.getAll('chunks');
    return {
      chunkCount: chunks.length,
      bytes: chunks.reduce((sum, chunk) => sum + chunk.data.byteLength, 0),
    };
  }
}
