import type { ScoreFile, ScoreStorage } from "./types";

const KEY = "midide.files.v1";

export class LocalScoreStorage implements ScoreStorage {
  async list(): Promise<ScoreFile[]> {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return [];
      return JSON.parse(raw) as ScoreFile[];
    } catch {
      return [];
    }
  }

  async save(file: ScoreFile): Promise<void> {
    const files = await this.list();
    const idx = files.findIndex((f) => f.id === file.id);
    if (idx >= 0) files[idx] = file;
    else files.push(file);
    localStorage.setItem(KEY, JSON.stringify(files));
  }

  async remove(id: string): Promise<void> {
    const files = (await this.list()).filter((f) => f.id !== id);
    localStorage.setItem(KEY, JSON.stringify(files));
  }
}

export const storage: ScoreStorage = new LocalScoreStorage();
